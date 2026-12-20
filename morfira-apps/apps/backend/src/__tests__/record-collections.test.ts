import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
const ddlConnectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  // Deleting a table is structure — the DDL service works as owner (ADR 0212).
  ddlPool: { query: vi.fn(), connect: ddlConnectMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});
const auth = { Authorization: `Bearer ${adminToken}` };

const clientCalls: Array<{ text: string; values?: unknown[] }> = [];

interface Bestand {
  /** Does the table `lager.<collection>` exist? */
  table: boolean;
  /** Saved queries (views) that depend on it (ADR 0219). */
  views?: string[];
  /** Does it have a schema row? */
  schemaRow: boolean;
  records: number;
}

/** The DDL service's owner client against an imaginary set of existing data. */
function ddlClient(b: Bestand) {
  return async (text: string, values?: unknown[]) => {
    clientCalls.push({ text, ...(values ? { values } : {}) });
    if (/SELECT db_schema FROM app\.application/.test(text))
      return { rows: [{ db_schema: 'lager' }] };
    // Dependent queries (ADR 0219) — this data has none.
    if (text.includes('pg_depend'))
      return { rows: (b.views ?? []).map((name) => ({ schema: 'lager', name })) };
    if (text.includes('FROM app.application_saved_query q JOIN app.application a')) {
      return {
        rows: (b.views ?? []).map((name, i) => ({
          id: i + 1,
          app_id: 7,
          schema: 'lager',
          name,
          sql: 'SELECT 1',
        })),
      };
    }
    if (text.includes('to_regclass')) {
      const name = String(values?.[0] ?? '');
      return { rows: [{ t: name.endsWith('._suche') || b.table ? name : null }] };
    }
    if (text.includes('DELETE FROM app.application_record_schema')) {
      return { rows: [], rowCount: b.schemaRow ? 1 : 0 };
    }
    if (/SELECT count\(\*\) AS n FROM "lager"\./.test(text))
      return { rows: [{ n: String(b.records) }] };
    // Safety net (ADR 0232): a snapshot before deleting.
    if (text.includes('INSERT INTO app.application_record_snapshot\n'))
      return { rows: [{ id: '5' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
}
const clientQueryMock = vi.fn();
const releaseMock = vi.fn();

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQueryMock
    .mockReset()
    .mockImplementation(ddlClient({ table: false, schemaRow: false, records: 0 }));
  clientCalls.length = 0;
  releaseMock.mockClear();
  ddlConnectMock.mockResolvedValue({ query: clientQueryMock, release: releaseMock });
});

/** Schema rows and tables of app 7 (schema `lager`) including row count. */
function tabellen(...t: Array<{ collection: string; fields: number; records: number }>) {
  queryMock.mockImplementation((sql: string) => {
    if (/JOIN app\.application_record_schema/.test(sql)) {
      return Promise.resolve({
        rows: t.map((x) => ({
          db_schema: 'lager',
          collection: x.collection,
          fields: [],
          key_field: null,
        })),
      });
    }
    if (/FROM app\.application_record_schema/.test(sql)) {
      return Promise.resolve({
        rows: t.map((x) => ({
          collection: x.collection,
          fields: Array.from({ length: x.fields }, (_, i) => ({ name: `f${i}`, type: 'text' })),
          key_field: null,
        })),
      });
    }
    if (/UNION ALL|count\(\*\)::int AS n/.test(sql)) {
      return Promise.resolve({ rows: t.map((x) => ({ collection: x.collection, n: x.records })) });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

/**
 * The table list of the data area. Since ADR 0211 a table is a schema row **and** a real
 * table in the app's schema (O1: no collection without a schema); the list follows the schema rows,
 * the count comes from the table — a created, empty table thus stays visible (the finding
 * that triggered the earlier rework).
 */
describe('GET /api/admin/apps/:appId/records/collections', () => {
  it('fragt die Schema-Zeilen ab und zählt in den Tabellen des App-Schemas', async () => {
    tabellen({ collection: 'kunden', fields: 4, records: 12 });
    await request(app).get('/api/admin/apps/7/records/collections').set(auth).expect(200);

    const sqls = queryMock.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((q) => q.includes('app.application_record_schema'))).toBe(true);
    expect(sqls.some((q) => q.includes('FROM "lager"."kunden"'))).toBe(true);
    expect(sqls.some((q) => /app\.application_record\b(?!_)/.test(q))).toBe(false);
  });

  it('meldet eine Tabelle ohne Datensätze mit ihren Feldern', async () => {
    tabellen({ collection: 'kunden', fields: 4, records: 0 });

    const res = await request(app)
      .get('/api/admin/apps/7/records/collections')
      .set(auth)
      .expect(200);

    expect(res.body.data).toEqual([
      { collection: 'kunden', count: 0, hasSchema: true, fieldCount: 4 },
    ]);
  });

  it('zählt mehrere Tabellen in einer Anweisung', async () => {
    tabellen(
      { collection: 'artikel', fields: 2, records: 812 },
      { collection: 'kunden', fields: 4, records: 3 }
    );

    const res = await request(app)
      .get('/api/admin/apps/7/records/collections')
      .set(auth)
      .expect(200);

    expect(
      res.body.data.map((d: { collection: string; count: number }) => `${d.collection}:${d.count}`)
    ).toEqual(['artikel:812', 'kunden:3']);
    expect(queryMock.mock.calls.filter((c) => /UNION ALL/.test(String(c[0])))).toHaveLength(1);
  });
});

describe('DELETE /api/admin/apps/:appId/records/collections/:collection', () => {
  it('entfernt Tabelle, Such-Einträge und Schema-Zeile in EINER Transaktion', async () => {
    clientQueryMock.mockImplementation(ddlClient({ table: true, schemaRow: true, records: 12 }));

    const res = await request(app)
      .delete('/api/admin/apps/7/records/collections/kunden')
      .set(auth)
      .expect(200);

    expect(res.body.data).toEqual({
      collection: 'kunden',
      deletedRecords: 12,
      schemaRemoved: true,
      snapshotId: 5,
    });
    const texts = clientCalls.map((c) => c.text);
    expect(texts[0]).toBe('BEGIN');
    // The snapshot is taken in the same transaction before the DROP (ADR 0232).
    const snap = texts.findIndex((t) =>
      t.includes('INSERT INTO app.application_record_snapshot_row')
    );
    expect(snap).toBeGreaterThan(0);
    expect(snap).toBeLessThan(texts.indexOf('DROP TABLE "lager"."kunden" CASCADE'));
    expect(texts).toContain('DROP TABLE "lager"."kunden" CASCADE');
    expect(texts.some((t) => t.includes('DELETE FROM "lager"._suche'))).toBe(true);
    expect(texts.at(-1)).toBe('COMMIT');
    expect(releaseMock).toHaveBeenCalled();
  });

  it('rollt zurück und meldet 404, wenn es die Tabelle gar nicht gibt', async () => {
    await request(app)
      .delete('/api/admin/apps/7/records/collections/gibtsnicht')
      .set(auth)
      .expect(404);

    const texts = clientCalls.map((c) => c.text);
    expect(texts).toContain('ROLLBACK');
    expect(texts.some((t) => t.startsWith('DROP TABLE'))).toBe(false);
    expect(releaseMock).toHaveBeenCalled();
  });

  it('räumt eine Tabelle auf, deren Schema-Zeile schon fehlt', async () => {
    clientQueryMock.mockImplementation(ddlClient({ table: true, schemaRow: false, records: 3 }));

    const res = await request(app)
      .delete('/api/admin/apps/7/records/collections/import_2019')
      .set(auth)
      .expect(200);

    expect(res.body.data).toMatchObject({ deletedRecords: 3 });
    expect(clientCalls.map((c) => c.text)).toContain('DROP TABLE "lager"."import_2019" CASCADE');
  });

  // ADR 0219: `DROP TABLE … CASCADE` would silently take dependent views along. The service asks first.
  it('nennt abhängige Abfragen mit 409 und lässt die Tabelle stehen', async () => {
    clientQueryMock.mockImplementation(
      ddlClient({ table: true, schemaRow: true, records: 2, views: ['offene_filme'] })
    );

    const res = await request(app)
      .delete('/api/admin/apps/7/records/collections/filme')
      .set(auth)
      .expect(409);

    expect(res.body.details).toEqual({
      dependentQueries: [{ schema: 'lager', name: 'offene_filme' }],
      choose: ['drop'],
    });
    const texts = clientCalls.map((c) => c.text);
    expect(texts.some((t) => t.startsWith('DROP'))).toBe(false);
    expect(texts).toContain('ROLLBACK');
  });

  it('nimmt sie mit ?dependentQueries=drop ausdrücklich mit — View zuerst, ohne CASCADE', async () => {
    clientQueryMock.mockImplementation(
      ddlClient({ table: true, schemaRow: true, records: 2, views: ['offene_filme'] })
    );

    await request(app)
      .delete('/api/admin/apps/7/records/collections/filme?dependentQueries=drop')
      .set(auth)
      .expect(200);

    const texts = clientCalls.map((c) => c.text);
    const view = texts.indexOf('DROP VIEW IF EXISTS "lager"."offene_filme"');
    expect(view).toBeGreaterThan(-1);
    expect(view).toBeLessThan(texts.indexOf('DROP TABLE "lager"."filme" CASCADE'));
    expect(texts.some((t) => t.includes('DELETE FROM app.application_saved_query'))).toBe(true);
  });
});
