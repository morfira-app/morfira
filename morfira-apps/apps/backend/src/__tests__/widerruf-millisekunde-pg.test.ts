import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Per-user revocation (ADR 0298) against a **real**, fully migrated Postgres: the point in time
 * travels as milliseconds in `revoked_user_session.revoked_before` and comes back to the
 * millisecond on restart (`loadRevokedTokens`). Whether `to_timestamp(… / 1000)` and
 * `EXTRACT(EPOCH …) * 1000` do that, only the database shows — the dummy accepts any number.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or
 * `wegwerf`. If the schema is missing, all migrations run first.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));

const { revokeUserSessions, loadRevokedTokens, resetRevocationCache, isUserSessionRevoked } =
  await import('../services/auth/revoked-tokens.js');

describe.skipIf(!URL)('Widerruf je Nutzer gegen Postgres', () => {
  const nutzer = `ms-${Date.now()}`;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.revoked_user_session') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.revoked_user_session WHERE username = $1', [nutzer]);
    await halter.db?.end();
  });

  it('der gespeicherte Zeitpunkt kommt nach dem Neustart auf die Millisekunde zurück', async () => {
    const { revokedBeforeMs } = await revokeUserSessions(nutzer, 'meister');

    resetRevocationCache();
    expect(isUserSessionRevoked(nutzer, undefined, revokedBeforeMs)).toBe(false);
    await loadRevokedTokens();

    expect(isUserSessionRevoked(nutzer, undefined, revokedBeforeMs)).toBe(true);
    expect(isUserSessionRevoked(nutzer, undefined, revokedBeforeMs + 1)).toBe(false);
    expect(isUserSessionRevoked(nutzer, Math.floor(revokedBeforeMs / 1000), undefined)).toBe(true);

    const zeile = await halter.db!.query(
      `SELECT round(EXTRACT(EPOCH FROM revoked_before) * 1000)::bigint AS ms
         FROM app.revoked_user_session WHERE username = $1`,
      [nutzer]
    );
    expect(Number(zeile.rows[0].ms)).toBe(revokedBeforeMs);
  });
});
