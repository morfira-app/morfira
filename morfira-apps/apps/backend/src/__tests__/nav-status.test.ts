import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { pool } = await import('../db/pool.js');
const ops = await import('../services/ops/index.js');
const betriebsCheck = await import('../services/betriebs-check/index.js');

/**
 * The return channel into the admin menu (ADR 0098). Three promises hang on it:
 *
 * It is **admin-only** — the number of open access requests and active alerts is a statement
 * about the health of the instance, not information for everyone signed in. It is **one** request
 * for all counters; a menu that queries per entry gets more expensive with every further counter. And
 * the `?appId=` filter really takes effect: “Zugriff & Audit" (access and audit) sits in the app group, a counter
 * across all apps would simply be the wrong number there.
 */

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

const OPS_STATUS = {
  disks: [{ key: 'backups', path: '/backups', totalBytes: 100, freeBytes: 5, usedPercent: 95 }],
  dbSizeBytes: 1,
  backup: {
    configured: false,
    dir: null,
    running: false,
    keep: 14,
    lastSuccessAt: null,
    lastRun: null,
  },
  migrations: { applied: 1, pending: 0 },
  runs24h: { actions: { total: 0, errors: 0 }, workflows: { total: 0, errors: 0 } },
  intake: { activeCount: 0, stalled: [] },
  retention: { failing: [] },
  auditWriteFailures: 0,
  nachweisLuecken: 0,
  offsite: { kind: 'fehlt' },
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(pool.query).mockReset();
  vi.mocked(pool.query).mockResolvedValue({ rows: [{ count: '3' }], rowCount: 1 } as never);
  vi.spyOn(ops, 'getOpsStatus').mockResolvedValue(OPS_STATUS as never);
  vi.spyOn(betriebsCheck, 'betriebsCheckStand').mockResolvedValue({ offenMuss: 2 } as never);
});

describe('GET /api/admin/nav-status', () => {
  it('weist Nicht-Angemeldete und Nicht-Admins ab', async () => {
    expect((await request(app).get('/api/admin/nav-status')).status).toBe(401);
    const res = await request(app)
      .get('/api/admin/nav-status')
      .set('Authorization', `Bearer ${token(false)}`);
    expect(res.status).toBe(403);
  });

  it('liefert beide Zähler in einer Antwort', async () => {
    const res = await request(app)
      .get('/api/admin/nav-status')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      openAccessRequests: 3,
      activeAlerts: 1,
      offeneBetriebspunkte: 2,
    });
  });

  it('liest den Betriebs-Check aus dem Zwischenstand, nicht frisch je Menü-Abruf', async () => {
    await request(app)
      .get('/api/admin/nav-status')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(betriebsCheck.betriebsCheckStand).toHaveBeenCalledWith();
  });

  it('liefert die Zugriffsanfragen auch, wenn der Betriebs-Check scheitert', async () => {
    vi.spyOn(betriebsCheck, 'betriebsCheckStand').mockRejectedValue(new Error('kaputt'));
    const res = await request(app)
      .get('/api/admin/nav-status')
      .set('Authorization', `Bearer ${token(true)}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ openAccessRequests: 3, offeneBetriebspunkte: null });
  });

  it('filtert die Zugriffsanfragen auf die gewählte App', async () => {
    await request(app)
      .get('/api/admin/nav-status?appId=7')
      .set('Authorization', `Bearer ${token(true)}`);
    const [sql, params] = vi.mocked(pool.query).mock.calls[0] ?? [];
    expect(String(sql)).toContain('app_id = $1');
    expect(params).toEqual([7]);
  });

  it('ignoriert eine unbrauchbare appId, statt zu scheitern', async () => {
    for (const roh of ['abc', '-1', '0', '']) {
      vi.mocked(pool.query).mockClear();
      const res = await request(app)
        .get(`/api/admin/nav-status?appId=${roh}`)
        .set('Authorization', `Bearer ${token(true)}`);
      expect(res.status).toBe(200);
      const [sql] = vi.mocked(pool.query).mock.calls[0] ?? [];
      expect(String(sql)).not.toContain('app_id');
    }
  });
});
