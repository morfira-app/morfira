import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { parseStartApp } = await import('../services/instance-settings.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const userToken = signToken({ ...base, username: 'user', roles: [], isAdmin: false });

/** The identifiers of the built-in parts in the stand-in (ADR 0452, 0453). */
const CORE = 186;
const WISSEN = 252;
const MERKMAL: Record<number, string> = { [CORE]: 'core-verwaltung', [WISSEN]: 'wissen' };

/** The DB stand-in: `aktiveApps` are the identifiers that `app.application` lists as active. */
function mitApps(aktiveApps: number[], gespeichert: string | null = null) {
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM app.application WHERE id = $1')) {
      // Like the database: a built-in part drops out if the query excludes its attribute.
      const merkmal = MERKMAL[params[0] as number];
      const ausgeschlossen =
        merkmal !== undefined &&
        sql.includes('system_key <> ALL($2::text[])') &&
        (params[1] as string[]).includes(merkmal);
      return {
        rows:
          aktiveApps.includes(params[0] as number) && !ausgeschlossen ? [{ '?column?': 1 }] : [],
      };
    }
    if (sql.includes('SELECT value FROM app.instance_setting') && params[0] === 'ui.start_app') {
      return { rows: gespeichert === null ? [] : [{ value: gespeichert }] };
    }
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

/**
 * The start app as an instance-wide setting (ADR 0352).
 *
 * What is stored is the **identifier**, because the abbreviation moves on renaming (ADR 0269). Two lines
 * as with the app picker mode: **reading** turns everything unusable into “not set” (then
 * the first app opens, as before), **writing** rejects an identifier without an active app — otherwise
 * the admin would think a setting effective that never takes hold.
 */
describe('parseStartApp', () => {
  it('reads a stored id', () => {
    expect(parseStartApp('447')).toBe(447);
  });

  it('treats a missing or junk value as not set', () => {
    for (const wert of [null, '', '0', '-3', '4.5', 'dach', '12abc', '99999999999999999999']) {
      expect(parseStartApp(wert)).toBeNull();
    }
  });
});

describe('GET /api/branding', () => {
  it('reports the start app to every signed-in user (the shell decides with it)', async () => {
    mitApps([447], '447');
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.startApp).toBe(447);
  });

  it('reports null when nothing is stored', async () => {
    const res = await request(app).get('/api/branding').set('Authorization', `Bearer ${userToken}`);
    expect(res.body.data.startApp).toBeNull();
  });
});

describe('PUT /api/admin/instance-settings { startApp }', () => {
  const put = (body: unknown, token = adminToken) =>
    request(app)
      .put('/api/admin/instance-settings')
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);

  it('stores the id of an active app', async () => {
    mitApps([447]);
    const res = await put({ startApp: 447 });
    expect(res.status).toBe(200);
    const upsert = queryMock.mock.calls.find(
      (c) =>
        String(c[0]).includes('INSERT INTO app.instance_setting') && c[1]?.[0] === 'ui.start_app'
    );
    expect(upsert?.[1]?.[1]).toBe('447');
  });

  it('rejects an id without an active app instead of storing a setting that never applies', async () => {
    mitApps([447]);
    const res = await put({ startApp: 12 });
    expect(res.status).toBe(400);
    const geschrieben = queryMock.mock.calls.some((c) =>
      String(c[0]).includes('INSERT INTO app.instance_setting')
    );
    expect(geschrieben).toBe(false);
  });

  it('rejects the Core-Verwaltung — it lives in the administration, not among the apps (ADR 0452)', async () => {
    mitApps([447, CORE]);
    const res = await put({ startApp: CORE });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('not an active app of this installation');
  });

  it('accepts Wissen — a business may start with Wissen (ADR 0453)', async () => {
    mitApps([447, WISSEN]);
    const res = await put({ startApp: WISSEN });
    expect(res.status).toBe(200);
  });

  it('rejects anything that is not an id', async () => {
    mitApps([447]);
    for (const wert of ['447', 0, -1, 4.5, true, { id: 447 }]) {
      const res = await put({ startApp: wert });
      expect(res.status, JSON.stringify(wert)).toBe(400);
    }
  });

  it('deletes the row for null (nothing stored = the first app opens)', async () => {
    const res = await put({ startApp: null });
    expect(res.status).toBe(200);
    const del = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('DELETE FROM app.instance_setting')
    );
    expect(del?.[1]).toEqual(['ui.start_app']);
  });

  it('leaves the start app alone when the body does not name it', async () => {
    await put({ title: 'Mein System' });
    const angefasst = queryMock.mock.calls.some(
      (c) => String(c[0]).match(/INSERT|DELETE/) && c[1]?.[0] === 'ui.start_app'
    );
    expect(angefasst).toBe(false);
  });

  it('stays admin-only', async () => {
    mitApps([447]);
    const res = await put({ startApp: 447 }, userToken);
    expect(res.status).toBe(403);
  });
});
