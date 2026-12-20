import { AppError } from '../../../middleware/error-handler.js';
import { registerSecretProvider } from '../registry.js';
import type { SecretProvider } from '../types.js';

/**
 * The **only** place in the backend allowed to read a resolved secret from `process.env`.
 * Synchronous so call sites that need a value at module-init time (e.g. the LLM client) can
 * still route through the env provider instead of touching `process.env` themselves.
 *
 * Direct calls from the code (OIDC, LDAP, S3 secret) go through here and are not
 * restricted — the code knows what it reads. What is restricted is the **reference** from configuration
 * (`env:NAME`, `${secret:env:NAME}`), see `isEnvSecretAllowed`.
 */
export function readEnvSecret(key: string): string | undefined {
  const value = process.env[key];
  return value && value.length > 0 ? value : undefined;
}

/**
 * The keys the instance itself depends on. Whoever knows one of them forges sessions
 * (`JWT_SECRET`), decrypts every stored secret (`SECRETS_KEY`) or talks directly
 * to the database. No configuration reference may read them — not even if an operator
 * accidentally enters them in `SECRET_ENV_ALLOW`.
 */
const NIE_PER_VERWEIS = new Set([
  'JWT_SECRET',
  'COOKIE_SECRET',
  'SECRETS_KEY',
  'DATABASE_URL',
  'READ_DATABASE_URL',
  'BACKUP_DATABASE_URL',
  'DDL_DATABASE_URL',
  'APP_DB_ROLE_SECRET',
  'DB_PASSWORD',
  'PGPASSWORD',
  'DEV_LOGIN_PASSWORD',
  'APPS_MCP_TOKEN',
  'OIDC_CLIENT_SECRET',
  'LDAP_BIND_PASSWORD',
  'S3_SECRET_KEY',
  // Client secret of mail sending via OAuth2 (ADR 0438) — `email.ts` reads it directly. Depending on the
  // permission of the app registration it sends on behalf of any mailboxes of the tenant.
  'SMTP_OAUTH2_CLIENT_SECRET',
  // The core keys that Compose passes through for the reconciliation of the built-in parts (ADR 0451). The
  // admin key may do everything in core; the reconciliation reads them directly (`readEnvSecret`) and stores them
  // as app-owned `db:` secrets of the built-in parts — a reference from configuration never gets
  // them, not even via `SECRET_ENV_ALLOW`.
  'CORE_ADMIN_KEY',
  'CORE_API_KEY',
  'APPS_AI_BACKEND_KEY',
]);

/** References that the product sets itself (default LLM connection from the environment, mail sending). */
const PRODUKT_VERWEISE = new Set(['ANTHROPIC_API_KEY', 'AI_OPENAI_API_KEY', 'SMTP_PASS']);

/** Prefix for secrets that an operator puts into the environment specifically for references. */
export const APP_SECRET_ENV_PREFIX = 'APP_SECRET_';

/**
 * May a configuration reference read this environment variable? (ADR 0164)
 *
 * Before, `env:<anything>` read every variable of the process. Together with a path that was allowed to change its
 * host, a single reference sufficed to send `JWT_SECRET` to a foreign address.
 * Now a **positive list** applies: the product's references, everything with `APP_SECRET_`, and what the
 * operator explicitly releases in `SECRET_ENV_ALLOW` (comma-separated) — never the core keys.
 * The preferred path remains the encrypted store (`db:`).
 */
export function isEnvSecretAllowed(
  key: string,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (NIE_PER_VERWEIS.has(key)) return false;
  if (PRODUKT_VERWEISE.has(key) || key.startsWith(APP_SECRET_ENV_PREFIX)) return true;
  const allow = (env['SECRET_ENV_ALLOW'] ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean);
  return allow.includes(key);
}

/**
 * This is what a variable name usually looks like (`UPPER_WITH_UNDERSCORE`). Everything else — even a
 * lowercase hex key — is probably a pasted value and is not repeated.
 */
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

const envSecretProvider: SecretProvider = {
  resolve: (key) => {
    if (!isEnvSecretAllowed(key)) {
      // A prefix-less reference counts as an environment variable — whoever accidentally enters the **key itself**
      // instead of a reference ends up here. Then do not repeat the name: it would be the
      // key, and the message travels all the way to the UI and the log.
      const name = ENV_NAME.test(key)
        ? `'${key}'`
        : '(value not shown — looks like a pasted secret, not a variable name)';
      return Promise.reject(
        new AppError(
          400,
          'SECRET_ENV_NOT_ALLOWED',
          `Environment variable ${name} is not released for secret references — use the encrypted store (db:NAME), the prefix ${APP_SECRET_ENV_PREFIX}, or list it in SECRET_ENV_ALLOW`
        )
      );
    }
    return Promise.resolve(readEnvSecret(key));
  },
};

registerSecretProvider('env', envSecretProvider);
