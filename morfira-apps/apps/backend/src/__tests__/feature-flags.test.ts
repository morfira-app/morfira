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
const base = {
  userId: 1,
  displayName: 'X',
  domain: 'morfira',
  isSuperAdmin: false,
} as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const userToken = signToken({ ...base, username: 'user', roles: [], isAdmin: false });

/** Mock the instance_setting SELECT so a single flag reads as disabled, everything else default. */
function disable(key: string) {
  queryMock.mockImplementation((sql: string, params?: unknown[]) => {
    if (sql.includes('SELECT value FROM app.instance_setting') && params?.[0] === key) {
      return Promise.resolve({ rows: [{ value: 'false' }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('GET /api/features', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/features');
    expect(res.status).toBe(401);
  });

  it('defaults every module to enabled when nothing is stored', async () => {
    const res = await request(app).get('/api/features').set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      ai: true,
      publicApps: true,
      fileUploads: true,
      skills: true,
      dbConsole: true,
      intake: true,
      retention: true,
      backups: true,
      betreuung: true,
    });
  });

  it('reflects an explicitly disabled module', async () => {
    disable('features.ai');
    const res = await request(app).get('/api/features').set('Authorization', `Bearer ${userToken}`);
    expect(res.body.data.ai).toBe(false);
    expect(res.body.data.publicApps).toBe(true);
  });
});

describe('PUT /api/admin/instance-settings/features', () => {
  it('is admin-only', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings/features')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ ai: false });
    expect(res.status).toBe(403);
  });

  it('rejects a non-boolean flag', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings/features')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ai: 'nope' });
    expect(res.status).toBe(400);
  });

  it('persists an explicit "false" when a module is switched off', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings/features')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ai: false });
    expect(res.status).toBe(200);
    const upsert = queryMock.mock.calls.find(
      (c) => typeof c[0] === 'string' && c[0].includes('INSERT INTO app.instance_setting')
    );
    expect(upsert).toBeTruthy();
    expect((upsert?.[1] as unknown[])[0]).toBe('features.ai');
    expect((upsert?.[1] as unknown[])[1]).toBe('false');
  });

  it('deletes the setting (back to default) when a module is switched on', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings/features')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ skills: true });
    expect(res.status).toBe(200);
    const del = queryMock.mock.calls.find(
      (c) => typeof c[0] === 'string' && c[0].includes('DELETE FROM app.instance_setting')
    );
    expect(del).toBeTruthy();
    expect((del?.[1] as unknown[])[0]).toBe('features.skills');
  });
});

describe('feature enforcement', () => {
  it('blocks the anonymous public surface when public apps are disabled', async () => {
    disable('features.publicApps');
    const res = await request(app).get('/api/public/apps/1');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FEATURE_DISABLED');
  });
});
