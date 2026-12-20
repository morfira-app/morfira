import { AppError } from '../../../middleware/error-handler.js';
import { readEnvSecret } from '../../secrets/index.js';
import { registerAuthProvider } from '../registry.js';
import type { AuthIdentity, AuthProvider } from '../types.js';

/**
 * LDAP/Active Directory provider (G3). Most common on-prem identity source: a service account binds,
 * looks up the user, then a **re-bind as the found user DN** verifies the password
 * (bind+search+bind). Groups→admin mapping is configuration (`LDAP_ADMIN_GROUPS`), not code; the
 * `ldapts` client is loaded **lazily** (instances without LDAP never pull in the library). The provider
 * delivers only the `AuthIdentity` — session JWT/RBAC/audit stay provider-independent.
 */
interface LdapConfig {
  url: string;
  bindDn: string;
  bindPassword: string;
  searchBase: string;
  userFilter: string;
  displayNameAttr: string;
  groupsAttr: string;
  adminGroups: string[];
  rejectUnauthorized: boolean;
}

function readConfig(): LdapConfig | null {
  const url = process.env['LDAP_URL'];
  const bindDn = process.env['LDAP_BIND_DN'];
  const bindPassword = readEnvSecret('LDAP_BIND_PASSWORD');
  const searchBase = process.env['LDAP_SEARCH_BASE'];
  if (!url || !bindDn || !bindPassword || !searchBase) return null;
  return {
    url,
    bindDn,
    bindPassword,
    searchBase,
    userFilter: process.env['LDAP_USER_FILTER'] ?? '(uid={{username}})',
    displayNameAttr: process.env['LDAP_DISPLAY_NAME_ATTR'] ?? 'displayName',
    groupsAttr: process.env['LDAP_GROUPS_ATTR'] ?? 'memberOf',
    adminGroups: (process.env['LDAP_ADMIN_GROUPS'] ?? '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean),
    rejectUnauthorized: process.env['LDAP_TLS_REJECT_UNAUTHORIZED'] !== 'false',
  };
}

/** RFC 4515 filter escaping — prevents LDAP injection via the login name. */
export function escapeLdapFilter(value: string): string {
  return value.replace(/[\\*()\0]/g, (c) => {
    const code = c.charCodeAt(0).toString(16).padStart(2, '0');
    return `\\${code}`;
  });
}

/** Inserts the (escaped) login name into the filter template `{{username}}`. */
export function buildUserFilter(template: string, username: string): string {
  return template.replace(/\{\{username\}\}/g, escapeLdapFilter(username));
}

/** Extract the CN from a DN (`CN=Admins,OU=…` → `Admins`), otherwise null. */
export function extractCn(dn: string): string | null {
  const match = /^cn=([^,]+)/i.exec(dn.trim());
  return match?.[1] ?? null;
}

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (value === undefined || value === null) return [];
  return [String(value)];
}

function firstString(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.length > 0 ? String(value[0]) : undefined;
  if (value === undefined || value === null) return undefined;
  return String(value);
}

export interface IdentityFromEntryOptions {
  displayNameAttr: string;
  groupsAttr: string;
  adminGroups: string[];
}

/**
 * Pure: an LDAP entry (attribute map) + the login name → `AuthIdentity`. Admin if a
 * group of the user is in `adminGroups` — matched against the **full DN** or its **CN**
 * (AD delivers `memberOf` as DNs, the configuration may name CNs or DNs).
 */
export function identityFromEntry(
  username: string,
  entry: Record<string, unknown>,
  opts: IdentityFromEntryOptions
): AuthIdentity {
  const groups = toStringArray(entry[opts.groupsAttr]);
  const isAdmin = isAdminByGroups(groups, opts.adminGroups);
  const displayName = firstString(entry[opts.displayNameAttr]) ?? username;
  return { username, displayName, isAdmin, groups };
}

/**
 * Admin if one of the groups (full DNs) — or its CN — is in `adminGroups`. Shared by
 * sign-in and `currentPrivileges` (ADR 0171): the same rule, only with today's
 * configuration.
 */
export function isAdminByGroups(groups: string[], adminGroups: string[]): boolean {
  const adminSet = new Set(adminGroups.map((g) => g.toLowerCase()));
  return groups.some((dn) => {
    if (adminSet.has(dn.toLowerCase())) return true;
    const cn = extractCn(dn);
    return cn !== null && adminSet.has(cn.toLowerCase());
  });
}

export const ldapAuthProvider: AuthProvider = {
  isConfigured(): boolean {
    return readConfig() !== null;
  },

  async authenticate(credentials: { username: string; password: string }): Promise<AuthIdentity> {
    const cfg = readConfig();
    if (!cfg) {
      throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'LDAP is not configured');
    }
    if (!credentials.password) {
      // An empty password leads to an “unauthenticated bind” on many servers (success without
      // password check) — reject hard as invalid.
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    }

    const { Client } = await import('ldapts');
    const tlsOptions = { rejectUnauthorized: cfg.rejectUnauthorized };
    const search = new Client({ url: cfg.url, tlsOptions });
    let userDn: string;
    let entry: Record<string, unknown>;
    try {
      await search.bind(cfg.bindDn, cfg.bindPassword);
      const { searchEntries } = await search.search(cfg.searchBase, {
        scope: 'sub',
        filter: buildUserFilter(cfg.userFilter, credentials.username),
        attributes: [cfg.displayNameAttr, cfg.groupsAttr],
      });
      const found = searchEntries[0];
      if (!found || searchEntries.length !== 1) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
      }
      userDn = String(found.dn);
      entry = found as Record<string, unknown>;
    } finally {
      await search.unbind().catch(() => undefined);
    }

    // Verify the password: re-bind as the found user DN.
    const verify = new Client({ url: cfg.url, tlsOptions });
    try {
      await verify.bind(userDn, credentials.password);
    } catch {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid credentials');
    } finally {
      await verify.unbind().catch(() => undefined);
    }

    return identityFromEntry(credentials.username, entry, {
      displayNameAttr: cfg.displayNameAttr,
      groupsAttr: cfg.groupsAttr,
      adminGroups: cfg.adminGroups,
    });
  },

  // The groups from the sign-in against today's `LDAP_ADMIN_GROUPS` (ADR 0171). Without
  // configuration no admin permissions — just as without it no sign-in either.
  currentPrivileges({ groups }) {
    const cfg = readConfig();
    return { isAdmin: cfg !== null && isAdminByGroups(groups, cfg.adminGroups), isSuperAdmin: false };
  },
};

registerAuthProvider('ldap', ldapAuthProvider);
