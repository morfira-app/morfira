import { pool } from '../../db/pool.js';
import { config } from '../../config.js';
import { logger } from '../../logger.js';
import { closeConnections } from '../sse-manager.js';

/**
 * JWT-Revocation denylist. The internal session JWT is stateless; to invalidate one before
 * its `exp` (logout, lockout) we keep a denylist of revoked token ids (`jti`). `requireAuth`
 * rejects any token whose jti is listed. Lookups hit an in-process cache (synchronous, no
 * per-request DB query); `revoked_token` persists the set across restarts. Single-tenant per
 * deployment = one backend process, so the cache is authoritative.
 *
 * On top of that comes the **revocation per user** (ADR 0171, table `revoked_user_session`): a list of
 * all issued tokens does not exist, so the admin blocks a point in time — every token of the
 * user that was issued before it counts as revoked. Both paths also close the
 * open SSE connections of the token or user: a stream is checked only on setup.
 *
 * The point in time counts in **milliseconds** (ADR 0298): every token carries its issue time as
 * `iatMs`. With `iat` alone (seconds), a token issued **after** the revocation in the same
 * second would also fall — a sign-in right after resetting a password got a
 * token that was immediately invalid. Tokens without `iatMs` (issued before this rule) stay with the
 * seconds computation, which includes their whole second of issue.
 */

/** jti → expiry (epoch seconds). Only non-expired entries are kept. */
const revoked = new Map<string, number>();

/** username → point in time (epoch milliseconds): tokens issued up to and including then are revoked. */
const revokedUsers = new Map<string, number>();

/** How often the server cleans up the denylist — expired entries are just ballast. */
const CLEANUP_MS = 6 * 60 * 60 * 1000;
let cleanupTimer: ReturnType<typeof setInterval> | undefined;

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Lifetime of a session JWT in seconds (`SESSION_TTL_HOURS`, default 24 hours — ADR 0179). */
export function sessionTtlSeconds(): number {
  return config.sessionTtlHours * 3600;
}

/** Drops expired entries lazily so the cache cannot grow unbounded. */
function prune(): void {
  const now = nowSeconds();
  for (const [jti, exp] of revoked) {
    if (exp <= now) revoked.delete(jti);
  }
  // A user entry affects only tokens issued before it. If it is older than the
  // token lifetime, every one of these tokens has expired anyway.
  const horizon = (now - sessionTtlSeconds()) * 1000;
  for (const [username, before] of revokedUsers) {
    if (before < horizon) revokedUsers.delete(username);
  }
}

/** Synchronous cache check used by `requireAuth`. */
export function isTokenRevoked(jti: string): boolean {
  const exp = revoked.get(jti);
  if (exp === undefined) return false;
  if (exp <= nowSeconds()) {
    revoked.delete(jti);
    return false;
  }
  return true;
}

/**
 * Was a token with this issue time issued up to the revocation `beforeMs`? With `iatMs`
 * to the millisecond; without (existing data) via `iat` in seconds, including the whole second
 * of the revocation. Without either: yes (fail closed) — `jsonwebtoken` always sets `iat`.
 */
export function issuedUpTo(
  iat: number | undefined,
  iatMs: number | undefined,
  beforeMs: number
): boolean {
  if (iatMs !== undefined) return iatMs <= beforeMs;
  if (iat === undefined) return true;
  return iat <= Math.floor(beforeMs / 1000);
}

/** Were this user's sessions ended after the token was issued? */
export function isUserSessionRevoked(
  username: string,
  iat: number | undefined,
  iatMs?: number
): boolean {
  const beforeMs = revokedUsers.get(username);
  if (beforeMs === undefined) return false;
  return issuedUpTo(iat, iatMs, beforeMs);
}

/** Revokes a token: adds it to the cache immediately and persists it (failure-tolerant). */
export async function revokeToken(
  jti: string,
  expSeconds: number,
  username: string
): Promise<void> {
  revoked.set(jti, expSeconds);
  // Also close this token's open stream (ADR 0171) — otherwise it keeps reading along after the
  // logout.
  closeConnections((_user, session) => session.jti === jti);
  try {
    await pool.query(
      `INSERT INTO app.revoked_token (jti, expires_at, username)
       VALUES ($1, to_timestamp($2), $3)
       ON CONFLICT (jti) DO NOTHING`,
      [jti, expSeconds, username]
    );
  } catch (err) {
    // The cache already blocks the token in this process; persistence is best-effort.
    logger.error({ err }, 'Failed to persist revoked token');
  }
}

/**
 * Ends all sessions of a user (ADR 0171): every token issued up to now is
 * rejected, open streams are closed. Unlike on logout, saving here is
 * **not** lenient: an admin who ends a session must be able to rely on
 * it staying ended after a restart — if the database fails, the call fails.
 *
 * Computation is in milliseconds (ADR 0298): a sign-in after the revocation applies immediately, even in
 * the same second. `revokedBefore` stays in seconds for the answer of the admin route.
 */
export async function revokeUserSessions(
  username: string,
  revokedBy: string
): Promise<{ revokedBefore: number; revokedBeforeMs: number; closedStreams: number }> {
  const revokedBeforeMs = await speichereWiderruf(username, revokedBy);
  const closedStreams = closeConnections(
    (user, session) => user === username && issuedUpTo(session.iat, session.iatMs, revokedBeforeMs)
  );
  return { revokedBefore: Math.floor(revokedBeforeMs / 1000), revokedBeforeMs, closedStreams };
}

/** Writes the revocation of a key (table + cache) and returns the point in time. */
async function speichereWiderruf(schluessel: string, revokedBy: string): Promise<number> {
  const revokedBeforeMs = Date.now();
  await pool.query(
    `INSERT INTO app.revoked_user_session (username, revoked_before, revoked_by)
     VALUES ($1, to_timestamp($2::double precision / 1000), $3)
     ON CONFLICT (username) DO UPDATE
       SET revoked_before = EXCLUDED.revoked_before,
           revoked_by = EXCLUDED.revoked_by,
           revoked_at = NOW()`,
    [schluessel, revokedBeforeMs, revokedBy]
  );
  revokedUsers.set(schluessel, revokedBeforeMs);
  return revokedBeforeMs;
}

/**
 * Key of the revocation of a PIN session: a person on a device (ADR 0328). Lives in
 * the same table as the user revocations; an account login never contains `:`
 * (`KONTO_LOGIN_PATTERN`), so the key cannot hit an account.
 */
export function pinSitzungSchluessel(geraetLogin: string, personLogin: string): string {
  return `pin:${geraetLogin}:${personLogin}`;
}

/** Was this person's PIN session on this device ended after the token was issued? */
export function isPinSessionRevoked(
  geraetLogin: string,
  personLogin: string,
  iat: number | undefined,
  iatMs?: number
): boolean {
  return isUserSessionRevoked(pinSitzungSchluessel(geraetLogin, personLogin), iat, iatMs);
}

/**
 * Ends a person's PIN sessions on **one** device (ADR 0328): if they are removed from its
 * assignment, their running session must not continue until expiry. Their
 * sessions with password and on other devices stay untouched. Like `revokeUserSessions` not
 * lenient on saving.
 */
export async function revokePinSessions(
  geraetLogin: string,
  personLogin: string,
  revokedBy: string
): Promise<number> {
  const revokedBeforeMs = await speichereWiderruf(
    pinSitzungSchluessel(geraetLogin, personLogin),
    revokedBy
  );
  return closeConnections(
    (user, session) =>
      user === personLogin &&
      session.dev === geraetLogin &&
      issuedUpTo(session.iat, session.iatMs, revokedBeforeMs)
  );
}

/** Removes what can no longer hit anything — in the table as in the cache. */
async function deleteExpiredEntries(): Promise<void> {
  await pool.query('DELETE FROM app.revoked_token WHERE expires_at <= NOW()');
  await pool.query(
    `DELETE FROM app.revoked_user_session WHERE revoked_before < NOW() - make_interval(secs => $1)`,
    [sessionTtlSeconds()]
  );
  prune();
}

/**
 * Loads the non-expired denylist from the DB into the cache and clears expired rows.
 * Call once at startup (from index.ts), never from createApp()/tests.
 */
export async function loadRevokedTokens(): Promise<void> {
  await deleteExpiredEntries();
  const result = await pool.query<{ jti: string; exp: string }>(
    `SELECT jti, EXTRACT(EPOCH FROM expires_at)::bigint AS exp FROM app.revoked_token`
  );
  revoked.clear();
  for (const row of result.rows) {
    revoked.set(row.jti, Number(row.exp));
  }
  const users = await pool.query<{ username: string; before_ms: string }>(
    `SELECT username, round(EXTRACT(EPOCH FROM revoked_before) * 1000)::bigint AS before_ms
       FROM app.revoked_user_session`
  );
  revokedUsers.clear();
  for (const row of users.rows) {
    revokedUsers.set(row.username, Number(row.before_ms));
  }
  prune();
}

/**
 * Cleans up the denylist regularly (ADR 0171). Until then that happened only at startup — an instance
 * that ran for months collected every logout. Only from `index.ts`, like `loadRevokedTokens`.
 */
export function startRevocationCleanup(): void {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => {
    deleteExpiredEntries().catch((err) => logger.warn({ err }, 'Revocation cleanup failed'));
  }, CLEANUP_MS);
  cleanupTimer.unref?.();
}

/** For tests only: clear the cache. */
export function resetRevocationCache(): void {
  revoked.clear();
  revokedUsers.clear();
}
