import type { RequestHandler } from 'express';
import { createHash } from 'node:crypto';
import rateLimit, { ipKeyGenerator, type RateLimitRequestHandler } from 'express-rate-limit';

/**
 * Central factory for the API's rate-limit groups (V5). Instead of one global limiter
 * each router family gets its own window/budget — e.g. a tight `auth` limit against
 * login brute-force vs. the higher-throughput public `resolve` endpoint. The fixed
 * middleware chain (see `app.ts`) wires these per router group.
 */
export function createRateLimiter(opts: {
  windowMs?: number;
  max: number;
  message?: string;
}): RateLimitRequestHandler {
  return rateLimit({
    windowMs: opts.windowMs ?? 60_000,
    max: opts.max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { code: 'RATE_LIMITED', message: opts.message ?? 'Too many requests' },
  });
}

/** Public resolve/runtime endpoints — higher budget (incl. the unauthenticated resolve). */
export const resolveLimiter = (): RateLimitRequestHandler => createRateLimiter({ max: 120 });

/**
 * `/api/apps` with **two** buckets (ADR 0388): reloading page data (`…/resolve`) and everything
 * else (app list, navigation, page load, actions). Before, they shared 120 per minute — a page
 * that got into a reload loop used up the budget in one second, and after that **no** app loaded
 * any more, not even the shell (“Laden…”, demo finding A5). The same limit per bucket;
 * the total per address thus rises at most to double.
 */
export function appsLimiter(): RequestHandler {
  const nachladen = resolveLimiter();
  const uebriges = resolveLimiter();
  return (req, res, next) =>
    (/\/resolve\/?$/.test(req.path) ? nachladen : uebriges)(req, res, next);
}

/** Login endpoint — tight budget against brute-force credential stuffing. */
export const authLimiter = (): RateLimitRequestHandler =>
  createRateLimiter({ max: 10, message: 'Too many login attempts' });

/**
 * Person selection of a shared device (ADR 0328) — a group of its own instead of the sign-in throttle: every
 * change of person costs two requests (load selection, PIN), and with ten per minute a
 * mistyped PIN locked the tablet for everyone after a few changes (found in the run against the real
 * database). Guessing is prevented by the lock per device and person, not by this number.
 */
export const geraetLimiter = (): RateLimitRequestHandler =>
  createRateLimiter({ max: 60, message: 'Too many device requests' });

/** Token-gated, unauthenticated inbound webhooks — stricter than resolve. */
export const hookLimiter = (): RateLimitRequestHandler => createRateLimiter({ max: 60 });

/** Expensive AI-agent calls — lowest budget. */
export const aiLimiter = (): RateLimitRequestHandler =>
  createRateLimiter({ max: 20, message: 'Too many AI requests' });

/**
 * Read aloud (ADR 0575): an answer arrives in parts — first one sentence, then up to 400 characters each —, and
 * every part is a request. With the limit of the AI routes (20) a long answer would break off
 * midway. 90 per minute are enough for three long answers in a row.
 */
export const vorlesenLimiter = (): RateLimitRequestHandler =>
  createRateLimiter({ max: 90, message: 'Too many read-aloud requests' });

/**
 * MCP access for foreign agents — two limits instead of one (ADR 0421).
 *
 * Until 2026-11 `/mcp` counted like every group per address: 30 messages per minute. Spike V2 ran
 * into `RATE_LIMITED` after only three short agent sessions — a
 * client sends handshake, acknowledgement and tool list per session before the first query comes,
 * and **every** JSON-RPC message is an HTTP request. Behind a company's NAT, moreover,
 * all agents share one address; one would have locked out the others.
 *
 *  - **per access** (`MCP_JE_ZUGANG`): keyed by the fingerprint of the token, without a database — the
 *    limit belongs to the one who asks, not to their address.
 *  - **per address** (`MCP_JE_ADRESSE`): an outer limit so that nobody can get around the first
 *    with ever new tokens; every request with an unknown token costs one query (hash lookup).
 *
 * A request without a token counts only against the address — it is rejected at the route anyway.
 */
export const MCP_JE_ZUGANG = 60;
export const MCP_JE_ADRESSE = 300;

/** The key of an access for the throttle: a short fingerprint of the token, never the token. */
function zugangsSchluessel(authorization: string | undefined): string | null {
  if (!authorization?.toLowerCase().startsWith('bearer ')) return null;
  const token = authorization.slice(7).trim();
  return token ? `mcp:${createHash('sha256').update(token).digest('hex').slice(0, 32)}` : null;
}

export function mcpLimiter(): RequestHandler {
  const jeAdresse = createRateLimiter({ max: MCP_JE_ADRESSE, message: 'Too many MCP requests' });
  const jeZugang = rateLimit({
    windowMs: 60_000,
    max: MCP_JE_ZUGANG,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) =>
      zugangsSchluessel(req.headers.authorization) ?? ipKeyGenerator(req.ip ?? ''),
    message: { code: 'RATE_LIMITED', message: 'Too many MCP requests for this access key' },
  });
  return (req, res, next) =>
    jeAdresse(req, res, (err?: unknown) => (err ? next(err) : jeZugang(req, res, next)));
}
