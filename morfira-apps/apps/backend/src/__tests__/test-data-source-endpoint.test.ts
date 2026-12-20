import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { performHttpRequest } = vi.hoisted(() => ({ performHttpRequest: vi.fn() }));
vi.mock('../services/http-fetch.js', () => ({ performHttpRequest }));

import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'admin' : 'gast',
    displayName: 'X',
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['viewer'],
    isAdmin,
    isSuperAdmin: false,
  });

const pfad = '/api/admin/test-data-source';

/**
 * ADR 0115 — the data source test run, as it stands in the editor. Before, that existed only for
 * SQL; an `api` source could only be judged after saving and opening
 * the page.
 */
describe('POST /api/admin/test-data-source', () => {
  beforeEach(() => performHttpRequest.mockReset());

  it('ist Admins vorbehalten', async () => {
    const res = await request(app)
      .post(pfad)
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ dataSource: { type: 'static', staticData: [] } });
    expect(res.status).toBe(403);
  });

  it('verlangt eine Datenquelle', async () => {
    const res = await request(app)
      .post(pfad)
      .set('Authorization', `Bearer ${token(true)}`)
      .send({});
    expect(res.status).toBe(400);
  });

  it('meldet Zeilen und Spalten einer api-Quelle', async () => {
    performHttpRequest.mockResolvedValue({
      status: 200,
      ok: true,
      body: { results: [{ title: 'Matrix', year: 1999 }] },
      headers: {},
    });
    const res = await request(app)
      .post(pfad)
      .set('Authorization', `Bearer ${token(true)}`)
      .send({
        appId: 1,
        dataSource: { type: 'api', endpoint: 'https://example.com/s', rootPath: 'results' },
      });
    expect(res.status).toBe(200);
    expect(res.body.data.rows).toEqual([{ title: 'Matrix', year: 1999 }]);
    expect(res.body.data.columns).toEqual(['title', 'year']);
    expect(res.body.data.pending).toBe(false);
  });

  it('gibt den Fehlertext zurück, statt den Probelauf abzubrechen', async () => {
    performHttpRequest.mockResolvedValue({
      status: 401,
      ok: false,
      body: { status_message: 'Invalid API key' },
      headers: {},
    });
    const res = await request(app)
      .post(pfad)
      .set('Authorization', `Bearer ${token(true)}`)
      .send({ appId: 1, dataSource: { type: 'api', endpoint: 'https://example.com/s' } });
    expect(res.status).toBe(200);
    expect(res.body.data.debug.error).toContain('HTTP 401');
    expect(res.body.data.debug.text).toContain('https://example.com/s');
  });

  it('unterscheidet „noch keine Eingabe" von „kaputt"', async () => {
    // Unresolved token ⇒ the source stops (no blind fetch) — that is not an error.
    const res = await request(app)
      .post(pfad)
      .set('Authorization', `Bearer ${token(true)}`)
      .send({
        appId: 1,
        dataSource: { type: 'api', endpoint: 'https://example.com/${params.fehlt}' },
      });
    expect(res.status).toBe(200);
    expect(res.body.data.pending).toBe(true);
    expect(res.body.data.debug?.error).toBeUndefined();
    expect(performHttpRequest).not.toHaveBeenCalled();
  });

  it('kappt die Vorschau bei zehn Zeilen und meldet das', async () => {
    const viele = Array.from({ length: 25 }, (_, i) => ({ id: i }));
    performHttpRequest.mockResolvedValue({ status: 200, ok: true, body: viele, headers: {} });
    const res = await request(app)
      .post(pfad)
      .set('Authorization', `Bearer ${token(true)}`)
      .send({ appId: 1, dataSource: { type: 'api', endpoint: 'https://example.com/s' } });
    expect(res.body.data.rows).toHaveLength(10);
    expect(res.body.data.rowCount).toBe(25);
    expect(res.body.data.truncated).toBe(true);
  });
});
