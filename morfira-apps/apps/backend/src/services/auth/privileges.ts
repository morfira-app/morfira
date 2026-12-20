import { activeAuthProviderTypes, getAuthProvider } from './registry.js';
import type { Privileges } from './types.js';

/**
 * The permission flags of a session, **determined fresh per request** (ADR 0171).
 *
 * `isAdmin`/`isSuperAdmin` used to be baked into the session JWT and applied as long as the
 * token lived — up to seven days. Everything they are derived from, however, is available without a round trip
 * to the identity source: the name and the groups travel in the token, the admin groups and the
 * dev-login switch are in the configuration. So `requireAuth` asks the provider that issued the
 * token (`domain`) for today's level.
 *
 * - **Provider no longer active** (removed from `AUTH_PROVIDER`): no permission level. The source
 *   that conferred it is switched off.
 * - **Provider unknown or without `currentPrivileges`**: the flags from the token. That affects only
 *   tokens that no built-in provider issued (test data with `domain: 'morfira'`) —
 *   none can be forged, `requireAuth` checks the signature beforehand.
 */
export function currentPrivileges(auth: {
  domain: string;
  username: string;
  roles?: string[];
  isAdmin: boolean;
  isSuperAdmin: boolean;
}): Privileges {
  const provider = getAuthProvider(auth.domain);
  if (!provider?.currentPrivileges) {
    return { isAdmin: auth.isAdmin, isSuperAdmin: auth.isSuperAdmin };
  }
  if (!activeAuthProviderTypes().includes(auth.domain)) {
    return { isAdmin: false, isSuperAdmin: false };
  }
  return provider.currentPrivileges({ username: auth.username, groups: auth.roles ?? [] });
}
