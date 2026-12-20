import { createHash, timingSafeEqual } from 'node:crypto';
import { AppError } from '../../../middleware/error-handler.js';
import { isProductionEnv, MIN_DEV_LOGIN_PASSWORD_LENGTH } from '../../startup-checks.js';
import { kontoExistiert } from '../konten.js';
import { registerAuthProvider } from '../registry.js';
import type { AuthIdentity, AuthProvider } from '../types.js';

/**
 * Why the dev login is currently not available — or `null` if it is.
 *
 * It is locked three times over (ADR 0163):
 * 1. **Never in production.** Authoritative is `isProductionEnv`, the same fail-closed reading as the
 *    startup guard: `prod` or `Production` count as production, not as development.
 * 2. **Only on explicit request** (`ALLOW_DEV_LOGIN=1`). Before, it was enough *not* to be
 *    in production mode — and that is exactly the bundle's default. A freshly
 *    started instance thereby accepted every username with the password `dev`, `admin` as
 *    superadmin.
 * 3. **With a password of its own** (`DEV_LOGIN_PASSWORD`, at least twelve characters). A fixed
 *    password in the source code is no password for anyone who knows the source code.
 */
export function devLoginBlocker(
  env: Record<string, string | undefined> = process.env
): string | null {
  if (isProductionEnv(env['NODE_ENV'])) return 'Dev login is disabled in production';
  if (env['ALLOW_DEV_LOGIN'] !== '1') {
    return 'Dev login is disabled — set ALLOW_DEV_LOGIN=1 to enable it';
  }
  if ((env['DEV_LOGIN_PASSWORD'] ?? '').length < MIN_DEV_LOGIN_PASSWORD_LENGTH) {
    return `Dev login is disabled — DEV_LOGIN_PASSWORD must be set (at least ${MIN_DEV_LOGIN_PASSWORD_LENGTH} characters)`;
  }
  return null;
}

/** Constant-time comparison — over the hashes, so that the length reveals nothing either. */
function passwordMatches(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Dev login as the `local` provider: a **shared** password for every username, `admin` is
 * also superadmin. That is a tool for development and transition, not an account system — real
 * local accounts are the `konten` provider (ADR 0280); the dev login does not accept a name that has an account.
 */
export const localAuthProvider: AuthProvider = {
  isConfigured(): boolean {
    return devLoginBlocker() === null;
  },

  async authenticate(credentials: { username: string; password: string }): Promise<AuthIdentity> {
    const blocker = devLoginBlocker();
    if (blocker) throw new AppError(501, 'NOT_IMPLEMENTED', blocker);
    if (!passwordMatches(credentials.password, process.env['DEV_LOGIN_PASSWORD'] ?? '')) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }
    // A name with an account of its own (ADR 0280) belongs to the account. Otherwise the shared password would be
    // a master key for every real account — the roles hang on the name, not on the provider.
    if (await kontoExistiert(credentials.username)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }
    // Dev convention: `admin` is also superadmin (highest level, e.g. runtime inspection
    // → page builder). In production the superadmin status runs via the respective provider.
    const isAdmin = credentials.username === 'admin';
    return {
      username: credentials.username,
      displayName: credentials.username,
      isAdmin,
      isSuperAdmin: isAdmin,
      groups: isAdmin ? ['admin', 'user'] : ['user'],
    };
  },

  // The same rule as on sign-in — and only as long as the dev login is open (ADR 0171). If it is
  // switched off, an old `admin` token no longer carries admin permissions.
  currentPrivileges({ username }) {
    const isAdmin = devLoginBlocker() === null && username === 'admin';
    return { isAdmin, isSuperAdmin: isAdmin };
  },
};

registerAuthProvider('local', localAuthProvider);
