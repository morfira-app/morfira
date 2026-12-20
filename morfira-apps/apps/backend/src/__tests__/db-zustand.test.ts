import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * GUARD for ADR 0239 — state of the database. The runtime reads running queries only through the
 * functions in the `monitor` schema (the secrets boundary is checked by the core test
 * `test_ueberwachung_ohne_geheimnisse` against real Postgres). Here: if the monitoring is missing, the
 * response says so instead of failing; canceling is logged; `pg_stat_activity` or
 * `pg_cancel_backend` is never queried directly.
 */

const state = { monitor: true };
const queries: string[] = [];
const poolQuery = vi.fn(async (sql: string) => {
  queries.push(sql);
  if (sql.includes("to_regnamespace('monitor')")) return { rows: [{ ok: state.monitor }] };
  if (sql.includes("current_setting('max_connections')")) return { rows: [{ n: '100' }] };
  if (sql.includes('monitor.abbrechen')) return { rows: [{ ok: true }] };
  if (sql.includes('monitor.verbindungen'))
    return { rows: [{ rolle: 'app_rt', anzahl: 3, aktiv: 1 }] };
  return { rows: [] };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const audit = vi.fn();
vi.mock('../services/audit-service.js', () => ({ audit }));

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

beforeEach(() => {
  state.monitor = true;
  queries.length = 0;
  audit.mockClear();
});

describe('Zustand der Instanz', () => {
  it('ohne eingerichtete Überwachung: Hinweis statt Fehler', async () => {
    state.monitor = false;
    const res = await request(app)
      .get('/api/admin/db-health')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ available: false, activity: [], maxConnections: 100 });
  });

  it('mit Überwachung: nur über monitor.*, nie pg_stat_activity direkt', async () => {
    const res = await request(app)
      .get('/api/admin/db-health')
      .set('Authorization', `Bearer ${token}`);
    expect(res.body.data.connections).toEqual([{ rolle: 'app_rt', anzahl: 3, aktiv: 1 }]);
    expect(queries.some((q) => /pg_stat_activity|pg_cancel_backend/.test(q))).toBe(false);
  });

  it('Abbrechen über monitor.abbrechen, protokolliert; ungültige Nummer 400', async () => {
    const res = await request(app)
      .post('/api/admin/db-health/cancel/4711')
      .set('Authorization', `Bearer ${token}`);
    expect(res.body.data).toEqual({ cancelled: true });
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'cancel', objectType: 'db_query', objectId: '4711' })
    );
    const bad = await request(app)
      .post('/api/admin/db-health/cancel/abc')
      .set('Authorization', `Bearer ${token}`);
    expect(bad.status).toBe(400);
  });

  it('ohne Überwachung kein Abbrechen (409)', async () => {
    state.monitor = false;
    const res = await request(app)
      .post('/api/admin/db-health/cancel/4711')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(409);
    expect(audit).not.toHaveBeenCalled();
  });
});
