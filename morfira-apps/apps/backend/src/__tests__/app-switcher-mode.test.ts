import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { parseAppSwitcherMode, DEFAULT_APP_SWITCHER_MODE } = await import(
  '../services/instance-settings.js'
);

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const userToken = signToken({ ...base, username: 'user', roles: [], isAdmin: false });

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

/**
 * Presentation of the app selection as an instance-wide setting.
 *
 * The mode controls the whole shell layout — an unknown value must therefore never slip through
 * and lead to an empty page there. Two lines: **reading** silently falls back to the previous
 * mode (old instances without an entry behave unchanged), **writing** rejects a
 * wrong value instead of silently replacing it — otherwise the admin would have saved a setting
 * that never takes effect.
 */
describe('parseAppSwitcherMode', () => {
  it('accepts every documented mode', () => {
    for (const mode of ['sidebar', 'sidebar-wide', 'dropdown', 'tabs', 'none']) {
      expect(parseAppSwitcherMode(mode)).toBe(mode);
    }
  });

  it('falls back to the previous layout for a missing setting', () => {
    expect(parseAppSwitcherMode(null)).toBe(DEFAULT_APP_SWITCHER_MODE);
    expect(DEFAULT_APP_SWITCHER_MODE).toBe('sidebar');
  });

  it('falls back for an unknown value instead of returning it', () => {
    expect(parseAppSwitcherMode('karussell')).toBe('sidebar');
    expect(parseAppSwitcherMode('')).toBe('sidebar');
  });
});

describe('GET /api/branding', () => {
  it('reports the stored mode to every signed-in user (the shell needs it)', async () => {
    queryMock.mockImplementation(async (_sql: string, params: unknown[]) =>
      params[0] === 'ui.app_switcher' ? { rows: [{ value: 'dropdown' }] } : { rows: [] }
    );
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.appSwitcher).toBe('dropdown');
  });

  it('reports the default when nothing is stored', async () => {
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.body.data.appSwitcher).toBe('sidebar');
  });

  it('never reports a stored junk value', async () => {
    queryMock.mockImplementation(async (_sql: string, params: unknown[]) =>
      params[0] === 'ui.app_switcher' ? { rows: [{ value: 'karussell' }] } : { rows: [] }
    );
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.body.data.appSwitcher).toBe('sidebar');
  });
});

describe('PUT /api/admin/instance-settings', () => {
  it('rejects an unknown mode with 400 instead of silently defaulting', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appSwitcher: 'karussell' });
    expect(res.status).toBe(400);
  });

  it('rejects a non-string mode', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appSwitcher: 7 });
    expect(res.status).toBe(400);
  });

  it('stores a valid non-default mode', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appSwitcher: 'tabs' });
    expect(res.status).toBe(200);
    const upsert = queryMock.mock.calls.find(
      (c) => String(c[0]).includes('instance_setting') && String(c[0]).includes('INSERT')
    );
    expect(upsert?.[1]).toContain('ui.app_switcher');
    expect(upsert?.[1]).toContain('tabs');
  });

  it('deletes the row when the default is chosen (nothing stored = the default applies)', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appSwitcher: 'sidebar' });
    expect(res.status).toBe(200);
    const del = queryMock.mock.calls.find((c) => String(c[0]).includes('DELETE FROM app.instance_setting'));
    expect(del?.[1]).toContain('ui.app_switcher');
  });

  it('stays admin-only', async () => {
    const res = await request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ appSwitcher: 'tabs' });
    expect(res.status).toBe(403);
  });
});
