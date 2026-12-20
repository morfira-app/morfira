import { Router, type Request } from 'express';
import { config } from '../config.js';
import { requireAuth, signToken, type JwtPayload } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { getActiveAuthProviders, type AuthIdentity } from '../services/auth/index.js';
import { revokeToken } from '../services/auth/revoked-tokens.js';
import { aendereEigenesPasswort } from '../services/auth/konten.js';
import {
  totpAktiv,
  totpBeginnen,
  totpBestaetigen,
  totpEntfernen,
  totpPruefen,
} from '../services/auth/konto-totp.js';
import { GERAET_SITZUNG_TAGE } from '../services/auth/geraete.js';
import {
  changeOwnPasswortSchema,
  createPersoenlicherZugangSchema,
  type ChangeOwnPasswortInput,
  type CreatePersoenlicherZugangInput,
} from '@morfira/zod-schemas';
import { audit } from '../services/audit-service.js';
import { bauenErlaubt, persoenlicheZugaengeErlaubt } from '../services/instance-settings.js';
import { bauFreigabePruefen } from '../services/mcp-bau.js';
import {
  createPersoenlicherZugang,
  listPersoenlicheZugaenge,
  revokePersoenlicherZugang,
} from '../services/mcp-clients.js';
import { validateBody } from '../middleware/validate.js';
import '../services/auth/providers/local.js'; // registers the local (dev) provider
import '../services/auth/providers/konten.js'; // registers local accounts (ADR 0280)
import '../services/auth/providers/oidc.js'; // registers the oidc provider
import '../services/auth/providers/ldap.js'; // registers the ldap/AD provider

export const authRouter = Router();
import { instanceDefaultLocale } from '../services/locale.js';

const OIDC_TXN_COOKIE = 'oidc_txn';

/**
 * Authentication runs through the auth provider registry (G3, `AUTH_PROVIDER` env): the
 * provider supplies the identity, this router mints the **internal session JWT** from it
 * (`signToken`) — `requireAuth`, `buildContextTree`, `sys.USER`, RBAC and audit stay
 * provider-independent.
 */
export function identityToPayload(identity: AuthIdentity, providerType: string): JwtPayload {
  return {
    // The username remains the key of the roles; only someone who brings a stable identifier from
    // their source has one (local accounts, ADR 0280) — everyone else keeps carrying 1.
    userId: identity.userId ?? 1,
    username: identity.username,
    displayName: identity.displayName ?? identity.username,
    domain: providerType,
    roles: identity.groups ?? [],
    isAdmin: identity.isAdmin,
    isSuperAdmin: identity.isSuperAdmin ?? false,
    ...(identity.mustChangePassword ? { pwc: true as const } : {}),
    ...(identity.geraet ? { geraet: true as const } : {}),
  };
}

/**
 * How long the token between password and second factor lives (ADR 0616): long enough to pick up a
 * phone, far too short to be worth stealing.
 */
const TOTP_PENDING_SECONDS = 5 * 60;

/** A device stays signed in for 90 days (ADR 0328); everything else for `SESSION_TTL_HOURS`. */
function ttlFuer(identity: AuthIdentity): number | undefined {
  return identity.geraet ? GERAET_SITZUNG_TAGE * 24 * 3600 : undefined;
}

/** Display name of a provider for the login UI; can be overridden via the `AUTH_LABEL_<TYPE>` env. */
const DEFAULT_PROVIDER_LABELS: Record<string, string> = {
  local: 'Dev login',
  konten: 'Konto',
  oidc: 'SSO',
  ldap: 'LDAP / Active Directory',
};
function providerLabel(type: string): string {
  return process.env[`AUTH_LABEL_${type.toUpperCase()}`] ?? DEFAULT_PROVIDER_LABELS[type] ?? type;
}

/** First active, configured redirect provider — default for `/oidc/login` without `?provider`. */
function defaultRedirectProviderType(): string | undefined {
  return getActiveAuthProviders().find(
    ({ provider }) => provider.isConfigured() && typeof provider.beginLogin === 'function'
  )?.type;
}

function frontendUrl(): string {
  return config.frontendUrl ?? config.corsOrigin;
}

function firstParam(value: unknown): string | undefined {
  if (Array.isArray(value)) value = value[0];
  return typeof value === 'string' ? value : undefined;
}

// GET /api/auth/providers — the active login methods for the login UI (one entry per active,
// registered provider; capabilities are false when the provider is unconfigured).
authRouter.get('/providers', (_req, res) => {
  const providers = getActiveAuthProviders().map(({ type, provider }) => {
    const configured = provider.isConfigured();
    return {
      type,
      label: providerLabel(type),
      passwordLogin: configured && typeof provider.authenticate === 'function',
      redirectLogin: configured && typeof provider.beginLogin === 'function',
    };
  });
  // The instance default language (ADR 0589): the sign-in page shows it before anyone is known,
  // if the browser speaks no supported language.
  res.json({ data: { providers, defaultLocale: instanceDefaultLocale() } });
});

// POST /api/auth/login — credential login. With multiple credential providers active, the body may
// name one (`provider`); otherwise the single active credential provider is used.
authRouter.post('/login', async (req, res) => {
  const {
    username,
    password,
    provider: providerType,
  } = req.body as { username?: string; password?: string; provider?: string };
  if (!username || !password) {
    throw new AppError(400, 'BAD_REQUEST', 'username and password required');
  }

  const candidates = getActiveAuthProviders().filter(
    ({ provider }) => provider.isConfigured() && typeof provider.authenticate === 'function'
  );
  if (candidates.length === 0) {
    throw new AppError(503, 'AUTH_NOT_CONFIGURED', 'No credential login provider configured');
  }

  let chosen: (typeof candidates)[number];
  if (providerType) {
    const match = candidates.find((c) => c.type === providerType);
    if (!match) {
      throw new AppError(400, 'BAD_REQUEST', `Unknown or unavailable provider '${providerType}'`);
    }
    chosen = match;
  } else if (candidates.length === 1) {
    chosen = candidates[0]!;
  } else {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Multiple credential providers active — specify "provider"'
    );
  }

  // Issued "as of now" (ADR 0298): if an admin locks the account while the password check
  // is running, the revocation lies after this point in time and hits the token.
  const gelesenUm = Date.now();
  const identity = await chosen.provider.authenticate!({ username, password });
  // Second factor (ADR 0616): the password alone opens nothing. The token carries the identity for
  // the next step and the mark that it may do only that step.
  if (identity.totpRequired) {
    res.json({
      token: signToken(
        { ...identityToPayload(identity, chosen.type), mfa: true as const, iatMs: gelesenUm },
        TOTP_PENDING_SECONDS
      ),
      totpRequired: true,
    });
    return;
  }
  res.json({
    token: signToken(
      { ...identityToPayload(identity, chosen.type), iatMs: gelesenUm },
      ttlFuer(identity)
    ),
    // The UI then shows the change; it is enforced in `requireAuth` (ADR 0280).
    ...(identity.mustChangePassword ? { mustChangePassword: true } : {}),
    // … or the person picker instead of the shell (ADR 0328).
    ...(identity.geraet ? { device: true } : {}),
  });
});

// POST /api/auth/password — change your own password (local accounts, ADR 0280). Also the way out of
// the forced change after the first sign-in. All sessions of the account end; the response
// carries a new token, issued **after** the revocation — `iatMs` is at least one
// millisecond later (`isUserSessionRevoked`: `iatMs <=`, ADR 0298).
authRouter.post(
  '/password',
  requireAuth,
  validateBody(changeOwnPasswortSchema),
  async (req, res) => {
    if (req.auth!.domain !== 'konten') {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Only local accounts change their password here'
      ).withMessageKey('serverErrors.auth.passwordLocalOnly');
    }
    // Not on the shared device: the change ends all sessions and would hand out a token without a device.
    if (req.auth!.dev) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'The password is not changed on the shared device'
      ).withMessageKey('serverErrors.auth.passwordNotOnSharedDevice');
    }
    const { currentPassword, newPassword } = req.body as ChangeOwnPasswortInput;
    const { identitaet, revokedBeforeMs } = await aendereEigenesPasswort(
      req.auth!.username,
      currentPassword,
      newPassword
    );
    const iatMs = Math.max(Date.now(), revokedBeforeMs + 1);
    const payload = { ...identityToPayload(identitaet, 'konten'), iatMs };
    res.json({ token: signToken(payload) });
  }
);

// ── A person's agent (ADR 0423) ─────────────────────────────────────────────────────────────────
// A person creates an access for their own agent (E17) if the operator allows it.
// The access carries their permissions on every call, never more (E15/E16), and expires after at most
// 90 days (E18). Not on the shared device — an access that is valid for 90 days does not belong on a
// tablet where the person only stands briefly with a PIN (ADR 0328).

/** May this session manage personal accesses? */
function persoenlicheSitzung(req: Request): string {
  if (req.auth!.dev || req.auth!.geraet) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Agent access is not managed on the shared device'
    ).withMessageKey('serverErrors.auth.agentAccessNotOnSharedDevice');
  }
  return req.auth!.username;
}

// GET /api/auth/agent-access — whether the operator allows it, and your own accesses.
authRouter.get('/agent-access', requireAuth, async (req, res) => {
  const person = persoenlicheSitzung(req);
  const erlaubt = await persoenlicheZugaengeErlaubt();
  // Building from outside (ADR 0427): offered only to an instance admin, and only with the `mcp.bauen` switch.
  const bauen = req.auth!.isAdmin === true && (await bauenErlaubt());
  res.json({ data: { erlaubt, bauen, zugaenge: await listPersoenlicheZugaenge(person) } });
});

// POST /api/auth/agent-access — create an access; the token appears only in this response.
authRouter.post(
  '/agent-access',
  requireAuth,
  validateBody(createPersoenlicherZugangSchema),
  async (req, res) => {
    const person = persoenlicheSitzung(req);
    if (!(await persoenlicheZugaengeErlaubt())) {
      throw new AppError(403, 'FORBIDDEN', 'Personal agent access is turned off').withMessageKey(
        'serverErrors.auth.personalAccessOff'
      );
    }
    const eingabe = req.body as CreatePersoenlicherZugangInput;
    // Only an instance admin sets the build grant, established in this session (ADR 0427, P5).
    if (eingabe.bauen) await bauFreigabePruefen(req.auth!);
    const { client, token } = await createPersoenlicherZugang(person, eingabe);
    await audit({
      username: person,
      action: 'create',
      objectType: 'mcp_client',
      objectId: client.id,
      after: {
        name: client.name,
        besitzer: person,
        appIds: client.appIds,
        expiresAt: client.expiresAt,
        bauenBis: client.bauenBis,
      },
    });
    res.status(201).json({ data: { ...client, token } });
  }
);

// DELETE /api/auth/agent-access/:id — revoke one of your own accesses.
authRouter.delete('/agent-access/:id', requireAuth, async (req, res) => {
  const person = persoenlicheSitzung(req);
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
  if (!(await revokePersoenlicherZugang(person, id))) {
    throw new AppError(404, 'NOT_FOUND', 'Access not found or already revoked').withMessageKey(
      'serverErrors.auth.accessNotFound'
    );
  }
  await audit({ username: person, action: 'delete', objectType: 'mcp_client', objectId: id });
  res.json({ data: { revoked: true } });
});

// ── Second factor of a local account (ADR 0616) ──────────────────────────────────────────────

const totpCode = (req: Request): string => {
  const code = (req.body as { code?: unknown } | undefined)?.code;
  if (typeof code !== 'string' || !/^\s*\d{6}\s*$/.test(code)) {
    throw new AppError(400, 'BAD_REQUEST', 'code must be six digits');
  }
  return code.trim();
};

/** Only a person's own, full session of a local account manages its second factor. */
function kontoSitzung(req: Request): string {
  if (req.auth!.domain !== 'konten' || req.auth!.dev || req.auth!.geraet) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Only local accounts have a second factor here'
    ).withMessageKey('serverErrors.authKonten.totpLocalOnly');
  }
  return req.auth!.username;
}

// POST /api/auth/totp { code } — the second step of the sign-in. Only with the token the login
// handed out for exactly this; the answer has the shape of a login.
authRouter.post('/totp', requireAuth, async (req, res) => {
  if (!req.auth!.mfa) {
    throw new AppError(400, 'BAD_REQUEST', 'No second factor is pending for this session');
  }
  const gelesenUm = Date.now();
  await totpPruefen(req.auth!.username, totpCode(req));
  // The token for the step is used up — a copy of it must not be worth a second attempt.
  const { jti, exp, username } = req.auth!;
  if (jti && exp) await revokeToken(jti, exp, username);
  const { userId, displayName, domain, roles, isAdmin, isSuperAdmin, pwc } = req.auth!;
  res.json({
    token: signToken({
      userId,
      username,
      displayName,
      domain,
      roles,
      isAdmin,
      isSuperAdmin,
      ...(pwc ? { pwc: true as const } : {}),
      iatMs: gelesenUm,
    }),
    ...(pwc ? { mustChangePassword: true } : {}),
  });
});

// GET /api/auth/totp/status — is a second factor in force for my account?
authRouter.get('/totp/status', requireAuth, async (req, res) => {
  res.json({ data: { active: await totpAktiv(kontoSitzung(req)) } });
});

// POST /api/auth/totp/setup — start setting up: the secret, shown once.
authRouter.post('/totp/setup', requireAuth, async (req, res) => {
  res.json({ data: await totpBeginnen(kontoSitzung(req)) });
});

// POST /api/auth/totp/confirm { code } — the first valid code switches the factor on.
authRouter.post('/totp/confirm', requireAuth, async (req, res) => {
  const login = kontoSitzung(req);
  await totpBestaetigen(login, totpCode(req));
  await audit({ username: login, action: 'create', objectType: 'account_totp' });
  res.json({ data: { active: true } });
});

// DELETE /api/auth/totp { code } — remove my factor; only with a current code.
authRouter.delete('/totp', requireAuth, async (req, res) => {
  const login = kontoSitzung(req);
  await totpEntfernen(login, totpCode(req));
  await audit({ username: login, action: 'delete', objectType: 'account_totp' });
  res.json({ data: { active: false } });
});

// POST /api/auth/logout — revoke the current session token until its natural expiry.
authRouter.post('/logout', requireAuth, async (req, res) => {
  const { jti, exp, username } = req.auth!;
  if (jti && exp) await revokeToken(jti, exp, username);
  res.clearCookie('token');
  res.json({ data: { revoked: Boolean(jti) } });
});

// GET /api/auth/oidc/login[?provider=] — start the redirect flow for a redirect-capable provider
// (default: the first active one): state/nonce/PKCE + the chosen provider into a signed, short-lived
// cookie, then send the browser to the IdP.
authRouter.get('/oidc/login', async (req, res) => {
  const providerType = firstParam(req.query['provider']) ?? defaultRedirectProviderType();
  const entry = getActiveAuthProviders().find(
    ({ type, provider }) =>
      type === providerType && provider.isConfigured() && typeof provider.beginLogin === 'function'
  );
  if (!entry) {
    throw new AppError(501, 'NOT_IMPLEMENTED', 'Redirect login is not supported by this provider');
  }
  const redirectUri = oidcRedirectUri(req.protocol, req.get('host'));
  const { url, txn } = await entry.provider.beginLogin!(redirectUri);
  res.cookie(OIDC_TXN_COOKIE, JSON.stringify({ provider: entry.type, txn }), {
    signed: true,
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
    path: '/api/auth',
  });
  res.redirect(url);
});

// GET /api/auth/oidc/callback — complete the flow and hand the internal JWT to the frontend.
// Browser flow → errors redirect back to /login with an error code instead of a JSON body.
authRouter.get('/oidc/callback', async (req, res) => {
  const rawTxn = (req.signedCookies as Record<string, string | undefined>)[OIDC_TXN_COOKIE];
  res.clearCookie(OIDC_TXN_COOKIE, { path: '/api/auth' });

  try {
    if (!rawTxn) {
      throw new AppError(401, 'OIDC_LOGIN_FAILED', 'Missing or expired login transaction');
    }
    const parsed = JSON.parse(rawTxn) as { provider: string; txn: Record<string, string> };
    const entry = getActiveAuthProviders().find(
      ({ type, provider }) =>
        type === parsed.provider && typeof provider.completeLogin === 'function'
    );
    if (!entry) {
      throw new AppError(
        501,
        'NOT_IMPLEMENTED',
        'Redirect login is not supported by this provider'
      );
    }
    const params: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.query)) params[key] = firstParam(value);

    const redirectUri = oidcRedirectUri(req.protocol, req.get('host'));
    const gelesenUm = Date.now(); // as with the password login (ADR 0298)
    const identity = await entry.provider.completeLogin!(params, parsed.txn, redirectUri);
    const token = signToken({ ...identityToPayload(identity, entry.type), iatMs: gelesenUm });
    // Token in the URL fragment: never reaches server logs/referrers; the LoginPage reads it once.
    res.redirect(`${frontendUrl()}/login#token=${encodeURIComponent(token)}`);
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'OIDC_LOGIN_FAILED';
    console.error('OIDC callback failed:', err);
    res.redirect(`${frontendUrl()}/login#error=${encodeURIComponent(code)}`);
  }
});

function oidcRedirectUri(protocol: string, host: string | undefined): string {
  return (
    process.env['OIDC_REDIRECT_URI'] ??
    `${protocol}://${host ?? 'localhost'}/api/auth/oidc/callback`
  );
}
