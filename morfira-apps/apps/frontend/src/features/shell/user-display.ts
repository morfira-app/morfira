import type { AuthUser } from '../../stores/auth-store.js';

/**
 * Pure helpers for the user display in the header/user info modal (kebab-case, named exports,
 * coding rule 12). The render component (`UserInfoModal`) thus stays free of logic and
 * these functions are directly unit-testable (the frontend tests logic, not components).
 */

/**
 * Derives up to two uppercase letters as avatar initials. Prefers the display name
 * (first letters of the first two words), falls back to the username and returns
 * never an empty string — '?' as the last safeguard, so that the avatar never renders empty.
 */
export function userInitials(displayName: string, username: string): string {
  const source = displayName.trim() || username.trim();
  if (!source) return '?';
  const words = source.split(/\s+/).filter(Boolean);
  const letters =
    words.length >= 2 ? `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}` : source.slice(0, 2);
  return letters.toUpperCase() || '?';
}

/**
 * Maps the auth provider type (`domain`, e.g. `local`/`oidc`) to an i18n key. Unknown
 * providers fall back to the raw value (via `userMenu.accountType.fallback`), so that a new
 * auth provider needs no code special case here.
 */
export function accountTypeKey(domain: string): string {
  const known = ['local', 'konten', 'oidc'];
  return known.includes(domain)
    ? `userMenu.accountType.${domain}`
    : 'userMenu.accountType.fallback';
}

/** Highest permission level as an i18n key — for a meaningful badge in the permissions tab. */
export function clearanceKey(user: Pick<AuthUser, 'isAdmin' | 'isSuperAdmin'>): string {
  if (user.isSuperAdmin) return 'userMenu.clearance.superAdmin';
  if (user.isAdmin) return 'userMenu.clearance.admin';
  return 'userMenu.clearance.user';
}

/**
 * May the user change their password here? Only local accounts (ADR 0280) — dev login, SSO and
 * LDAP have their password elsewhere (or none at all), the server rejects the change there.
 */
export function canChangeOwnPassword(user: Pick<AuthUser, 'domain' | 'dev'>): boolean {
  // Not on the shared device (ADR 0328): the change ended all sessions, including the one on the
  // device.
  return user.domain === 'konten' && !user.dev;
}
