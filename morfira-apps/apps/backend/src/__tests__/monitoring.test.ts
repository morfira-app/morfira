import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

vi.mock('../services/sse-manager.js', () => ({
  getConnectionStats: () => ({ users: 2, connections: 3 }),
  sendToUser: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('GET /api/admin/monitoring', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/admin/monitoring');
    expect(res.status).toBe(401);
  });

  it('returns the aggregated overview with the default 24h range', async () => {
    const res = await request(app)
      .get('/api/admin/monitoring')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      range: '24h',
      appId: null,
      actions: { total: 0, success: 0, error: 0, running: 0, avgMs: 0 },
      sse: { users: 2, connections: 3 },
    });
    // 24h → hour buckets; the action summary query is scoped by appId.
    const sqls = queryMock.mock.calls.map((c) => c[0] as string);
    expect(sqls.some((s) => s.includes("INTERVAL '24 hours'"))).toBe(true);
    expect(sqls.some((s) => s.includes("date_trunc('hour'"))).toBe(true);
  });

  it('honours the range whitelist and passes appId as the bind parameter', async () => {
    const res = await request(app)
      .get('/api/admin/monitoring?range=7d&appId=5')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.range).toBe('7d');
    expect(res.body.data.appId).toBe(5);
    const sqls = queryMock.mock.calls.map((c) => c[0] as string);
    expect(sqls.some((s) => s.includes("INTERVAL '7 days'"))).toBe(true);
    // appId is always passed as $1
    expect(queryMock.mock.calls.every((c) => Array.isArray(c[1]) && c[1][0] === 5)).toBe(true);
  });

  it('falls back to 24h for an unknown range', async () => {
    const res = await request(app)
      .get('/api/admin/monitoring?range=bogus')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.body.data.range).toBe('24h');
  });
});

describe('GET /api/admin/monitoring/runs/:kind/:id', () => {
  it('rejects an invalid kind', async () => {
    const res = await request(app)
      .get('/api/admin/monitoring/runs/banana/1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(400);
  });

  it('404s when the run does not exist', async () => {
    const res = await request(app)
      .get('/api/admin/monitoring/runs/action/99')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it('returns the run with its steps', async () => {
    queryMock
      .mockResolvedValueOnce({
        rows: [
          {
            id: 7,
            app_id: 2,
            app_name: 'Demo',
            object_name: 'Import',
            status: 'error',
            started_by: 'admin',
            error: 'boom',
            started_at: new Date('2026-06-16T10:00:00Z'),
            finished_at: new Date('2026-06-16T10:00:02Z'),
            duration_ms: 2000,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            step_index: 0,
            step_type: 'query',
            status: 'error',
            error: 'bad sql',
            output: null,
            started_at: null,
            finished_at: null,
            duration_ms: null,
          },
        ],
      });

    const res = await request(app)
      .get('/api/admin/monitoring/runs/action/7')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      kind: 'action',
      id: 7,
      objectName: 'Import',
      durationMs: 2000,
      steps: [{ stepType: 'query', status: 'error', error: 'bad sql' }],
    });
  });
});
