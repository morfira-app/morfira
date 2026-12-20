import { pool } from '../../../db/pool.js';
import { decryptSecret, requireMasterKey } from '../crypto.js';
import { registerSecretProvider } from '../registry.js';
import type { SecretProvider } from '../types.js';

/**
 * DB-backed, encrypted-at-rest secrets (`application_secret`). Lets an admin supply a
 * connector/integration secret at runtime through the UI/API — **without a redeploy** — instead of
 * setting a `process.env` variable. Requires `SECRETS_KEY` (master key); missing key → 503 via
 * `requireMasterKey`.
 *
 * Two stocks (migration 107): the **own** ones of an app and the **global** ones (`app_id IS NULL`), which
 * make a cross-app connection usable. The app secret wins on a name clash —
 * an app can deliberately replace a central access with its own, but can never end up
 * unnoticed with a foreign one the other way round. Without `appId` (global connection) only the global
 * stock counts.
 */
const dbSecretProvider: SecretProvider = {
  async resolve(key, opts) {
    const res = await pool.query<{ ciphertext: string }>(
      `SELECT ciphertext FROM app.application_secret
       WHERE key = $2 AND (app_id = $1 OR app_id IS NULL)
       ORDER BY (app_id IS NULL) LIMIT 1`,
      [opts.appId ?? null, key]
    );
    const row = res.rows[0];
    if (!row) return undefined;
    return decryptSecret(row.ciphertext, requireMasterKey());
  },
};

registerSecretProvider('db', dbSecretProvider);
