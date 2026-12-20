import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

const queryMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { meetsRole, requireRole, getUserAppRole, actionRunAllowed, assertActionRunnable } =
  await import('../middleware/rbac.js');
const { logAudit } = await import('../services/audit-service.js');

function mkReq(auth: { isAdmin: boolean; username: string } | undefined): Request {
  return { auth, params: { appId: '1' } } as unknown as Request;
}

/** Runs a middleware and resolves with the value passed to `next` (undefined = allowed). */
function run(mw: ReturnType<typeof requireRole>, req: Request): Promise<unknown> {
  return new Promise((resolve) => {
    void mw(req, {} as Response, ((err?: unknown) => resolve(err)) as NextFunction);
  });
}

beforeEach(() => queryMock.mockReset());

describe('meetsRole', () => {
  it('respects the viewer < editor < admin hierarchy', () => {
    expect(meetsRole('admin', 'editor')).toBe(true);
    expect(meetsRole('editor', 'editor')).toBe(true);
    expect(meetsRole('viewer', 'editor')).toBe(false);
    expect(meetsRole(null, 'viewer')).toBe(false);
  });
});

describe('requireRole', () => {
  it('lets a global admin pass without touching the DB', async () => {
    const err = await run(requireRole('editor'), mkReq({ isAdmin: true, username: 'admin' }));
    expect(err).toBeUndefined();
    expect(queryMock).not.toHaveBeenCalled();
  });

  // ADR 0299: an app without any assignment was readable by everyone signed in (S-06) — with real
  // accounts every account without a role thus read the Core console including keys and the Core's audit.
  it('verweigert ohne Rollenzuweisung auch das Lesen und sagt warum', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '0', role: null }] });
    const err = await run(requireRole('viewer'), mkReq({ isAdmin: false, username: 'geselle' }));
    expect(err).toMatchObject({ statusCode: 403 });
    expect((err as Error).message).toContain('no role assignments');
  });

  it('verweigert ohne Rollenzuweisung das Schreiben und sagt warum', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '0', role: null }] });
    const err = await run(requireRole('editor'), mkReq({ isAdmin: false, username: 'bob' }));
    expect(err).toBeInstanceOf(Error);
    // The message names the reason — otherwise after the upgrade the user faces a 403 on an
    // app that was still open yesterday.
    expect((err as Error).message).toContain('no role assignments');
  });

  it('denies a viewer on an editor route once roles exist', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '2', role: 'viewer' }] });
    const err = await run(requireRole('editor'), mkReq({ isAdmin: false, username: 'bob' }));
    expect(err).toBeInstanceOf(Error);
  });

  it('allows an editor on an editor route', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '2', role: 'editor' }] });
    const err = await run(requireRole('editor'), mkReq({ isAdmin: false, username: 'eve' }));
    expect(err).toBeUndefined();
  });

  it('denies a user with no role when roles are configured', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '2', role: null }] });
    const err = await run(requireRole('viewer'), mkReq({ isAdmin: false, username: 'nobody' }));
    expect(err).toBeInstanceOf(Error);
  });
});

describe('actionRunAllowed (B7)', () => {
  it('lets a global admin run any action', () => {
    expect(
      actionRunAllowed({
        isGlobalAdmin: true,
        userRole: null,
        minRole: 'admin',
      })
    ).toBe(true);
  });

  it('läuft ohne Rollenzuweisung nicht — Aktionen sind Schreibzugriff', () => {
    expect(
      actionRunAllowed({
        isGlobalAdmin: false,
        userRole: null,
        minRole: 'admin',
      })
    ).toBe(false);
    expect(
      actionRunAllowed({
        isGlobalAdmin: false,
        userRole: null,
        minRole: 'editor',
      })
    ).toBe(false);
    // Not even reading (ADR 0299) — the same rule as in `requireRole`, from the same function.
    expect(
      actionRunAllowed({
        isGlobalAdmin: false,
        userRole: null,
        minRole: 'viewer',
      })
    ).toBe(false);
  });

  it('blocks an editor from an admin-gated action', () => {
    expect(
      actionRunAllowed({
        isGlobalAdmin: false,
        userRole: 'editor',
        minRole: 'admin',
      })
    ).toBe(false);
  });

  it('lets an admin run an admin-gated action', () => {
    expect(
      actionRunAllowed({
        isGlobalAdmin: false,
        userRole: 'admin',
        minRole: 'admin',
      })
    ).toBe(true);
  });

  it('does not tighten below the editor floor (minRole=editor lets an editor run)', () => {
    expect(
      actionRunAllowed({
        isGlobalAdmin: false,
        userRole: 'editor',
        minRole: 'editor',
      })
    ).toBe(true);
  });
});

describe('assertActionRunnable (B7)', () => {
  it('passes a global admin without touching the DB', async () => {
    await expect(
      assertActionRunnable(1, 5, { isAdmin: true, username: 'admin' })
    ).resolves.toBeUndefined();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('throws 403 when an editor hits an admin-gated action', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '2', role: 'editor', min_role: 'admin' }] });
    await expect(
      assertActionRunnable(1, 5, { isAdmin: false, username: 'eve' })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it('defaults to the editor floor when the action sets no minRole', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ total: '2', role: 'editor', min_role: null }] });
    await expect(
      assertActionRunnable(1, 5, { isAdmin: false, username: 'eve' })
    ).resolves.toBeUndefined();
  });
});

describe('getUserAppRole', () => {
  it('returns the stored role or null', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ role: 'editor' }] });
    expect(await getUserAppRole(1, 'eve')).toBe('editor');
    queryMock.mockResolvedValueOnce({ rows: [] });
    expect(await getUserAppRole(1, 'ghost')).toBeNull();
  });
});

describe('logAudit', () => {
  it('inserts an audit row and never throws on DB failure', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await logAudit(db as never, {
      username: 'admin',
      action: 'grant_role',
      objectType: 'application_user_role',
      objectId: 'bob',
      appId: 1,
      after: { role: 'editor' },
    });
    expect(db.query).toHaveBeenCalledOnce();
    const failing = { query: vi.fn().mockRejectedValue(new Error('boom')) };
    await expect(
      logAudit(failing as never, {
        username: 'x',
        action: 'delete',
        objectType: 'application',
        objectId: 1,
      })
    ).resolves.toBeUndefined();
  });
});
