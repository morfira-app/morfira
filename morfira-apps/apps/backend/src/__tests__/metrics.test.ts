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
const app = createApp();

beforeEach(() => {
  queryMock.mockReset();
});

describe('GET /metrics (Prometheus)', () => {
  it('exposes the operational gauges in the text exposition format (unauthenticated)', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ c: 5 }], rowCount: 1 }) // applications
      .mockResolvedValueOnce({ rows: [{ c: 2 }], rowCount: 1 }); // pending access requests

    const res = await request(app).get('/metrics');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('morfira_up 1');
    expect(res.text).toContain('morfira_database_up 1');
    expect(res.text).toContain('morfira_applications 5');
    expect(res.text).toContain('morfira_access_requests_pending 2');
    expect(res.text).toContain('morfira_sse_connections 3');
    expect(res.text).toContain('morfira_sse_users 2');
    expect(res.text).toContain('# TYPE morfira_applications gauge');
  });

  it('degrades to morfira_database_up 0 on a DB error (still 200, keeps scraping)', async () => {
    queryMock.mockRejectedValue(new Error('db down'));

    const res = await request(app).get('/metrics');

    expect(res.status).toBe(200);
    expect(res.text).toContain('morfira_database_up 0');
    expect(res.text).not.toContain('morfira_applications');
    // SSE gauges come from the in-process registry, so they survive a DB outage.
    expect(res.text).toContain('morfira_sse_connections 3');
  });
});
