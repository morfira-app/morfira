import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Links and computed values (ADR 0430, K5/K6) — against a **real**, fully migrated Postgres,
 * via the MCP tool `apps_query_records`. The question from V12 (D14): which customer has the highest
 * open amount, **gross**? Invoice → job → customer, gross = amount × (1 + vat/100).
 *
 * Proven: a call with path and formula gives the right ranking and the right amounts; a path
 * filters like a field; only declared references, at most two hops; a table on the way that the
 * caller may not read blocks the path; neither grouping nor computing across personal-data fields on the way;
 * a formula is type-checked.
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
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const { applyCollectionSchema } = await import('../services/records/ddl.js');
const { writeRecord } = await import('../services/records/record-store.js');
const { queryRecordsTool } = await import('../mcp/read-tools.js');
const { quelleMitPfaden } = await import('../services/records/record-pfade.js');

const actor = { username: 'admin', via: 'admin' as const };
const ZUGANG = {
  id: 1,
  name: 'probe',
  scopes: ['records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'admin',
  person: null,
};

describe.skipIf(!URL)('Verknüpfungen und Formeln (Postgres)', () => {
  let slug = '';
  let appId = 0;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const lies = async (args: Record<string, unknown>) => {
    const r = await queryRecordsTool(
      { app: slug, collection: 'rechnungen', ...args } as Parameters<typeof queryRecordsTool>[0],
      ZUGANG
    );
    return { fehler: r.isError === true, text: r.content[0]!.text };
  };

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
    slug = `verkn-${Date.now()}`;
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Elektro', '{}', $2) RETURNING id",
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
        { name: 'ort', type: 'text' },
      ],
      'kd_nr'
    );
    await tabelle(
      'mitarbeiter',
      [
        { name: 'pnr', type: 'text' },
        { name: 'name', type: 'text' },
      ],
      'pnr'
    );
    await tabelle(
      'auftraege',
      [
        { name: 'auf_nr', type: 'text' },
        { name: 'kd', type: 'reference', reference: { collection: 'kunden' } },
        { name: 'ma', type: 'reference', reference: { collection: 'mitarbeiter' } },
      ],
      'auf_nr'
    );
    await tabelle(
      'rechnungen',
      [
        { name: 're_nr', type: 'text' },
        { name: 'auftrag', type: 'reference', reference: { collection: 'auftraege' } },
        { name: 'betrag', type: 'number' },
        { name: 'ust', type: 'number' },
        { name: 'st', type: 'text' },
      ],
      're_nr'
    );
    // The employee reference is personal data — maintained by a human (meaning, ADR 0245).
    await sql(
      `UPDATE app.application_record_schema
          SET fields = (SELECT jsonb_agg(CASE WHEN f->>'name' = 'ma'
                                              THEN f || '{"sensitivity":"personal"}' ELSE f END)
                          FROM jsonb_array_elements(fields) f)
        WHERE app_id = $1 AND collection = 'auftraege'`,
      [appId]
    );
    for (const [kd_nr, name, ort] of [
      ['K1', 'Bäckerei Krämer', 'Waldkirch'],
      ['K2', 'Autohaus Brenner', 'Lindenau'],
      ['K3', 'Familie Hoffmann', 'Lindenau'],
    ]) {
      await writeRecord(appId, 'kunden', kd_nr, { kd_nr, name, ort }, 'admin');
    }
    await writeRecord(appId, 'mitarbeiter', 'P1', { pnr: 'P1', name: 'Jan' }, 'admin');
    for (const [auf_nr, kd] of [
      ['A1', 'K1'],
      ['A2', 'K2'],
      ['A3', 'K3'],
    ]) {
      await writeRecord(appId, 'auftraege', auf_nr, { auf_nr, kd, ma: 'P1' }, 'admin');
    }
    // Net: K1 1000 (7%) = 1070 gross; K2 900 (19%) = 1071 gross; K3 500 open + 2000 paid.
    // By net K1 leads, by gross K2 leads — the formula decides the ranking.
    const rechnungen: Array<[string, string, number, number, string]> = [
      ['R1', 'A1', 1000, 7, 'O'],
      ['R2', 'A2', 900, 19, 'M'],
      ['R3', 'A3', 500, 19, 'O'],
      ['R4', 'A3', 2000, 19, 'B'],
    ];
    for (const [re_nr, auftrag, betrag, ust, st] of rechnungen) {
      await writeRecord(appId, 'rechnungen', re_nr, { re_nr, auftrag, betrag, ust, st }, 'admin');
    }
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('D14 in einem Aufruf: je Kunde (zwei Sprünge) die Bruttosumme der offenen', async () => {
    const r = await lies({
      where: [{ field: 'st', op: 'in', values: ['O', 'M'] }],
      groupBy: { field: 'auftrag.kd.name' },
      aggregates: [{ kind: 'sum', formel: 'betrag * (1 + ust / 100)', name: 'brutto' }],
      limit: 1,
    });
    expect(r.fehler, r.text).toBe(false);
    const a = JSON.parse(r.text);
    expect(a.groups.map((g: { key: string }) => g.key)).toEqual([
      'Autohaus Brenner',
      'Bäckerei Krämer',
      'Familie Hoffmann',
    ]);
    expect(a.groups[0].aggregates['brutto:sum']).toBeCloseTo(1071, 2);
    expect(a.groups[1].aggregates['brutto:sum']).toBeCloseTo(1070, 2);
    // The row carries the path value like a field of its own.
    expect(a.rows[0]['auftrag.kd.name']).toBeTruthy();
  });

  it('ein Pfad filtert wie ein Feld', async () => {
    const r = await lies({
      where: [{ field: 'auftrag.kd.ort', value: 'Lindenau' }],
      aggregates: [{ field: 'betrag', kind: 'sum' }],
    });
    const a = JSON.parse(r.text);
    expect(a.total).toBe(3);
    expect(a.aggregates['betrag:sum']).toBe(3400);
  });

  it('nur deklarierte Verweise, höchstens zwei Sprünge, nur vorhandene Felder', async () => {
    const kein = await lies({ groupBy: { field: 'betrag.name' } });
    expect(kein.fehler).toBe(true);
    expect(kein.text).toContain('is not a reference');
    expect(kein.text).toContain('auftrag');
    const weit = await lies({ groupBy: { field: 'auftrag.kd.name.x' } });
    expect(weit.fehler).toBe(true);
    expect(weit.text).toContain('at most 2');
    const feld = await lies({ groupBy: { field: 'auftrag.kd.plz' } });
    expect(feld.fehler).toBe(true);
    expect(feld.text).toContain('has no field');
  });

  it('eine Tabelle auf dem Weg, die der Aufrufer nicht lesen darf, sperrt den Pfad', async () => {
    await expect(
      quelleMitPfaden(appId, 'rechnungen', ['auftrag.kd.name'], (c) => c !== 'kunden')
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('über ein personenbezogenes Feld auf dem Weg weder Gruppe noch Kennzahl', async () => {
    const g = await lies({ groupBy: { field: 'auftrag.ma.name' } });
    expect(g.fehler).toBe(true);
    expect(g.text).toContain('personal data');
    const k = await lies({ aggregates: [{ field: 'auftrag.ma.name', kind: 'count' }] });
    expect(k.fehler).toBe(true);
  });

  it('eine Formel ist typgeprüft und kennt nur die Felder der Tabelle', async () => {
    const text = await lies({ aggregates: [{ kind: 'sum', formel: 'st & "x"', name: 't' }] });
    expect(text.fehler).toBe(true);
    expect(text.text).toContain('number');
    const fremd = await lies({ aggregates: [{ kind: 'sum', formel: 'preis * 2', name: 'p' }] });
    expect(fremd.fehler).toBe(true);
    expect(fremd.text).toContain('it may only calculate with');
  });
});
