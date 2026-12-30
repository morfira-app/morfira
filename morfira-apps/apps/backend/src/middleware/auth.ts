import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import type { ContextTree } from '@morfira/types';
import { AppError } from './error-handler.js';
import {
  isTokenRevoked,
  isPinSessionRevoked,
  isUserSessionRevoked,
  sessionTtlSeconds,
} from '../services/auth/revoked-tokens.js';
import { currentPrivileges } from '../services/auth/privileges.js';
import { enrichRequestContext } from '../services/request-context.js';
import { runWithEndUser } from '../services/ai/end-user-context.js';
import { runWithCostBearer } from '../services/ai/cost-bearer.js';
import { config } from '../config.js';
import { runWithRowScope } from '../db/row-scope.js';
import {
  ANSICHT_HEADER,
  appDesPfads,
  leseAnsichtKopf,
  liestNur,
  nurLesenFehler,
  pruefeAnsicht,
  type Ansicht,
} from '../services/seitenrecht/ansicht.js';
import { instanceDefaultLocale, normalizeLocale } from '../services/locale.js';

const JWT_SECRET = config.jwtSecret;

/**
 * The one algorithm with which the server signs and checks its tokens (ADR 0171). Without a fixed list
 * `jwt.verify` accepted any algorithm named by the token's header and matching the key; with
 * a symmetric secret that is today only the HS family — but the boundary depended on the
 * library version, not on this code.
 */
const JWT_ALGORITHM = 'HS256' as const;

// G6 (data-driven locale list): the backend no longer knows a language whitelist — the
// set of languages lives solely in the frontend locale manifest. Here only the format is validated
// (ISO-639-1, two lowercase letters); unknown content falls back via `localizeDeep` to the
// instance default (ADR 0589), `sys.LOCALE` travels exclusively as a bound parameter in SQL.

/**
 * Pick the active content locale from the request's Accept-Language header. The frontend sends the
 * language the user interface shows, which already includes the person's stored choice (ADR 0589);
 * without a usable header the instance default applies.
 */
export function resolveLocale(req: Request): string {
  const header = req.headers['accept-language'];
  const raw = Array.isArray(header) ? header[0] : header;
  return normalizeLocale(raw?.split(',')[0]) ?? instanceDefaultLocale();
}

export interface JwtPayload {
  userId: number;
  username: string;
  displayName: string;
  domain: string;
  roles: string[];
  isAdmin: boolean;
  isSuperAdmin: boolean;
  appId?: number;
  /** JWT id (registered claim) — set by signToken, used for revocation. */
  jti?: string;
  /** Expiry (epoch seconds, registered claim) — set by jsonwebtoken. */
  exp?: number;
  /** Ausstellungszeit (Epoch-Sekunden, registered claim). */
  iat?: number;
  /**
   * Issue time in epoch milliseconds — target of the per-user revocation (ADR 0171, 0298). Set by
   * `signToken`; tokens from before ADR 0298 do not have it and are checked via `iat`.
   */
  iatMs?: number;
  /**
   * The initial password still has to be changed (local accounts, ADR 0280). As long as it is set,
   * `requireAuth` lets only `PASSWORD_CHANGE_PATHS` through — the obligation is in the server, not just in
   * the UI.
   */
  pwc?: true;
  /**
   * The password was right, the **second factor is still missing** (ADR 0616). `requireAuth` lets
   * only `TOTP_PENDING_PATHS` through; the token lives for minutes, not for the session.
   */
  mfa?: true;
  /**
   * A **device** session (ADR 0328): the tablet itself, logged in for 90 days. It may only do the
   * person picker (`DEVICE_PATHS`) — apps, data and administration are reached only by a person.
   */
  geraet?: true;
  /**
   * A **PIN** session: the person at this device. If the device is locked or deleted, it ends
   * with it (`requireAuth` checks the revocation of both), and it never carries admin rights.
   */
  dev?: { id: number; login: string };
  /**
   * Minted only by the backend for the "Blick" (look) service (`tools-blick.ts`, BA20). It opens
   * **nothing**: no path, no right — the rate limiter alone reads it, after checking the signature,
   * and counts the look's page loads in a budget per person instead of the service's one address.
   */
  blick?: true;
}

/**
 * What a session may do between password and second factor (ADR 0616): enter the code, log out.
 * Exact paths — setting up or removing a factor (`/api/auth/totp/…`) needs a full session.
 */
export const TOTP_PENDING_PATHS = ['/api/auth/totp', '/api/auth/logout'] as const;

/** What a session with a pending password change may do: change and log out. */
export const PASSWORD_CHANGE_PATHS = ['/api/auth/password', '/api/auth/logout'] as const;

/** What a device session may do: show persons, pick one, release a PIN, log out. */
export const DEVICE_PATHS = [
  '/api/auth/geraet/personen',
  '/api/auth/geraet/person',
  '/api/auth/geraet/entsperren',
  '/api/auth/logout',
] as const;

// Augment Express Request
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /**
       * `ansicht` (view-as) is never in the token: `requireAuth` sets it per request from the header
       * `X-Ansicht-Als`, after it has checked the right to do so (ADR 0334).
       */
      auth?: JwtPayload & { ansicht?: Ansicht };
    }
  }
}

/**
 * Signature and expiry of a session token — nothing more: no revocation, no privileges. `null` if
 * either does not hold. `requireAuth` builds on it; the rate limiter uses it to trust a claim
 * (`blick`) only from a token the server itself signed, never from a header (BA20).
 */
export function verifyTokenSignature(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, JWT_SECRET, { algorithms: [JWT_ALGORITHM] }) as JwtPayload;
  } catch {
    return null;
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  // Bearer-only by design: the session token never travels as a cookie, so a browser cannot
  // auto-attach it to cross-site requests. This closes the latent CSRF vector that a cookie
  // auth path opens under `credentials: true` (the only cookie we set is the short-lived,
  // path-scoped OIDC transaction cookie, never an auth token).
  const header = req.headers['authorization'];
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;

  if (!token) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  }

  const payload = verifyTokenSignature(token);
  if (!payload) throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired token');
  // Reject tokens revoked before their natural expiry (logout / lockout) — individually per `jti` or
  // all of the user's sessions at once (ADR 0171).
  if (payload.jti && isTokenRevoked(payload.jti)) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Token has been revoked');
  }
  const iatMs = typeof payload.iatMs === 'number' ? payload.iatMs : undefined;
  if (isUserSessionRevoked(payload.username, payload.iat, iatMs)) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Token has been revoked');
  }
  // A PIN session lives off the device: if it has been locked, deleted or logged out, it ends with it.
  if (payload.dev && isUserSessionRevoked(payload.dev.login, payload.iat, iatMs)) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Token has been revoked');
  }
  // Whoever is taken off the device loses the running PIN session immediately (ADR 0328).
  if (payload.dev && isPinSessionRevoked(payload.dev.login, payload.username, payload.iat, iatMs)) {
    throw new AppError(401, 'TOKEN_REVOKED', 'Token has been revoked');
  }
  // Privilege level of today instead of the one from login (ADR 0171): the token held the flags for up to
  // seven days, even when the admin group had long been removed from the configuration.
  // The second factor comes before everything else (ADR 0616): a token that has only passed the
  // password opens nothing — not even the forced password change, which follows after the code.
  if (payload.mfa) {
    const path = (req.originalUrl ?? req.url).split('?')[0] ?? '';
    if (!TOTP_PENDING_PATHS.some((p) => path === p)) {
      throw new AppError(403, 'TOTP_REQUIRED', 'Second factor required');
    }
  } else if (payload.pwc) {
    const path = (req.originalUrl ?? req.url).split('?')[0] ?? '';
    if (!PASSWORD_CHANGE_PATHS.some((p) => path === p)) {
      throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'Password change required');
    }
  }
  if (payload.geraet) {
    const path = (req.originalUrl ?? req.url).split('?')[0] ?? '';
    if (!DEVICE_PATHS.some((p) => path === p)) {
      throw new AppError(403, 'DEVICE_SESSION', 'A device session only selects a person');
    }
  }
  // The PIN never opens admin rights (ADR 0328) — not even if the person is otherwise an admin and a
  // group claimed it. The session carries only `user`, and here it is pinned down once more.
  const ohneAdmin = payload.dev || payload.geraet ? { isAdmin: false, isSuperAdmin: false } : {};
  // `ansicht` never comes from the token, even if one carried it.
  const ausToken: JwtPayload = { ...payload };
  delete (ausToken as { ansicht?: unknown }).ansicht;
  req.auth = { ...ausToken, ...currentPrivileges(payload), ...ohneAdmin };
  if (payload.dev) enrichRequestContext({ device: payload.dev.login });

  // "Ansehen als Rolle" (View as role; ADR 0334): only for paths of the app that the header names, never on a device.
  const kopf = leseAnsichtKopf(req.headers[ANSICHT_HEADER]);
  const pfad = (req.originalUrl ?? req.url).split('?')[0] ?? '';
  if (kopf && !payload.dev && appDesPfads(pfad, req.query) === kopf.appId) {
    if (!liestNur(req.method, pfad)) throw nurLesenFehler();
    const echt = req.auth;
    pruefeAnsicht(kopf.appId, kopf.rolle, echt, kopf.person).then((ansicht) => {
      // The request loses the admin flags: it now calculates only with the level of the app-defined role.
      req.auth = { ...echt, isAdmin: false, isSuperAdmin: false, ansicht };
      enrichRequestContext({ ansicht: ansicht.rolle });
      weiter(req, payload, next);
    }, next);
    return;
  }
  weiter(req, payload, next);
}

/** Set identity and cost bearer for the rest of the call tree, then continue. */
function weiter(req: Request, payload: JwtPayload, next: NextFunction): void {
  // Make the identity available to the rest of the call tree (ADR-018 on the Core side): everything
  // this request triggers — down to the Core call in the LLM provider — thereby speaks in the name of
  // this user. Set here because `requireAuth` is the one place where the identity
  // is established; passing it through per call path would be forgotten somewhere.
  //
  // The same place sets the **cost bearer** (ADR 0180): every model call of this request is attributed to the
  // logged-in user — even if it arises three layers deeper in a step.
  // The app adds the facade from `scope.appId`; an action or a workflow below it sets
  // its own bearer.
  // Global admins count too, but do not fall under a user rule (ADR 0181, E3) — according to the
  // privilege level of today (`currentPrivileges`), not the one from the token.
  const globalAdmin = req.auth?.isAdmin === true;
  runWithEndUser(
    { username: payload.username, groups: payload.roles ?? [], language: resolveLocale(req) },
    () =>
      runWithCostBearer(
        {
          bearer: payload.username,
          // Whoever acts logged in vouches for it themselves (ADR 0420) — below that, action,
          // workflow and assistant inherit the responsible party as long as they say nothing else.
          verantwortlich: payload.username,
          ausfuehrend: 'mensch',
          ...(globalAdmin ? { globalAdmin } : {}),
        },
        // Who is asking, for the row rules of the database (ADR 0625): the instance admin sees every
        // row, everyone else what their apps add (`requireRole`) — and without an app nothing.
        // In the preview (ADR 0334) the login is the viewed person's, or nobody's (ADR 0629).
        () =>
          runWithRowScope(
            {
              all: globalAdmin,
              login: req.auth?.ansicht ? req.auth.ansicht.person : payload.username,
              apps: new Map(),
            },
            next
          )
      )
  );
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth?.isAdmin) {
    throw new AppError(403, 'FORBIDDEN', 'Admin access required');
  }
  next();
}

/**
 * Super-admin barrier (ADR 0095). Needed for the one permission that is not a setting
 * but a level of trust: free CSS. It can create content (`::before { content }`) and
 * hide it (`display: none`) — so lie about data. Whoever may build an app is by no
 * means allowed to rewrite the instance's appearance.
 */
export function requireSuperAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth?.isSuperAdmin) {
    throw new AppError(403, 'FORBIDDEN', 'Super-admin access required');
  }
  next();
}

export function buildContextTree(
  req: Request,
  extras: { appId: number; appName: string; pageId?: number; pageName?: string; pageSlug?: string }
): ContextTree {
  const auth = req.auth;
  if (!auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');

  const now = new Date();
  // "Ansehen als Rolle" (View as role; ADR 0334): runtime variables and `role_is` see the app-defined role, not the
  // groups and roles of the manager.
  const ansicht = auth.ansicht?.appId === extras.appId ? auth.ansicht : undefined;

  return {
    sys: {
      LOCALE: resolveLocale(req),
      CURRENT_DATE: now.toISOString().slice(0, 10),
      CURRENT_TIME: now.toTimeString().slice(0, 8),
      CURRENT_DATETIME: now.toISOString(),
      CURRENT_YEAR: String(now.getFullYear()),
      CURRENT_MONTH: String(now.getMonth() + 1).padStart(2, '0'),
      CURRENT_DAY: String(now.getDate()).padStart(2, '0'),
      CURRENT_TIMESTAMP: now.getTime(),
      TODAY: now.toISOString().slice(0, 10),
      NOW: now.toISOString(),
      USER: auth.username,
    },
    user: {
      USERNAME: auth.username,
      DISPLAY_NAME: auth.displayName,
      USER_ID: auth.userId,
      DOMAIN: auth.domain,
      ROLES: ansicht ? [] : auth.roles,
      ...(ansicht ? { APP_ROLES: [ansicht.rolle], ANSICHT_ALS: ansicht.rolle } : {}),
      ...(ansicht?.person ? { ANSICHT_PERSON: ansicht.person } : {}),
      IS_ADMIN: auth.isAdmin,
      IS_SUPERADMIN: auth.isSuperAdmin,
    },
    app: {
      APP_ID: extras.appId,
      APP_NAME: extras.appName,
    },
    page: {
      PAGE_ID: extras.pageId ?? 0,
      PAGE_NAME: extras.pageName ?? '',
      PAGE_SLUG: extras.pageSlug ?? '',
      elements: {},
    },
    params: req.query as Record<string, string>,
    flow: {},
  };
}

// Mints the internal session JWT (used by the authRouter for every provider). Each token gets
// a unique `jti` so it can be revoked before expiry via the denylist (see revoked-tokens.ts).
// The lifetime is operator configuration (`SESSION_TTL_HOURS`, default 24 hours, ADR 0171/0179).
/**
 * Issues the session JWT. `iatMs` is the issue time for the per-user revocation (ADR 0298):
 * given, otherwise from a given `iat`, otherwise now; `iat` follows it.
 */

export function signToken(payload: JwtPayload, ttlSeconds: number = sessionTtlSeconds()): string {
  const iatMs = payload.iatMs ?? (payload.iat !== undefined ? payload.iat * 1000 : Date.now());
  const claims = { ...payload, iatMs, iat: payload.iat ?? Math.floor(iatMs / 1000) };
  return jwt.sign(claims, JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    expiresIn: ttlSeconds,
    jwtid: randomUUID(),
  });
}
