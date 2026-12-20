import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Building from outside, part 2 (ADR 0428): a build run appears in “Aufsicht” (oversight) and jumps back as a whole.
 * Only an admin can go back to the checkpoint — the jump replaces the whole app configuration,
 * as in the version list; the current state is saved beforehand. A run without a checkpoint has
 * no earlier state.
 */

let lauf: Record<string, unknown> | undefined;
const queryMock = vi.fn(async (sql: unknown) => {
  const s = String(sql);
  // ruecknahmeErlaubt: the person vouches for the run (or is admin).
  if (s.includes('SELECT 1 FROM app.ai_run WHERE id = $1')) return { rows: [{}] };
  if (s.includes("r.kind = 'builder'")) return { rows: lauf ? [lauf] : [] };
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const restore = vi.fn(async () => ({ restoredFrom: 12, safetyVersion: 14 }));
vi.mock('../services/app-versioning.js', async (orig) => ({
  ...(await orig<object>()),
  restoreAppVersion: (...a: unknown[]) => restore(...(a as [])),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const token = (extra: Record<string, unknown> = {}) =>
  `Bearer ${signToken({
    userId: 7,
    username: 'erika',
    displayName: 'Erika',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  })}`;
const ADMIN = { username: 'admin', isAdmin: true };

const zurueck = (wer: string, body: Record<string, unknown> = {}) =>
  request(createApp())
    .post('/api/apps/aufsicht/laeufe/9/zurueck')
    .set('Authorization', wer)
    .send(body);

beforeEach(() => {
  lauf = { app_id: 5, checkpoint_id: 77 };
  restore.mockClear();
});

describe('Zum Stand vorher (ADR 0428)', () => {
  it('nur ein Admin — auch wer einsteht, springt ohne Admin-Recht nicht zurück', async () => {
    const res = await zurueck(token());
    expect(res.status).toBe(403);
    expect(restore).not.toHaveBeenCalled();
  });

  it('ein Lauf ohne Checkpoint hat keinen Stand vorher', async () => {
    lauf = { app_id: 5, checkpoint_id: null };
    const res = await zurueck(token(ADMIN));
    expect(res.status).toBe(404);
    expect(restore).not.toHaveBeenCalled();
  });

  it('springt auf den Checkpoint des Laufs, sichert den jetzigen Stand, fragt bei Verlust', async () => {
    const res = await zurueck(token(ADMIN), { keepTitle: 'Vor dem Rücksprung' });
    expect(res.status).toBe(200);
    expect(restore).toHaveBeenCalledWith(5, 77, 'admin', 'Vor dem Rücksprung', false);
    expect(res.body.data).toMatchObject({ appId: 5, restoredFrom: 12, safetyVersion: 14 });
    await zurueck(token(ADMIN), { confirmLoss: true });
    expect(restore).toHaveBeenLastCalledWith(5, 77, 'admin', expect.stringContaining('9'), true);
  });
});
