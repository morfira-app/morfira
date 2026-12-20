import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();

function token(isAdmin: boolean): string {
  return signToken({
    userId: 1,
    username: isAdmin ? 'admin' : 'clara',
    displayName: isAdmin ? 'Admin' : 'Clara',
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['editor'],
    isAdmin,
    isSuperAdmin: false,
  });
}

describe('GET /api/session-info (ADR 0061)', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/session-info');
    expect(res.status).toBe(401);
  });

  it('gives every user version/serverTime/requestId but NO admin runtime fields', async () => {
    const res = await request(app)
      .get('/api/session-info')
      .set('Authorization', `Bearer ${token(false)}`);
    expect(res.status).toBe(200);
    expect(typeof res.body.data.version).toBe('string');
    expect(typeof res.body.data.serverTime).toBe('string');
    expect(res.body.data.requestId).toBe(res.headers['x-request-id']);
    expect(res.body.data).not.toHaveProperty('uptimeSec');
    expect(res.body.data).not.toHaveProperty('sseConnections');
    expect(res.body.data).not.toHaveProperty('codeStand');
  });

  it('adds runtime transparency (uptime, SSE connections) for admins only', async () => {
    const res = await request(app)
      .get('/api/session-info')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(res.status).toBe(200);
    expect(typeof res.body.data.uptimeSec).toBe('number');
    expect(typeof res.body.data.sseConnections).toBe('number');
    expect(typeof res.body.data.sseUsers).toBe('number');
    // ADR 0492: which code is running — the test bench separates the states by it.
    expect(typeof res.body.data.codeStand).toBe('string');
    expect(res.body.data.codeStand.length).toBeGreaterThan(0);
  });
});
