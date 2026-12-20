import { registerAuthProvider } from '../registry.js';
import { KONTO_GRUPPE_ADMIN, KONTO_GRUPPE_SUPERADMIN, kontoAnmelden } from '../konten.js';
import type { AuthProvider } from '../types.js';

/**
 * Local accounts as an auth provider (ADR 0280): name and own password, checked against
 * `app.user_account`. Unlike the dev login (`local`) **also permitted in production** — for
 * operation without a directory service, which OIDC/LDAP do not cover.
 *
 * The permission level travels as a group in the session (`admin`, `superadmin`) and is read from it per request.
 * Here that is no “believing the token” (ADR 0171): every change of the level
 * or the lock ends the account's sessions (`konten.ts`), so a token with an outdated level
 * no longer applies.
 */
export const kontenAuthProvider: AuthProvider = {
  isConfigured(): boolean {
    return true;
  },

  authenticate(credentials) {
    return kontoAnmelden(credentials.username, credentials.password);
  },

  currentPrivileges({ groups }) {
    return {
      isAdmin: groups.includes(KONTO_GRUPPE_ADMIN),
      isSuperAdmin: groups.includes(KONTO_GRUPPE_SUPERADMIN),
    };
  },
};

registerAuthProvider('konten', kontenAuthProvider);
