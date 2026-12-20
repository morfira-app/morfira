import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { parseIdleMinutes, DEFAULT_IDLE_MINUTES, MAX_IDLE_MINUTES } =
  await import('../services/instance-settings.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const userToken = signToken({ ...base, username: 'user', roles: [], isAdmin: false });

/** The DB stand-in: what `app.instance_setting` holds under `auth.idle_minutes`. */
function gespeichert(wert: string | null) {
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (
      sql.includes('SELECT value FROM app.instance_setting') &&
      params[0] === 'auth.idle_minutes'
    ) {
      return { rows: wert === null ? [] : [{ value: wert }] };
    }
    return { rows: [], rowCount: 0 };
  });
}

const put = (body: unknown, token = adminToken) =>
  request(app)
    .put('/api/admin/instance-settings')
    .set('Authorization', `Bearer ${token}`)
    .send(body as object);

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

/**
 * The limit for the sign-out after silence as an instance-wide setting (ADR 0616, README limitation
 * “no sign-out on inactivity”, fixed 2026-12).
 *
 * **Reading** never switches the protection off by accident: nothing stored, or something unreadable,
 * is the default — only a deliberate `0` means never. **Writing** refuses what it does not
 * understand instead of correcting it.
 */
describe('parseIdleMinutes', () => {
  it('reads whole minutes, including the deliberate 0', () => {
    expect(parseIdleMinutes('15')).toBe(15);
    expect(parseIdleMinutes('0')).toBe(0);
    expect(parseIdleMinutes(String(MAX_IDLE_MINUTES))).toBe(MAX_IDLE_MINUTES);
  });

  it('falls back to the default for a missing or junk value — never to "off"', () => {
    for (const wert of [null, '', '-5', '4.5', 'nie', '12abc', '99999', '1441']) {
      expect(parseIdleMinutes(wert)).toBe(DEFAULT_IDLE_MINUTES);
    }
    expect(DEFAULT_IDLE_MINUTES).toBe(60);
  });
});

describe('GET /api/branding', () => {
  it('gives every signed-in user the limit — the shell measures with it', async () => {
    gespeichert('20');
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.idleMinutes).toBe(20);
  });

  it('reports the default when nothing is stored', async () => {
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.body.data.idleMinutes).toBe(60);
  });
});

describe('PUT /api/admin/instance-settings { idleMinutes }', () => {
  it('stores a limit', async () => {
    const res = await put({ idleMinutes: 15 });
    expect(res.status).toBe(200);
    const ins = queryMock.mock.calls.find(
      (c) =>
        String(c[0]).includes('INSERT INTO app.instance_setting') &&
        c[1]?.[0] === 'auth.idle_minutes'
    );
    expect(ins?.[1]?.[1]).toBe('15');
  });

  it('stores the deliberate 0 (never) — it is not the same as "not set"', async () => {
    const res = await put({ idleMinutes: 0 });
    expect(res.status).toBe(200);
    const ins = queryMock.mock.calls.find(
      (c) =>
        String(c[0]).includes('INSERT INTO app.instance_setting') &&
        c[1]?.[0] === 'auth.idle_minutes'
    );
    expect(ins?.[1]?.[1]).toBe('0');
  });

  it('deletes the row for null and for the default itself', async () => {
    for (const wert of [null, 60]) {
      queryMock.mockClear();
      const res = await put({ idleMinutes: wert });
      expect(res.status).toBe(200);
      const del = queryMock.mock.calls.find((c) =>
        String(c[0]).includes('DELETE FROM app.instance_setting')
      );
      expect(del?.[1]).toEqual(['auth.idle_minutes']);
    }
  });

  it('refuses what is not a whole number of minutes in range', async () => {
    for (const wert of [-1, 1.5, 1441, '15', true]) {
      const res = await put({ idleMinutes: wert });
      expect(res.status).toBe(400);
    }
    const geschrieben = queryMock.mock.calls.some(
      (c) => String(c[0]).match(/INSERT|DELETE/) && c[1]?.[0] === 'auth.idle_minutes'
    );
    expect(geschrieben).toBe(false);
  });

  it('leaves the limit alone when the body does not name it', async () => {
    await put({ title: 'Mein System' });
    const angefasst = queryMock.mock.calls.some(
      (c) => String(c[0]).match(/INSERT|DELETE/) && c[1]?.[0] === 'auth.idle_minutes'
    );
    expect(angefasst).toBe(false);
  });

  it('stays admin-only', async () => {
    const res = await put({ idleMinutes: 15 }, userToken);
    expect(res.status).toBe(403);
  });
});
