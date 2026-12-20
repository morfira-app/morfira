import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

// GUARD for the scope of /query (audit S-15).
//
// Without `connectionId` the query runs against the **own** `app` schema: records of all apps,
// role assignments, audit log, secret ciphertexts. That is the capability of the admin DB console
// (ADR 0036), which is deliberately admin-only there — through this endpoint it was open to every editor.

function token(isAdmin: boolean): string {
  return signToken({
    userId: 1,
    username: isAdmin ? 'admin' : 'bob',
    displayName: 'x',
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: isAdmin,
  });
}

describe('POST /apps/:appId/query — Reichweite', () => {
  beforeEach(() => {
    queryMock.mockReset();
    // RBAC: app without role assignment → the non-admin is viewer, but `requireRole('editor')`
    // takes effect before our check. Hence an app WITH role 'editor' for bob.
    queryMock.mockResolvedValue({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
  });

  it('verweigert einem editor Ad-hoc-SQL gegen die Plattform-Datenbank', async () => {
    const res = await request(createApp())
      .post('/api/apps/1/query')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ query: 'SELECT * FROM app.application_secret' });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('administrators');
  });

  it('lässt einen Administrator durch', async () => {
    const res = await request(createApp())
      .post('/api/apps/1/query')
      .set('Authorization', `Bearer ${token(true)}`)
      .send({ query: 'SELECT 1' });
    expect(res.status).toBe(200);
  });
});
