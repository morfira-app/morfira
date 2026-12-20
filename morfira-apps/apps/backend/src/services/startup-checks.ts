/**
 * Production startup guard (G3/G8). Pure, tested check of the required configuration —
 * `index.ts` aborts startup with a complete list of defects, instead of running in production
 * with insecure dev defaults (dev login, default secrets). The complete
 * configuration matrix is in `DEPLOYMENT.md`.
 * The texts are for the operators and come from the text catalog in their language (ADR 0592) —
 * every function takes `sprache`, default the instance language.
 */
import { betriebsSprache, text } from './texte/index.js';

export interface StartupCheckInput {
  env: Record<string, string | undefined>;
  /** All active auth providers (AUTH_PROVIDER list) with their configuration status. */
  authProviders: Array<{ type: string; configured: boolean }>;
}

const INSECURE_DEFAULTS = new Set([
  'change-me-in-production',
  'dev-secret-change-in-production',
  'dev-cookie-secret',
]);

/** Environments in which dev defaults are intended. **Everything else counts as production.** */
const DEV_ENVIRONMENTS = new Set(['development', 'test', '']);

/**
 * Whether this environment is production (audit S-13).
 *
 * Before, the whole guard hung on `NODE_ENV === 'production'` — a typo (`prod`, `Production`)
 * or a forgotten variable switched it off **completely**, and the server ran with the
 * dev secrets from the source code. The check is now inverted: only environments explicitly
 * marked as development are exempt. Whoever mistypes gets the stricter treatment —
 * that is the direction in which a mistake is cheap.
 */
export function isProductionEnv(nodeEnv: string | undefined): boolean {
  return !DEV_ENVIRONMENTS.has((nodeEnv ?? '').trim().toLowerCase());
}

/** Minimum length of the master key for DB secrets (scrypt derives 32 bytes from it). */
const MIN_SECRETS_KEY_LENGTH = 24;

/** Minimum length of the session keys: HS256 signs with 256 bits, below that it is guessing (ADR 0311). */
export const MIN_SESSION_SECRET_LENGTH = 32;

/**
 * Whether a value is a placeholder from a template instead of a secret (ADR 0311).
 *
 * `.env.morfira.example` carries `change-me` — whoever copies the file instead of letting `bootstrap.sh` run
 * had a key that everybody knows, and the guard knew only the three
 * dev defaults from the source code. A forged token with `isSuperAdmin` was one line of code.
 */
export function isPlaceholderSecret(value: string): boolean {
  return INSECURE_DEFAULTS.has(value) || /^change[-_ ]?me/i.test(value.trim());
}

/** What is wrong with a session key — `null` if nothing. */
function sessionSecretProblem(
  key: string,
  value: string | undefined,
  sprache: string
): string | null {
  if (!value) return text(sprache, 'betrieb.startFehlt', { name: key });
  if (isPlaceholderSecret(value)) {
    return text(sprache, 'betrieb.startSitzungPlatzhalter', { name: key });
  }
  if (value.length < MIN_SESSION_SECRET_LENGTH) {
    return text(sprache, 'betrieb.startSitzungZuKurz', {
      name: key,
      laenge: MIN_SESSION_SECRET_LENGTH,
    });
  }
  return null;
}

/** What is wrong with the master key — `null` if nothing or not set. */
function secretsKeyProblem(value: string | undefined, sprache: string): string | null {
  if (value === undefined || value === '') return null;
  if (isPlaceholderSecret(value)) return text(sprache, 'betrieb.startSecretsPlatzhalter');
  if (value.length < MIN_SECRETS_KEY_LENGTH) {
    return text(sprache, 'betrieb.startSecretsZuKurz', { laenge: MIN_SECRETS_KEY_LENGTH });
  }
  return null;
}

/**
 * Insecure configuration that is reported **in every environment** (audit S-13/S-17) — as a
 * warning, not as a startup ban.
 *
 * The point: an instance that accidentally runs with `NODE_ENV=prod` says so loudly at startup,
 * instead of quietly working with `dev-secret-change-in-production`. In production the same
 * points are a hard abort (see `collectStartupIssues`).
 */
export function collectStartupWarnings(
  env: Record<string, string | undefined>,
  sprache: string = betriebsSprache()
): string[] {
  return [...collectKeyWarnings(env, sprache), ...devLoginWarnings(env, sprache)];
}

/**
 * Only the key defects from `collectStartupWarnings` — without the dev login, which the operations check
 * assesses itself via the active sign-in providers (ADR 0376). `index.ts` remembers them at startup,
 * so that they are not only in the server log.
 */
export function collectKeyWarnings(
  env: Record<string, string | undefined>,
  sprache: string = betriebsSprache()
): string[] {
  const warnings: string[] = [];
  for (const key of ['JWT_SECRET', 'COOKIE_SECRET'] as const) {
    const problem = sessionSecretProblem(key, env[key], sprache);
    if (problem) warnings.push(problem);
  }
  const secretsKey = secretsKeyProblem(env['SECRETS_KEY'], sprache);
  if (secretsKey) warnings.push(secretsKey);
  return warnings;
}

/** Minimum length of the shared dev login password (ADR 0163) — also applies to `providers/local.ts`. */
export const MIN_DEV_LOGIN_PASSWORD_LENGTH = 12;

/**
 * The dev login is loud (ADR 0163): if it runs, startup says so — even if it is only
 * *intended* but blocked because of a missing password. In production it is a startup ban
 * anyway (`collectStartupIssues`); there is nothing to report here.
 */
function devLoginWarnings(env: Record<string, string | undefined>, sprache: string): string[] {
  if (isProductionEnv(env['NODE_ENV'])) return [];
  const types = (env['AUTH_PROVIDER'] ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (types.length > 0 && !types.includes('local')) return [];

  if (env['ALLOW_DEV_LOGIN'] !== '1') {
    return [text(sprache, 'betrieb.startDevLoginGesperrt')];
  }
  if ((env['DEV_LOGIN_PASSWORD'] ?? '').length < MIN_DEV_LOGIN_PASSWORD_LENGTH) {
    return [
      text(sprache, 'betrieb.startDevLoginPasswort', { laenge: MIN_DEV_LOGIN_PASSWORD_LENGTH }),
    ];
  }
  return [text(sprache, 'betrieb.startDevLoginAktiv')];
}

/** Returns all configuration defects for production operation (empty = ready to start). */
export function collectStartupIssues(
  input: StartupCheckInput,
  sprache: string = betriebsSprache()
): string[] {
  const { env, authProviders } = input;
  if (!isProductionEnv(env['NODE_ENV'])) return [];

  const issues: string[] = [];

  // S-17: the master key of the DB secrets had no check at all — a weak key was
  // silently accepted, and every encrypted value of the instance hangs on it.
  const secretsKey = secretsKeyProblem(env['SECRETS_KEY'], sprache);
  if (secretsKey) issues.push(secretsKey);

  for (const key of ['JWT_SECRET', 'COOKIE_SECRET'] as const) {
    const problem = sessionSecretProblem(key, env[key], sprache);
    if (problem) issues.push(problem);
  }

  if (!env['CORS_ORIGIN']) {
    issues.push(text(sprache, 'betrieb.startCorsFehlt'));
  }

  if (env['STORAGE_PROVIDER'] === 's3') {
    for (const key of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY'] as const) {
      if (!env[key]) {
        issues.push(text(sprache, 'betrieb.startS3Fehlt', { name: key }));
      }
    }
  }

  const authTypes = authProviders.map((p) => p.type);
  if (authTypes.includes('local')) {
    issues.push(text(sprache, 'betrieb.startLocalVerboten'));
  }
  const productive = authProviders.filter((p) => p.type !== 'local');
  if (productive.length === 0 && !authTypes.includes('local')) {
    issues.push(text(sprache, 'betrieb.startProviderLeer'));
  } else if (productive.length > 0 && !productive.some((p) => p.configured)) {
    issues.push(
      text(sprache, 'betrieb.startProviderUnkonfiguriert', {
        provider: productive.map((p) => p.type).join(', '),
      })
    );
  }

  return issues;
}
