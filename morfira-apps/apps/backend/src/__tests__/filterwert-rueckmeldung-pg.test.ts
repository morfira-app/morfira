import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import type { ContextTree } from '@morfira/types';
import type { RecordFilter } from '@morfira/zod-schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Feedback on a filter value that does not occur (ADR 0602) — against a **real**, fully migrated
 * Postgres, through the same paged paths `query_view` reads with: a `record` view (with a joined-in
 * label, ADR 0601) and a local SQL view, where Postgres compares against the **typed** column.
 *
 * The finding (spike V11, round 2): `ueberfaellig = "true"` against a field that holds “ja” found
 * silently 0, and the model answered “no overdue invoices”. The check must name such a value — and
 * must stay silent where Postgres does find the value, e.g. `betrag = "5"` against `5.00`.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  // The SQL path reads through `queryReadOnly`; here directly — the role boundary is not the subject.
  const queryReadOnly = async (sql: string, params: unknown[] = []) => {
    const r = await halter.db!.query(sql, params);
    return { rows: r.rows, rowCount: r.rowCount ?? 0 };
  };
  return { pool: p, ddlPool: p, queryReadOnly };
});

const { applyCollectionSchema } = await import('../services/records/ddl.js');
const { writeRecord } = await import('../services/records/record-store.js');
const { fehlendeFilterwerte } = await import('../services/assistant/filter-rueckmeldung.js');
const { queryRecordsTool } = await import('../mcp/read-tools.js');

const ZUGANG = {
  id: 1,
  name: 'probe',
  scopes: ['records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'admin',
  person: null,
};

const actor = { username: 'admin', via: 'admin' as const };

describe.skipIf(!URL)('Rückmeldung bei unbekanntem Filterwert (Postgres)', () => {
  let appId = 0;
  let slug = '';
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const ctx = (): ContextTree =>
    ({
      sys: { LOCALE: 'de' },
      user: { USERNAME: 'admin', ROLES: [], IS_ADMIN: true },
      app: { APP_ID: appId, APP_NAME: '' },
      page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
      params: {},
      flow: {},
    }) as unknown as ContextTree;

  const recordPruefung = (where: RecordFilter[], personal: string[] = []) =>
    fehlendeFilterwerte({
      dataSource: { type: 'record', collection: 'rechnungen', resolveReferences: true },
      type: 'record',
      context: ctx(),
      appId,
      where,
      allowedFields: ['nr', 'kd', 'kd_label', 'status'],
      personal: new Set(personal),
    });

  const SQL_QUELLE =
    "SELECT * FROM (VALUES ('RE1', 'ja', 5.00::numeric), ('RE2', 'nein', 12.50::numeric)) " +
    'v(nr, ueberfaellig, betrag)';
  const sqlPruefung = (where: RecordFilter[]) =>
    fehlendeFilterwerte({
      dataSource: { type: 'sql', query: SQL_QUELLE },
      type: 'sql',
      context: ctx(),
      appId,
      where,
      allowedFields: ['nr', 'ueberfaellig', 'betrag'],
      personal: new Set(),
    });

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    slug = `filterwert-${Date.now()}`;
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Dach', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    await sql(
      `INSERT INTO app.application_variable (app_id, key, value) VALUES ($1, 'AGENT_TOOLS_ENABLED', 'true')`,
      [appId]
    );
    const tabelle = (name: string, fields: unknown[], keyField: string) =>
      applyCollectionSchema(
        appId,
        name,
        { fields, keyField } as Parameters<typeof applyCollectionSchema>[2],
        { actor }
      );
    await tabelle(
      'kunden',
      [
        { name: 'kd_nr', type: 'text' },
        { name: 'name', type: 'text' },
      ],
      'kd_nr'
    );
    await tabelle(
      'rechnungen',
      [
        { name: 'nr', type: 'text' },
        { name: 'kd', type: 'reference', reference: { collection: 'kunden', display: 'name' } },
        { name: 'status', type: 'text' },
      ],
      'nr'
    );
    for (const [kd_nr, name] of [
      ['K1', 'Bäckerei Krämer'],
      ['K2', 'Autohaus Brenner'],
    ]) {
      await writeRecord(appId, 'kunden', kd_nr, { kd_nr, name }, 'admin');
    }
    for (const [nr, kd, status] of [
      ['R1', 'K1', 'Versendet'],
      ['R2', 'K2', 'Bezahlt'],
      ['R3', 'K2', 'Versendet'],
    ] as const) {
      await writeRecord(appId, 'rechnungen', nr, { nr, kd, status }, 'admin');
    }
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('record: nennt den fehlenden Wert und die vorhandenen', async () => {
    expect(await recordPruefung([{ field: 'status', op: 'eq', value: 'storniert' }])).toEqual([
      { field: 'status', value: 'storniert', vorhanden: ['Bezahlt', 'Versendet'] },
    ]);
  });

  it('record: nennt den gemeinten Wert, wenn er sich nur in der Schreibweise unterscheidet (ADR 0603)', async () => {
    expect(await recordPruefung([{ field: 'status', op: 'eq', value: 'versendet' }])).toEqual([
      {
        field: 'status',
        value: 'versendet',
        vorhanden: ['Bezahlt', 'Versendet'],
        gemeint: 'Versendet',
      },
    ]);
  });

  it('record: auch über das Label eines Verweises (ADR 0601)', async () => {
    expect(
      await recordPruefung([
        { field: 'status', op: 'eq', value: 'Versendet' },
        { field: 'kd_label', op: 'eq', value: 'Baeckerei Kraemer' },
      ])
    ).toEqual([
      {
        field: 'kd_label',
        value: 'Baeckerei Kraemer',
        vorhanden: ['Autohaus Brenner', 'Bäckerei Krämer'],
      },
    ]);
  });

  it('record: schweigt, wenn jeder Wert für sich vorkommt', async () => {
    // Bezahlt and Bäckerei Krämer both occur — only not together.
    expect(
      await recordPruefung([
        { field: 'status', op: 'eq', value: 'Bezahlt' },
        { field: 'kd_label', op: 'eq', value: 'Bäckerei Krämer' },
      ])
    ).toEqual([]);
  });

  it('record: ein Personenfeld nennt keine Werte', async () => {
    expect(
      await recordPruefung([{ field: 'kd_label', op: 'eq', value: 'Niemand' }], ['kd_label'])
    ).toEqual([{ field: 'kd_label', value: 'Niemand' }]);
  });

  it('SQL-Ansicht: der Fall aus V11 — "true" gegen ein Feld mit „ja“', async () => {
    expect(await sqlPruefung([{ field: 'ueberfaellig', op: 'eq', value: 'true' }])).toEqual([
      { field: 'ueberfaellig', value: 'true', vorhanden: ['ja', 'nein'] },
    ]);
  });

  it('SQL-Ansicht: nennt den gemeinten Wert ("JA " gegen „ja“, ADR 0603)', async () => {
    expect(await sqlPruefung([{ field: 'ueberfaellig', op: 'eq', value: 'JA ' }])).toEqual([
      { field: 'ueberfaellig', value: 'JA ', vorhanden: ['ja', 'nein'], gemeint: 'ja' },
    ]);
  });

  it('SQL-Ansicht: schweigt, wo Postgres den Wert typgerecht findet ("5" gegen 5.00)', async () => {
    // The whole query finds nothing (RE2 has no 5.00) — but `betrag = '5'` alone finds RE1.
    expect(
      await sqlPruefung([
        { field: 'nr', op: 'eq', value: 'RE2' },
        { field: 'betrag', op: 'eq', value: '5' },
      ])
    ).toEqual([]);
  });

  it('SQL-Ansicht: in und contains', async () => {
    expect(
      await sqlPruefung([
        { field: 'nr', op: 'in', value: ['RE7', 'RE8'] },
        { field: 'ueberfaellig', op: 'ilike', value: '%vielleicht%' },
      ])
    ).toEqual([
      { field: 'nr', value: ['RE7', 'RE8'], vorhanden: ['RE1', 'RE2'] },
      { field: 'ueberfaellig', value: 'vielleicht', vorhanden: ['ja', 'nein'] },
    ]);
  });

  const lies = async (args: Record<string, unknown>) => {
    const r = await queryRecordsTool(
      { app: slug, collection: 'rechnungen', ...args } as Parameters<typeof queryRecordsTool>[0],
      ZUGANG
    );
    expect(r.isError, r.content[0]!.text).toBeFalsy();
    return JSON.parse(r.content[0]!.text) as {
      total: number;
      hinweis?: string;
      fehlendeWerte?: unknown[];
      angeglichen?: unknown[];
      rows: Array<Record<string, unknown>>;
      groups?: Array<{ key: unknown; count: number }>;
    };
  };

  it('apps_query_records: dieselbe Rückmeldung, auch für die Gleichheits-Map', async () => {
    const r = await lies({ filters: { status: 'offen' } });
    expect(r.total).toBe(0);
    expect(r.fehlendeWerte).toEqual([
      { field: 'status', value: 'offen', vorhanden: ['Bezahlt', 'Versendet'] },
    ]);
    expect(r.hinweis).toContain('status = "offen" does not occur');
  });

  it('apps_query_records: auch über einen Pfad (ADR 0430), und still bei Treffern', async () => {
    const r = await lies({ where: [{ field: 'kd.name', op: 'eq', value: 'Baeckerei Kraemer' }] });
    expect(r.fehlendeWerte).toEqual([
      {
        field: 'kd.name',
        value: 'Baeckerei Kraemer',
        vorhanden: ['Autohaus Brenner', 'Bäckerei Krämer'],
      },
    ]);
    const treffer = await lies({
      where: [{ field: 'kd.name', op: 'eq', value: 'Bäckerei Krämer' }],
    });
    expect(treffer.total).toBe(1);
    expect(treffer.fehlendeWerte).toBeUndefined();
  });

  it('apps_query_records: fragt mit dem gemeinten Wert neu — Gleichheits-Map (ADR 0603, F6)', async () => {
    const r = await lies({ filters: { status: 'versendet' } });
    expect(r.total).toBe(2);
    expect(r.rows.map((z) => z['status'])).toEqual(['Versendet', 'Versendet']);
    expect(r.angeglichen).toEqual([{ field: 'status', value: 'Versendet', statt: 'versendet' }]);
    expect(r.fehlendeWerte).toBeUndefined();
    expect(r.hinweis).toContain('queried with "Versendet" instead');
  });

  it('apps_query_records: Map und where zusammen, über einen Pfad, mit Gruppen', async () => {
    const r = await lies({
      filters: { status: ' versendet' },
      where: [{ field: 'kd.name', op: 'eq', value: 'autohaus brenner' }],
      groupBy: { field: 'status' },
    });
    expect(r.total).toBe(1);
    expect(r.angeglichen).toEqual([
      { field: 'status', value: 'Versendet', statt: ' versendet' },
      { field: 'kd.name', value: 'Autohaus Brenner', statt: 'autohaus brenner' },
    ]);
    // The groups count over the adjusted filters, not over the empty first query.
    expect(r.groups).toEqual([expect.objectContaining({ count: 1 })]);
  });

  it('apps_query_records: meldet weiter, was nach der Angleichung noch fehlt', async () => {
    const r = await lies({ filters: { status: 'bezahlt', nr: 'R9' } });
    expect(r.total).toBe(0);
    expect(r.angeglichen).toEqual([{ field: 'status', value: 'Bezahlt', statt: 'bezahlt' }]);
    expect(r.fehlendeWerte).toEqual([{ field: 'nr', value: 'R9', vorhanden: ['R1', 'R2', 'R3'] }]);
  });
});
