import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '../../../middleware/error-handler.js';
import { readEnvSecret } from '../../secrets/index.js';
import { registerAuthProvider } from '../registry.js';
import type { AuthBeginResult, AuthIdentity, AuthProvider } from '../types.js';

/**
 * OIDC provider (authorization code flow + PKCE) as the first productive identity source (G3).
 * Deliberately lean via `fetch` against the discovery and token endpoints; the
 * ID-token claims come directly over the TLS channel from the token endpoint (no implicit flow),
 * so claim validation iss/aud/exp/nonce (OIDC Core 3.1.3.7) suffices — in addition,
 * PKCE + `state` protect the code exchange. Groups→admin mapping is configuration
 * (`OIDC_ADMIN_GROUPS`), not code.
 */

interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  usernameClaim: string;
  groupsClaim: string;
  adminGroups: string[];
}

function readConfig(): OidcConfig | null {
  const issuer = process.env['OIDC_ISSUER'];
  const clientId = process.env['OIDC_CLIENT_ID'];
  const clientSecret = readEnvSecret('OIDC_CLIENT_SECRET');
  if (!issuer || !clientId || !clientSecret) return null;
  return {
    issuer: issuer.replace(/\/$/, ''),
    clientId,
    clientSecret,
    scopes: process.env['OIDC_SCOPES'] ?? 'openid profile email',
    usernameClaim: process.env['OIDC_USERNAME_CLAIM'] ?? 'preferred_username',
    groupsClaim: process.env['OIDC_GROUPS_CLAIM'] ?? 'groups',
    adminGroups: (process.env['OIDC_ADMIN_GROUPS'] ?? '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean),
  };
}

interface DiscoveryDocument {
  authorization_endpoint: string;
  token_endpoint: string;
}

const discoveryCache = new Map<string, DiscoveryDocument>();

async function discover(issuer: string): Promise<DiscoveryDocument> {
  const cached = discoveryCache.get(issuer);
  if (cached) return cached;
  const res = await fetch(`${issuer}/.well-known/openid-configuration`);
  if (!res.ok) {
    throw new AppError(503, 'OIDC_DISCOVERY_FAILED', `OIDC discovery failed (HTTP ${res.status})`);
  }
  const doc = (await res.json()) as Partial<DiscoveryDocument>;
  if (!doc.authorization_endpoint || !doc.token_endpoint) {
    throw new AppError(503, 'OIDC_DISCOVERY_FAILED', 'OIDC discovery document is incomplete');
  }
  const valid: DiscoveryDocument = {
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
  };
  discoveryCache.set(issuer, valid);
  return valid;
}

/** For tests: clear the discovery cache. */
export function clearOidcDiscoveryCache(): void {
  discoveryCache.clear();
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decode the payload segment of a JWT without verifying the signature (see module docs). */
export function decodeJwtPayload(token: string): Record<string, unknown> {
  const segment = token.split('.')[1];
  if (!segment) throw new AppError(401, 'OIDC_INVALID_TOKEN', 'Malformed ID token');
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    throw new AppError(401, 'OIDC_INVALID_TOKEN', 'Malformed ID token payload');
  }
}

/** Validate the direct-channel ID-token claims: iss, aud, exp, nonce. Throws AppError(401) on mismatch. */
export function validateIdTokenClaims(
  claims: Record<string, unknown>,
  expected: { issuer: string; clientId: string; nonce: string; nowSeconds?: number }
): void {
  const now = expected.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (claims['iss'] !== expected.issuer) {
    throw new AppError(401, 'OIDC_INVALID_TOKEN', 'ID token issuer mismatch');
  }
  const aud = claims['aud'];
  const audOk = Array.isArray(aud) ? aud.includes(expected.clientId) : aud === expected.clientId;
  if (!audOk) {
    throw new AppError(401, 'OIDC_INVALID_TOKEN', 'ID token audience mismatch');
  }
  if (typeof claims['exp'] !== 'number' || claims['exp'] <= now) {
    throw new AppError(401, 'OIDC_INVALID_TOKEN', 'ID token expired');
  }
  if (claims['nonce'] !== expected.nonce) {
    throw new AppError(401, 'OIDC_INVALID_TOKEN', 'ID token nonce mismatch');
  }
}

/** Map validated claims onto the platform identity (groups → roles, admin via configured groups). */
export function identityFromClaims(
  claims: Record<string, unknown>,
  cfg: Pick<OidcConfig, 'usernameClaim' | 'groupsClaim' | 'adminGroups'>
): AuthIdentity {
  const usernameRaw = claims[cfg.usernameClaim] ?? claims['sub'];
  const username = typeof usernameRaw === 'string' ? usernameRaw : '';
  if (!username) {
    throw new AppError(401, 'OIDC_INVALID_TOKEN', `ID token is missing the username claim`);
  }
  const groupsRaw = claims[cfg.groupsClaim];
  const groups = Array.isArray(groupsRaw)
    ? groupsRaw.filter((g): g is string => typeof g === 'string')
    : [];
  const displayName = typeof claims['name'] === 'string' ? (claims['name'] as string) : username;
  return {
    username,
    displayName,
    isAdmin: cfg.adminGroups.some((g) => groups.includes(g)),
    groups,
  };
}

function requireConfig(): OidcConfig {
  const cfg = readConfig();
  if (!cfg) {
    throw new AppError(
      503,
      'OIDC_NOT_CONFIGURED',
      'OIDC is not configured (set OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET)'
    );
  }
  return cfg;
}

export const oidcAuthProvider: AuthProvider = {
  isConfigured(): boolean {
    return readConfig() !== null;
  },

  // The groups from the sign-in against today's `OIDC_ADMIN_GROUPS` (ADR 0171) — the same rule
  // as `identityFromClaims`. Without configuration no admin permissions.
  currentPrivileges({ groups }) {
    const cfg = readConfig();
    return {
      isAdmin: cfg !== null && cfg.adminGroups.some((g) => groups.includes(g)),
      isSuperAdmin: false,
    };
  },

  async beginLogin(redirectUri: string): Promise<AuthBeginResult> {
    const cfg = requireConfig();
    const { authorization_endpoint } = await discover(cfg.issuer);

    const state = base64Url(randomBytes(24));
    const nonce = base64Url(randomBytes(24));
    const verifier = base64Url(randomBytes(48));
    const challenge = base64Url(createHash('sha256').update(verifier).digest());

    const url = new URL(authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', cfg.scopes);
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');

    return { url: url.toString(), txn: { state, nonce, verifier } };
  },

  async completeLogin(
    params: Record<string, string | undefined>,
    txn: Record<string, string>,
    redirectUri: string
  ): Promise<AuthIdentity> {
    const cfg = requireConfig();
    if (params['error']) {
      throw new AppError(401, 'OIDC_LOGIN_FAILED', `IdP returned error: ${params['error']}`);
    }
    if (!params['state'] || !txn['state'] || params['state'] !== txn['state']) {
      throw new AppError(401, 'OIDC_LOGIN_FAILED', 'OIDC state mismatch');
    }
    const code = params['code'];
    if (!code) {
      throw new AppError(400, 'BAD_REQUEST', 'Missing authorization code');
    }

    const { token_endpoint } = await discover(cfg.issuer);
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code_verifier: txn['verifier'] ?? '',
    });
    const res = await fetch(token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new AppError(401, 'OIDC_LOGIN_FAILED', `Token exchange failed (HTTP ${res.status})`);
    }
    const tokens = (await res.json()) as { id_token?: string };
    if (!tokens.id_token) {
      throw new AppError(401, 'OIDC_LOGIN_FAILED', 'Token response is missing an ID token');
    }

    const claims = decodeJwtPayload(tokens.id_token);
    validateIdTokenClaims(claims, {
      issuer: cfg.issuer,
      clientId: cfg.clientId,
      nonce: txn['nonce'] ?? '',
    });
    return identityFromClaims(claims, cfg);
  },
};

registerAuthProvider('oidc', oidcAuthProvider);
