import { secretProviderTypeSchema } from '@morfira/zod-schemas';
import type { SecretMeta, SecretProviderType } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { getSecretProvider } from './registry.js';
import { encryptSecret, requireMasterKey } from './crypto.js';
import type { SecretResolveOpts } from './types.js';

// Register the shipped providers as a side effect (analog to connectors importing its drivers).
import './providers/env.js';
import './providers/db.js';

/**
 * Parses a stored secret reference into `{ provider, key }`. A recognized `"<scheme>:<key>"`
 * prefix selects the provider; **anything else** is treated as an `env` reference — keeping the
 * legacy `secret_env_key` (a bare env-var name) working unchanged.
 */
export function parseSecretRef(ref: string): { provider: SecretProviderType; key: string } {
  const idx = ref.indexOf(':');
  if (idx > 0) {
    const parsed = secretProviderTypeSchema.safeParse(ref.slice(0, idx));
    if (parsed.success) return { provider: parsed.data, key: ref.slice(idx + 1) };
  }
  return { provider: 'env', key: ref };
}

/**
 * Resolves a secret reference to its plaintext value at runtime via the provider registry.
 * Returns `undefined` for an empty ref or an unresolvable key (callers degrade, e.g. connect
 * without a password). An unknown provider is a configuration error → throws.
 */
export async function resolveSecret(
  ref: string | null | undefined,
  opts: SecretResolveOpts = {}
): Promise<string | undefined> {
  if (!ref) return undefined;
  const { provider, key } = parseSecretRef(ref);
  const impl = getSecretProvider(provider);
  if (!impl) {
    throw new AppError(
      500,
      'UNKNOWN_SECRET_PROVIDER',
      `No secret provider registered for '${provider}'`
    );
  }
  return impl.resolve(key, opts);
}

/**
 * Replaces `${secret:<provider>:<key>}` markers in a string with the secret resolved **server-side**
 * (`resolveSecret`, app-scoped) — never in the browser. Generic for header values (api data source,
 * `http_request`), so that e.g. a bearer/admin key comes from the secrets store instead of a plaintext variable.
 * Other `${…}` tokens stay untouched (the caller resolves them separately via `resolveTokens`).
 */
const SECRET_TOKEN_RE = /\$\{secret:([^}]+)\}/g;
export async function resolveSecretRefs(value: string, appId?: number): Promise<string> {
  const matches = [...value.matchAll(SECRET_TOKEN_RE)];
  if (matches.length === 0) return value;
  let out = value;
  for (const m of matches) {
    const secret = (await resolveSecret(m[1]!.trim(), appId !== undefined ? { appId } : {})) ?? '';
    out = out.replace(m[0], secret);
  }
  return out;
}

// ── Admin store (DB-backed, encrypted-at-rest secrets) ─────────────────────────────

/**
 * Upserts a secret; the value is encrypted before it touches the DB. `appId === null` writes to the
 * **global** stock (migration 107) — the one from which a cross-app connection draws its password.
 *
 * Two upsert paths, because `ON CONFLICT (app_id, key)` does not apply to global rows: Postgres considers
 * two NULLs distinct, the conflict would never occur and every write would create another
 * row. For the global ones the partial unique index `uq_application_secret_global_key`
 * ensures uniqueness, and it is also the conflict target.
 */
export async function setSecret(
  appId: number | null,
  key: string,
  value: string,
  username: string
): Promise<void> {
  const ciphertext = encryptSecret(value, requireMasterKey());
  if (appId === null) {
    await pool.query(
      `INSERT INTO app.application_secret (app_id, key, ciphertext, created_by)
       VALUES (NULL, $1, $2, $3)
       ON CONFLICT (key) WHERE app_id IS NULL
       DO UPDATE SET ciphertext = EXCLUDED.ciphertext, updated_at = NOW()`,
      [key, ciphertext, username]
    );
    return;
  }
  await pool.query(
    `INSERT INTO app.application_secret (app_id, key, ciphertext, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (app_id, key) DO UPDATE SET ciphertext = EXCLUDED.ciphertext, updated_at = NOW()`,
    [appId, key, ciphertext, username]
  );
}

/** Lists a scope's secret **keys** (+ updated_at) — never the value. `null` = globaler Bestand. */
export async function listSecrets(appId: number | null): Promise<SecretMeta[]> {
  const res = await pool.query<{ key: string; updated_at: string }>(
    `SELECT key, updated_at FROM app.application_secret
     WHERE app_id IS NOT DISTINCT FROM $1 ORDER BY key`,
    [appId]
  );
  return res.rows.map((r) => ({ key: r.key, updatedAt: r.updated_at }));
}

/** Deletes a secret in its scope (`null` = global). Returns true when a row was removed. */
export async function deleteSecret(appId: number | null, key: string): Promise<boolean> {
  const res = await pool.query(
    'DELETE FROM app.application_secret WHERE app_id IS NOT DISTINCT FROM $1 AND key = $2',
    [appId, key]
  );
  return (res.rowCount ?? 0) > 0;
}
