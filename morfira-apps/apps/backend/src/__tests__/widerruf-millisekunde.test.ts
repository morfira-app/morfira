import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Response } from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Guard for ADR 0298: **Per-user revocation calculates in milliseconds.**
 *
 * Before, every token with `iat` (seconds) up to and including the revocation second counted as
 * revoked — even one issued **after** the revocation in the same second. Found live on
 * 2026-10-17 (finding K2): password reset, logged in immediately, and the new token was already
 * dead (401 TOKEN_REVOKED); with a 2.5 s pause it worked.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { addConnection } = await import('../services/sse-manager.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { config } = await import('../config.js');
const { revokeUserSessions, resetRevocationCache, issuedUpTo } =
  await import('../services/auth/revoked-tokens.js');

const app = createApp();
/** One second with room before and after: 12:00:00.000 … 12:00:00.999. */
const SEKUNDE = Date.UTC(2026, 9, 17, 12, 0, 0);

function tokenFor(username: string): string {
  return signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: [],
    isAdmin: false,
    isSuperAdmin: false,
  });
}

/** A token as issued before ADR 0298: only `iat`, no `iatMs`. */
function altesToken(username: string, iat: number): string {
  return jwt.sign(
    { userId: 1, username, displayName: username, domain: 'morfira', roles: [], iat },
    config.jwtSecret,
    { algorithm: 'HS256', expiresIn: 3600, jwtid: `alt-${iat}` }
  );
}

const status = async (token: string) =>
  (await request(app).get('/api/notifications').set('Authorization', `Bearer ${token}`)).status;

beforeEach(() => {
  resetRevocationCache();
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Widerruf auf die Millisekunde (ADR 0298)', () => {
  it('eine Anmeldung nach dem Widerruf gilt sofort — auch in derselben Sekunde (K2)', async () => {
    vi.setSystemTime(SEKUNDE + 100);
    const vorher = tokenFor('geselle');
    vi.setSystemTime(SEKUNDE + 200);
    await revokeUserSessions('geselle', 'meister');
    vi.setSystemTime(SEKUNDE + 300);
    const danach = tokenFor('geselle');

    expect(await status(vorher)).toBe(401);
    expect(await status(danach)).toBe(200);
  });

  it('ein Token aus derselben Millisekunde wie der Widerruf fällt mit', async () => {
    vi.setSystemTime(SEKUNDE + 500);
    const gleichzeitig = tokenFor('geselle');
    await revokeUserSessions('geselle', 'meister');
    expect(await status(gleichzeitig)).toBe(401);
  });

  it('ein Token ohne iatMs (vor ADR 0298) bleibt bei der Sekunde: die ganze Widerrufssekunde fällt', async () => {
    vi.setSystemTime(SEKUNDE + 200);
    await revokeUserSessions('geselle', 'meister');
    vi.setSystemTime(SEKUNDE + 1500);
    const sekunde = Math.floor(SEKUNDE / 1000);
    expect(await status(altesToken('geselle', sekunde))).toBe(401);
    expect(await status(altesToken('geselle', sekunde + 1))).toBe(200);
  });

  it('speichert den Zeitpunkt in Millisekunden', async () => {
    vi.setSystemTime(SEKUNDE + 250);
    const { revokedBefore, revokedBeforeMs } = await revokeUserSessions('geselle', 'meister');
    expect(revokedBeforeMs).toBe(SEKUNDE + 250);
    expect(revokedBefore).toBe(Math.floor(SEKUNDE / 1000));
    const insert = queryMock.mock.calls.find((c) =>
      /INSERT INTO app\.revoked_user_session/.test(String(c[0]))
    );
    expect(String(insert?.[0])).toMatch(/to_timestamp\(\$2::double precision \/ 1000\)/);
    expect(insert?.[1]?.[1]).toBe(SEKUNDE + 250);
  });

  it('der Widerruf schließt nur Streams, die bis dahin geöffnet wurden', async () => {
    const res = () => {
      const r = { ended: false, write: () => true, end: () => (r.ended = true) };
      return r as unknown as Response & { ended: boolean };
    };
    const alt = res();
    const neu = res();
    const exp = Math.floor(SEKUNDE / 1000) + 3600;
    addConnection('stream-nutzer', alt, false, { jti: 's1', iatMs: SEKUNDE + 100, exp });
    addConnection('stream-nutzer', neu, false, { jti: 's2', iatMs: SEKUNDE + 900, exp });
    vi.setSystemTime(SEKUNDE + 500);
    const { closedStreams } = await revokeUserSessions('stream-nutzer', 'meister');
    expect(closedStreams).toBe(1);
    expect(alt.ended).toBe(true);
    expect(neu.ended).toBe(false);
  });

  it('issuedUpTo: Millisekunden vor Sekunden, ohne beides fail closed', () => {
    expect(issuedUpTo(undefined, SEKUNDE + 1, SEKUNDE)).toBe(false);
    expect(issuedUpTo(undefined, SEKUNDE, SEKUNDE)).toBe(true);
    expect(issuedUpTo(Math.floor(SEKUNDE / 1000), undefined, SEKUNDE + 999)).toBe(true);
    expect(issuedUpTo(Math.floor(SEKUNDE / 1000) + 1, undefined, SEKUNDE + 999)).toBe(false);
    expect(issuedUpTo(undefined, undefined, SEKUNDE)).toBe(true);
  });
});
