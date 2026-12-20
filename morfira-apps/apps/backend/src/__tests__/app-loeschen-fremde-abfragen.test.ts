import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * GUARD for ADR 0224 — deleting an app reports queries of other apps.
 *
 * Through a schema release (ADR 0217), a stored query (view, ADR 0219) of one app points
 * at tables of another. If you deleted the other one, `DROP SCHEMA … CASCADE` used to take the view along
 * silently. Now:
 *
 * - The preview names them with app and query name.
 * - Without `foreignQueries=orphan` the delete answers with 409 and the list — nothing is deleted.
 * - When confirmed, the DDL service removes the views explicitly in one go **before** the schema; the
 *   rows of the queries stay (their app sees them as “nicht angelegt” (not created) and keeps the SQL).
 *
 * That the catalog function (migration 178) finds the right views and that `CASCADE` would otherwise really
 * take them along silently is checked by Core `test_db_rollen_postgres.py::test_app_loeschen_fremde_views`.
 */

const poolQuery = vi.fn();
const ddlQuery = vi.fn();
const ddlClient = { query: ddlQuery, release: vi.fn() };

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: ddlQuery, connect: vi.fn(async () => ddlClient), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

/** Views of other apps on the schema `lager` — as the catalog function returns them. */
const FREMDE = [
  { schema: 'bericht', name: 'zaehl' },
  { schema: 'verkauf', name: 'teure_artikel' },
];
let fremde: typeof FREMDE;
let appDeleted: boolean;

beforeEach(() => {
  fremde = FREMDE;
  appDeleted = false;
  poolQuery.mockReset();
  ddlQuery.mockReset();
  poolQuery.mockImplementation((sql: string) => {
    if (/SELECT slug, name, db_schema FROM app\.application/i.test(sql)) {
      return Promise.resolve({ rows: [{ slug: 'lager', name: 'Lager', db_schema: 'lager' }] });
    }
    if (/SELECT db_schema FROM app\.application/i.test(sql)) {
      return Promise.resolve({ rows: [{ db_schema: 'lager' }] });
    }
    if (/app\.fremde_abhaengige_views/.test(sql)) {
      return Promise.resolve({
        rows: fremde.map((v) => ({
          ...v,
          app_id: v.schema === 'verkauf' ? 4 : null,
          app_name: v.schema === 'verkauf' ? 'Verkauf' : null,
          saved: v.schema === 'verkauf',
        })),
      });
    }
    if (/DELETE FROM app\.application WHERE id/i.test(sql)) {
      appDeleted = true;
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  ddlQuery.mockImplementation((sql: string) => {
    if (/app\.fremde_abhaengige_views/.test(sql)) return Promise.resolve({ rows: fremde });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const ddlSql = () => ddlQuery.mock.calls.map((c) => String(c[0]));
const loeschen = (query = '') =>
  request(app).delete(`/api/admin/apps/7${query}`).set('Authorization', `Bearer ${token}`);

describe('App-Löschen mit Abfragen anderer Apps (ADR 0224)', () => {
  it('die Vorschau nennt sie mit App und Abfragename', async () => {
    const res = await request(app)
      .get('/api/admin/apps/7/delete-preview')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.foreignQueries).toEqual([
      { schema: 'bericht', name: 'zaehl', appId: null, appName: null, saved: false },
      { schema: 'verkauf', name: 'teure_artikel', appId: 4, appName: 'Verkauf', saved: true },
    ]);
  });

  it('ohne Bestätigung: 409 mit der Liste — nichts gelöscht, kein DROP', async () => {
    const res = await loeschen();
    expect(res.status).toBe(409);
    expect(res.body.details.confirm).toBe('orphan');
    expect(
      res.body.details.foreignQueries.map((q: { schema: string; name: string }) => q.name)
    ).toEqual(['zaehl', 'teure_artikel']);
    expect(appDeleted).toBe(false);
    expect(ddlSql().some((s) => s.startsWith('DROP'))).toBe(false);
  });

  it('bestätigt: Views ausdrücklich in einem Zug vor dem Schema, die Zeilen bleiben', async () => {
    const res = await loeschen('?foreignQueries=orphan');
    expect(res.status).toBe(200);
    expect(appDeleted).toBe(true);
    const sql = ddlSql();
    const dropViews = sql.indexOf(
      'DROP VIEW IF EXISTS "bericht"."zaehl", "verkauf"."teure_artikel"'
    );
    const dropSchema = sql.indexOf('DROP SCHEMA IF EXISTS "lager" CASCADE');
    expect(dropViews).toBeGreaterThanOrEqual(0);
    expect(dropSchema).toBeGreaterThan(dropViews);
    expect(sql).toContain('COMMIT');
    // The other app's query rows stay — it keeps its SQL (`aktiv: false`).
    const all = [...sql, ...poolQuery.mock.calls.map((c) => String(c[0]))];
    expect(all.some((s) => s.includes('DELETE FROM app.application_saved_query'))).toBe(false);
  });

  it('ohne fremde Abfragen genügt das Löschen wie bisher', async () => {
    fremde = [];
    const res = await loeschen();
    expect(res.status).toBe(200);
    expect(ddlSql()).toContain('DROP SCHEMA IF EXISTS "lager" CASCADE');
    expect(ddlSql().some((s) => s.startsWith('DROP VIEW'))).toBe(false);
  });
});
