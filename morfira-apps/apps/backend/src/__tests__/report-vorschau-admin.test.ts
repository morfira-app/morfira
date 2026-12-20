import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * The report preview runs data sources from the request body — only for administration (ADR 0167).
 *
 * Before, `editor` on any app was enough: a preview with a table block whose source is
 * local SQL ran with the server's rights against the whole platform database. What is checked
 * is whether the source is **executed** — not just the status.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const quelleMock = vi.fn();
vi.mock('../services/data-source.js', () => ({
  runDataSourceQuery: quelleMock,
  runPagedDataSourceQuery: vi.fn(),
  runDistinctValuesQuery: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'admin' : 'redakteur',
    displayName: 'x',
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

const VORSCHAU = {
  config: {
    blocks: [{ id: 'b1', type: 'table', dataSource: { type: 'sql', query: 'SELECT 1 AS n' } }],
  },
};

beforeEach(() => {
  queryMock.mockReset().mockImplementation((sql: string) =>
    /application_user_role/.test(sql)
      ? Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 })
      : Promise.resolve({ rows: [], rowCount: 0 })
  );
  quelleMock.mockReset().mockResolvedValue({ rows: [{ n: 1 }] });
});

describe('POST /api/apps/:appId/reports/preview-data', () => {
  it('führt für einen editor keine Quelle aus dem Anfragekörper aus', async () => {
    const res = await request(app)
      .post('/api/apps/3/reports/preview-data')
      .set('Authorization', `Bearer ${token(false)}`)
      .send(VORSCHAU);
    expect(res.status).toBe(403);
    expect(quelleMock).not.toHaveBeenCalled();
  });

  it('bleibt für die Verwaltung (Report-Builder) nutzbar', async () => {
    const res = await request(app)
      .post('/api/apps/3/reports/preview-data')
      .set('Authorization', `Bearer ${token(true)}`)
      .send(VORSCHAU);
    expect(res.status).toBe(200);
    expect(quelleMock).toHaveBeenCalledTimes(1);
  });
});
