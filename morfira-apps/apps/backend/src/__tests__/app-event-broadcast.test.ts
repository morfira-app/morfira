import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Response } from 'express';

// Mock DB pool before importing the service under test.
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { broadcastAppEvent } = await import('../services/events/app-event-broadcast.js');
const { addConnection, removeConnection } = await import('../services/sse-manager.js');

function fakeRes(): Response & { writes: string[] } {
  const writes: string[] = [];
  return { writes, write: (chunk: string) => writes.push(chunk) } as unknown as Response & {
    writes: string[];
  };
}

beforeEach(() => {
  queryMock.mockReset();
});

describe('broadcastAppEvent (ADR 0057) — access-scoped fan-out', () => {
  it('RBAC app: assigned user and admin receive, unassigned user receives NOTHING', async () => {
    const alice = fakeRes(); // assigned
    const bob = fakeRes(); // NOT assigned — must not see the event
    const root = fakeRes(); // global admin — always passes
    addConnection('alice', alice, false);
    addConnection('bob', bob, false);
    addConnection('root', root, true);
    queryMock.mockResolvedValueOnce({ rows: [{ username: 'alice' }] });

    await broadcastAppEvent(7, 'order:approved', { id: 42 }, 'action');

    expect(alice.writes.join('')).toContain('event: app:event');
    expect(alice.writes.join('')).toContain('"name":"order:approved"');
    expect(bob.writes.join('')).toBe('');
    expect(root.writes.join('')).toContain('event: app:event');
    // Only non-admins are matched against the assignments.
    expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('application_user_role'), [
      7,
      ['alice', 'bob'],
    ]);

    removeConnection('alice', alice);
    removeConnection('bob', bob);
    removeConnection('root', root);
  });

  it('app without any assignment reaches only global admins (ADR 0299)', async () => {
    const alice = fakeRes();
    const root = fakeRes();
    addConnection('alice', alice, false);
    addConnection('root', root, true);
    queryMock.mockResolvedValueOnce({ rows: [] });

    await broadcastAppEvent(7, 'stock:changed', undefined, 'workflow');

    expect(alice.writes.join('')).toBe('');
    expect(root.writes.join('')).toContain('"source":"workflow"');

    removeConnection('alice', alice);
    removeConnection('root', root);
  });

  it('admin-only connections skip the DB entirely', async () => {
    const root = fakeRes();
    addConnection('root', root, true);

    await broadcastAppEvent(7, 'ping', undefined, 'action');

    expect(queryMock).not.toHaveBeenCalled();
    expect(root.writes.join('')).toContain('event: app:event');

    removeConnection('root', root);
  });

  it('fails closed on a DB error: non-admins get nothing, nothing throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const alice = fakeRes();
    const root = fakeRes();
    addConnection('alice', alice, false);
    addConnection('root', root, true);
    queryMock.mockRejectedValueOnce(new Error('db down'));

    await expect(broadcastAppEvent(7, 'x', undefined, 'action')).resolves.toBeUndefined();

    expect(alice.writes.join('')).toBe('');
    expect(root.writes.join('')).toContain('event: app:event');
    expect(warn).toHaveBeenCalled();

    warn.mockRestore();
    removeConnection('alice', alice);
    removeConnection('root', root);
  });

  it('no connected users → no query, no delivery', async () => {
    await broadcastAppEvent(7, 'x', undefined, 'action');
    expect(queryMock).not.toHaveBeenCalled();
  });
});
