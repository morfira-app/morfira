import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import type { ContextTree } from '@morfira/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Filtering, sorting, grouping and counting over the label of a resolved reference (ADR 0601) —
 * against a **real**, fully migrated Postgres, through the paged `record` path that tables in
 * server mode and the user assistant's `query_view` use.
 *
 * The finding (spike V11 of the personal assistant): `resolveReferences` writes `<field>_label`
 * only onto the rows of the page, after the query. A filter on `kunde_label` therefore went against a
 * field the table does not have and silently found **0** rows, a sort did nothing, a group had
 * one bucket “without value”. Now the label is joined in where a request names it.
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
const { runPagedRecordQuery, runRecordGroups, runRecordDistinctValues } = await import(
  '../services/data-source-record-page.js'
);

const actor = { username: 'admin', via: 'admin' as const };
const FELDER = ['auf_nr', 'kd', 'kd_label', 'stunden'];

describe.skipIf(!URL)('Filtern über das Label eines Verweises (Postgres)', () => {
  let appId = 0;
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
  const quelle = (extra: Record<string, unknown> = {}) => ({
    type: 'record',
    collection: 'auftraege',
    resolveReferences: true,
    ...extra,
  });
  const seite = (opts: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    runPagedRecordQuery(quelle(extra), ctx(), true, appId, {
      allowedFields: FELDER,
      limit: 50,
      offset: 0,
      ...opts,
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
    const slug = `label-${Date.now()}`;
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Dach', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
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
      'auftraege',
      [
        { name: 'auf_nr', type: 'text' },
        { name: 'kd', type: 'reference', reference: { collection: 'kunden', display: 'name' } },
        { name: 'stunden', type: 'number' },
      ],
      'auf_nr'
    );
    for (const [kd_nr, name] of [
      ['K1', 'Bäckerei Krämer'],
      ['K2', 'Autohaus Brenner'],
      ['K3', 'Familie Hoffmann'],
    ]) {
      await writeRecord(appId, 'kunden', kd_nr, { kd_nr, name }, 'admin');
    }
    for (const [auf_nr, kd, stunden] of [
      ['A1', 'K1', 8],
      ['A2', 'K2', 3],
      ['A3', 'K2', 5],
      ['A4', 'K3', 2],
    ] as const) {
      await writeRecord(appId, 'auftraege', auf_nr, { auf_nr, kd, stunden }, 'admin');
    }
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('ein Operator-Filter auf dem Label trifft die Zeilen (vorher still 0)', async () => {
    const r = await seite({ where: [{ field: 'kd_label', op: 'eq', value: 'Autohaus Brenner' }] });
    expect(r?.total).toBe(2);
    expect((r?.rows as Array<Record<string, unknown>>).map((z) => z['auf_nr']).sort()).toEqual([
      'A2',
      'A3',
    ]);
    // The label in the row is still the resolved one — no `_ref` left behind.
    expect(r?.rows[0]).toMatchObject({ kd_label: 'Autohaus Brenner' });
    expect(r?.rows[0]).not.toHaveProperty('kd_ref');
  });

  it('der Kopfzeilen-Filter einer Tabelle im Serverbetrieb und Kennzahlen über die Treffer', async () => {
    const r = await seite({
      filters: [{ field: 'kd_label', value: 'brenner' }],
      aggregates: [{ field: 'stunden', kind: 'sum' }],
    });
    expect(r?.total).toBe(2);
    expect(r?.aggregates).toEqual({ 'stunden:sum': 8 });
  });

  it('sortiert nach dem Label statt nach dem Schlüssel', async () => {
    const r = await seite({ sort: { field: 'kd_label', dir: 'asc' } });
    expect((r?.rows as Array<Record<string, unknown>>).map((z) => z['kd_label'])).toEqual([
      'Autohaus Brenner',
      'Autohaus Brenner',
      'Bäckerei Krämer',
      'Familie Hoffmann',
    ]);
  });

  it('gruppiert nach dem Label', async () => {
    const g = await runRecordGroups(
      quelle(),
      ctx(),
      true,
      appId,
      { allowedFields: FELDER, limit: 0, offset: 0 },
      { field: 'kd_label' }
    );
    expect(g?.groups.find((x) => x.key === 'Autohaus Brenner')?.count).toBe(2);
    expect(g?.groups.some((x) => x.key === null)).toBe(false);
  });

  it('bietet die Auswahlwerte eines Label-Filters an', async () => {
    const w = await runRecordDistinctValues(quelle(), ctx(), true, appId, {
      fields: ['kd_label'],
      allowedFields: FELDER,
      limit: 20,
    });
    expect(w?.['kd_label']).toEqual(['Autohaus Brenner', 'Bäckerei Krämer', 'Familie Hoffmann']);
  });

  it('ein Filter der Quelle selbst auf dem Label wirkt ebenso', async () => {
    const r = await seite({}, { where: [{ field: 'kd_label', op: 'eq', value: 'Familie Hoffmann' }] });
    expect(r?.total).toBe(1);
  });

  it('ohne genanntes Label bleibt es beim Lesen ohne Join, und der Schlüsselfilter geht wie bisher', async () => {
    const r = await seite({ where: [{ field: 'kd', op: 'eq', value: 'K1' }] });
    expect(r?.total).toBe(1);
    expect(r?.rows[0]).toMatchObject({ auf_nr: 'A1', kd_label: 'Bäckerei Krämer' });
  });
});
