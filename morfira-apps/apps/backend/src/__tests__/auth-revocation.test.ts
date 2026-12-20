import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();

function tokenFor(username: string): string {
  return signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'local',
    roles: [],
    isAdmin: false,
    isSuperAdmin: false,
  });
}

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('JWT revocation', () => {
  it('revokes the token on logout and rejects its later use', async () => {
    const token = tokenFor('alice');

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`);
    expect(logout.status).toBe(200);
    expect(logout.body.data.revoked).toBe(true);
    // Persisted to the denylist table.
    expect(queryMock.mock.calls.some((c) => /INSERT INTO app\.revoked_token/.test(c[0]))).toBe(
      true
    );

    const reuse = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`);
    expect(reuse.status).toBe(401);
    expect(reuse.body.code).toBe('TOKEN_REVOKED');
  });

  it('accepts a fresh, non-revoked token', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${tokenFor('bob')}`);
    expect(res.status).toBe(200);
  });
});
