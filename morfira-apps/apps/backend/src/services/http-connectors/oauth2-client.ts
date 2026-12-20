import { createHash } from 'node:crypto';
import { logger } from '../../logger.js';
import { guardedFetch, readBodyBytes } from '../http-fetch.js';
import { OAuth2TokenError } from './oauth2-error.js';

export { OAuth2TokenError } from './oauth2-error.js';

/**
 * OAuth2 client credentials (RFC 6749 section 4.4) — the token retrieval of an HTTP connector with
 * `auth.kind = 'oauth2_client'` (ADR 0435) and, with the same store, of the mail paths (inbound via
 * IMAP, outbound via SMTP — SASL `XOAUTH2`, ADR 0438).
 *
 * Morfira signs in as an **application** at the token address and gets an access token, which
 * `applyAuth` attaches to the interface as `Authorization: Bearer …`. Three determinations:
 *
 *  - **In process, never stored.** The product is single-tenant with one backend process (like the
 *    block list cache in `auth/revoked-tokens.ts`). A restart costs one token retrieval, nothing
 *    else — so there is no reason to put an access token into the database, where it would end up in
 *    backups and exports.
 *  - **The key is the content of the request.** It consists of the owner (connector ID
 *    or mail path, each with its own namespace) and a fingerprint of the resolved parameters plus a
 *    hash of the secret: whoever changes address, scope or secret automatically gets a new
 *    token, without anyone clearing the store.
 *  - **Simultaneous requests share one retrieval** (single-flight). Ten parallel pages of a
 *    data source fetch one token, not ten.
 *
 * The secret goes exclusively to the token address (via the one retrieval path, ADR 0170 — and
 * without following a redirect, because the body carries the secret). Neither secret nor
 * token appears in a message or in the log.
 */

/** The resolved parameters of a token request — as they go to the token address. */
export interface OAuth2ClientRequest {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope?: string;
  tokenParams?: Record<string, string>;
  clientAuth: 'client_secret_post' | 'client_secret_basic';
}

/**
 * Whom a token belongs to when it is **not** a connector (ADR 0438): the mail inbound of a channel or
 * the mail outbound of the instance. Mail tokens live in the same store, but in their own
 * namespace of the key — a connector token and a mail token never share an entry, even
 * if token address, ID, secret and scope are the same.
 */
export type MailTokenOwner = { kind: 'intake'; id: number } | { kind: 'smtp' };

/** How the token may be fetched: whom it belongs to (part of the key) and host approval. */
export interface OAuth2FetchScope {
  /** Identifier of the connector — the owner as long as `mail` is missing. */
  connectorId?: number | undefined;
  /** Owner from the mail world (ADR 0438); if set, `connectorId` does not count. */
  mail?: MailTokenOwner | undefined;
  /** `allowPrivateHosts` of the connector — an authorization server in the company network must be reachable. */
  allowHosts?: string[] | undefined;
}

/** An access token and whether it was only just fetched (`fromCache: false`). */
export interface OAuth2Token {
  accessToken: string;
  fromCache: boolean;
}

/** How long the token address is waited for. */
const TOKEN_TIMEOUT_MS = 15_000;
/** A token response is small; accepting more would mean lending memory to a foreign service. */
const MAX_TOKEN_RESPONSE_BYTES = 64 * 1024;
/** If `expires_in` is missing, the token counts for this long — cautious, better fetched once too often. */
export const DEFAULT_TOKEN_LIFETIME_MS = 5 * 60_000;
/** Upper limit, no matter what the counterpart promises: one day. */
const MAX_TOKEN_LIFETIME_MS = 24 * 60 * 60_000;
/** Renewal happens this long before expiry (at most half the lifetime, for short-lived tokens). */
export const REFRESH_MARGIN_MS = 60_000;
/** Maximum number of held tokens; above that the oldest yields. */
export const MAX_CACHED_TOKENS = 200;
/**
 * If the interface has rejected a **just fetched** token, the token is not at fault (missing
 * role, wrong scope) — for this long it is neither discarded nor replaced after a 401. Without this
 * quiet period every call against a permanently rejecting interface would fetch a new token, and
 * the token address would carry the same load as the interface. After that a 401 may renew again
 * — a role added at the counterpart thus takes effect after a minute at the latest.
 */
export const REJECTED_FRESH_COOLDOWN_MS = 60_000;

interface CachedToken {
  accessToken: string;
  /** Renewal starts here (expiry minus safety margin). */
  renewAt: number;
  /** When the interface rejected this token **freshly fetched** (see quiet period). */
  rejectedFreshAt?: number;
}

const cache = new Map<string, CachedToken>();
const inflight = new Map<string, Promise<string>>();

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * The owner as the first element of the key — with a namespace (`connector` or `mail`) so that
 * connector and mail tokens never coincide (ADR 0438).
 */
function ownerOf(scope: OAuth2FetchScope): unknown[] {
  if (scope.mail) {
    return ['mail', scope.mail.kind, scope.mail.kind === 'intake' ? scope.mail.id : null];
  }
  return ['connector', scope.connectorId ?? null];
}

/** For log lines: whom the token belongs to — never a value from the request. */
function ownerLog(scope: OAuth2FetchScope): Record<string, unknown> {
  if (scope.mail) {
    return { mailOwner: scope.mail.kind === 'intake' ? `intake:${scope.mail.id}` : 'smtp' };
  }
  return { connectorId: scope.connectorId };
}

/**
 * The key of a token: owner (connector or mail path) plus a fingerprint of the resolved
 * request. The secret enters only as a hash — the key itself may safely appear in a
 * memory dump. A number as the second argument is the connector ID (short form).
 */
export function oauth2CacheKey(
  req: OAuth2ClientRequest,
  owner: number | OAuth2FetchScope = {}
): string {
  const scope: OAuth2FetchScope = typeof owner === 'number' ? { connectorId: owner } : owner;
  const params = Object.entries(req.tokenParams ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return sha256(
    JSON.stringify([
      ownerOf(scope),
      req.tokenUrl,
      req.clientId,
      sha256(req.clientSecret),
      req.scope ?? '',
      params,
      req.clientAuth,
    ])
  );
}

/**
 * `application/x-www-form-urlencoded` encoding of a single value — RFC 6749 section 2.3.1
 * requires it for ID and secret **before** the base64 of the basic sign-in.
 */
function formEncode(value: string): string {
  return new URLSearchParams([['v', value]]).toString().slice(2);
}

/** Only the host of an address — a complete address goes into no message. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '?';
  }
}

/**
 * Text of the counterpart for a message: short, printable and without a secret. An authorization server
 * that repeats the secret in its error description is not intended — but a message
 * that we pass on, we check ourselves.
 */
function sauber(text: string, secret: string | readonly string[], max = 200): string {
  // Control characters (line breaks, escape sequences) become spaces — the message stays one line.
  let out = Array.from(text, (ch) => {
    const c = ch.charCodeAt(0);
    return c < 0x20 || (c >= 0x7f && c <= 0x9f) ? ' ' : ch;
  })
    .join('')
    .trim();
  for (const s of typeof secret === 'string' ? [secret] : secret) {
    if (s) out = out.split(s).join('***');
  }
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/** `expires_in` in milliseconds (number or number as text); unusable ⇒ default. */
function lifetimeMs(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TOKEN_LIFETIME_MS;
  return Math.min(n * 1000, MAX_TOKEN_LIFETIME_MS);
}

/**
 * A call to the token address — the one form POST behind client credentials (ADR 0435), the
 * code exchange and the renewal (authorization code, ADR 0442). `form` carries `grant_type` and the
 * fields of the grant; the client sign-in is set by this function itself. Without `clientSecret` it is a
 * public client: only `client_id` in the form.
 */
export interface TokenEndpointCall {
  tokenUrl: string;
  clientId: string;
  clientSecret?: string | undefined;
  clientAuth: 'client_secret_post' | 'client_secret_basic';
  form: Record<string, string>;
  /** Values that must appear in no message, except the secret (code, verifier, tokens). */
  geheim?: readonly string[];
}

/** The read response of a token address: access token, lifetime and the rest of the body. */
export interface TokenEndpointResult {
  accessToken: string;
  lifetimeMs: number;
  body: Record<string, unknown>;
}

/**
 * Call the token address — returns token, lifetime and the body or throws `OAuth2TokenError`.
 * Via the one retrieval path (ADR 0170), without following a redirect (the body carries
 * secret, code or renewal token), with time limit and size limit.
 */
export async function callTokenEndpoint(
  call: TokenEndpointCall,
  scope: OAuth2FetchScope,
  ereignis = 'oauth2 access token fetched'
): Promise<TokenEndpointResult> {
  const host = hostOf(call.tokenUrl);
  const geheim = [call.clientSecret ?? '', ...(call.geheim ?? [])].filter((g) => g.length > 0);
  if (call.tokenUrl.includes('${')) {
    throw new OAuth2TokenError('OAuth2 token address contains an unresolved ${…} token', {
      grund: 'unresolved_address',
      status: 0,
    });
  }
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(call.form)) form.set(k, v);

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  };
  if (call.clientSecret === undefined) {
    form.set('client_id', call.clientId);
  } else if (call.clientAuth === 'client_secret_basic') {
    const pair = `${formEncode(call.clientId)}:${formEncode(call.clientSecret)}`;
    headers['Authorization'] = `Basic ${Buffer.from(pair).toString('base64')}`;
  } else {
    form.set('client_id', call.clientId);
    form.set('client_secret', call.clientSecret);
  }

  let res: Response;
  try {
    ({ response: res } = await guardedFetch(
      call.tokenUrl,
      {
        method: 'POST',
        headers,
        body: form.toString(),
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      },
      // The body carries the secret: a redirect is never followed (a 307 would otherwise send it
      // along with the body to the target that the counterpart names).
      { kind: 'public', allowHosts: scope.allowHosts, noRedirect: true }
    ));
  } catch (err) {
    const grund = err instanceof Error ? sauber(err.message, geheim) : 'unknown error';
    // The guard blocks an internal target that nobody approved (ADR 0170) — not a network problem,
    // but a missing approval; the message should say so (ADR 0438).
    const intern = /\(private range\)$/.test(grund);
    logger.warn({ ...ownerLog(scope), host }, 'oauth2 token request failed');
    throw new OAuth2TokenError(
      intern
        ? `OAuth2 token address ${host} is in a private network and not released for this ${scope.mail ? 'mail channel' : 'connector'} — nothing was sent`
        : `OAuth2 token request to ${host} failed: ${grund}`,
      { grund: intern ? 'private_host' : 'unreachable', host, status: 0, detail: grund }
    );
  }

  let parsed: unknown;
  try {
    const text = (await readBodyBytes(res, host, MAX_TOKEN_RESPONSE_BYTES)).toString('utf8');
    parsed = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    // Not JSON (or too large) — then only the status remains as information.
    parsed = null;
  }
  const body = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;

  if (!res.ok) {
    // RFC 6749 section 5.2: `error` (ASCII code) and optionally `error_description`.
    const code = typeof body['error'] === 'string' ? sauber(body['error'], geheim, 60) : '';
    const desc =
      typeof body['error_description'] === 'string'
        ? sauber(body['error_description'], geheim)
        : '';
    logger.warn(
      { ...ownerLog(scope), host, status: res.status, error: code || undefined },
      'oauth2 token request rejected'
    );
    const detail = [code, desc].filter(Boolean).join(': ');
    throw new OAuth2TokenError(
      `OAuth2 token request to ${host} was rejected (HTTP ${res.status})${detail ? ` — ${detail}` : ''}`,
      {
        grund: 'rejected',
        host,
        status: res.status,
        ...(code ? { error: code } : {}),
        ...(desc ? { description: desc } : {}),
      }
    );
  }

  const accessToken = body['access_token'];
  if (typeof accessToken !== 'string' || accessToken.length === 0) {
    throw new OAuth2TokenError(`OAuth2 token response from ${host} carries no access_token`, {
      grund: 'no_access_token',
      host,
      status: res.status,
    });
  }
  const tokenType = body['token_type'];
  if (
    tokenType !== undefined &&
    (typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer')
  ) {
    const typ = sauber(String(tokenType), [...geheim, accessToken], 40);
    throw new OAuth2TokenError(
      `OAuth2 token type '${typ}' from ${host} is not supported — only Bearer`,
      { grund: 'unsupported_token_type', host, status: res.status, detail: typ }
    );
  }
  const life = lifetimeMs(body['expires_in']);
  // Operational trace: whoever asks how often the token address is contacted finds it in the log — with
  // owner, host and duration, never with token or secret.
  logger.info({ ...ownerLog(scope), host, lifetimeS: Math.round(life / 1000) }, ereignis);
  return { accessToken, lifetimeMs: life, body };
}

/** Client credentials: one retrieval at the token address (ADR 0435). */
async function requestToken(
  req: OAuth2ClientRequest,
  scope: OAuth2FetchScope
): Promise<{ accessToken: string; lifetimeMs: number }> {
  const form: Record<string, string> = { grant_type: 'client_credentials' };
  if (req.scope && req.scope.trim()) form['scope'] = req.scope.trim();
  for (const [k, v] of Object.entries(req.tokenParams ?? {})) form[k] = v;
  const { accessToken, lifetimeMs: life } = await callTokenEndpoint(
    {
      tokenUrl: req.tokenUrl,
      clientId: req.clientId,
      clientSecret: req.clientSecret,
      clientAuth: req.clientAuth,
      form,
    },
    scope
  );
  return { accessToken, lifetimeMs: life };
}

/** Evict the oldest entry until there is room; expired ones first. */
function makeRoom(now: number): void {
  if (cache.size < MAX_CACHED_TOKENS) return;
  for (const [k, v] of cache) if (v.renewAt <= now) cache.delete(k);
  while (cache.size >= MAX_CACHED_TOKENS) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * The store itself, for every owner (ADR 0435, 0438, 0442): the token under `key` from the
 * store as long as it has not yet moved into the safety margin before expiry, otherwise fresh via
 * `holen` (simultaneous callers wait for the same retrieval). If `holen` throws, nothing stays
 * in the store.
 */
export async function cachedOAuth2Token(
  key: string,
  holen: () => Promise<{ accessToken: string; lifetimeMs: number }>,
  { force = false }: { force?: boolean } = {}
): Promise<OAuth2Token> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.renewAt > now && !force) return { accessToken: hit.accessToken, fromCache: true };
  if (hit) cache.delete(key);

  let pending = inflight.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const { accessToken, lifetimeMs: life } = await holen();
        const margin = Math.min(REFRESH_MARGIN_MS, life / 2);
        const fetchedAt = Date.now();
        makeRoom(fetchedAt);
        cache.set(key, { accessToken, renewAt: fetchedAt + life - margin });
        return accessToken;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, pending);
  }
  return { accessToken: await pending, fromCache: false };
}

/**
 * The access token for this request (client credentials) — from the store as long as it has not yet
 * moved into the safety margin before expiry, otherwise freshly fetched (simultaneous callers
 * wait for the same retrieval).
 */
export async function getOAuth2AccessToken(
  req: OAuth2ClientRequest,
  scope: OAuth2FetchScope = {},
  { force = false }: { force?: boolean } = {}
): Promise<OAuth2Token> {
  return cachedOAuth2Token(oauth2CacheKey(req, scope), () => requestToken(req, scope), { force });
}

/**
 * The interface has rejected `sent` with **401** — what now? (ADR 0435)
 *
 *  - The token was **freshly fetched for exactly this request** (`sent.fromCache === false`): it is
 *    valid, that is not the problem. It stays in the store and is noted for a quiet period as "frisch
 *    abgelehnt" (freshly rejected) — `keep`, no retry.
 *  - The token came **from the store** and is noted there as freshly rejected (quiet period running):
 *    `keep` — a new token would be rejected the same way.
 *  - Otherwise: the token is expired or revoked. It is discarded — **only it**: if a
 *    parallel caller has meanwhile already fetched a new one, that one stays — `renew`.
 */
export function reportRejectedOAuth2Token(
  req: OAuth2ClientRequest,
  sent: OAuth2Token,
  scope: OAuth2FetchScope = {}
): 'renew' | 'keep' {
  const host = hostOf(req.tokenUrl);
  return bewerteAbgelehntenToken(oauth2CacheKey(req, scope), sent, {
    log: { ...ownerLog(scope), host },
    frisch: scope.mail
      ? `oauth2 token rejected at ${scope.mail.kind === 'smtp' ? 'SMTP' : 'IMAP'} sign-in right after fetching — kept, not renewed`
      : 'oauth2 token rejected by the API right after fetching — kept, not renewed',
    verworfen: scope.mail
      ? `oauth2 token discarded after the ${scope.mail.kind === 'smtp' ? 'SMTP' : 'IMAP'} server rejected the sign-in — renewing`
      : 'oauth2 token discarded after HTTP 401 — renewing',
    anlass: scope.mail ? 'mail_login_rejected' : 'api_401',
  });
}

/**
 * The rule after a rejection, for every owner of the store (ADR 0435 section 5): freshly
 * fetched ⇒ keep and note as "frisch abgelehnt" (freshly rejected); from the store during the quiet period ⇒
 * keep; otherwise discard only **this** token and renew.
 */
export function bewerteAbgelehntenToken(
  key: string,
  sent: OAuth2Token,
  meldung: { log: Record<string, unknown>; frisch: string; verworfen: string; anlass: string }
): 'renew' | 'keep' {
  const entry = cache.get(key);
  const now = Date.now();
  const derselbe = entry !== undefined && entry.accessToken === sent.accessToken;
  if (!sent.fromCache) {
    if (entry && derselbe) entry.rejectedFreshAt = now;
    logger.info({ ...meldung.log, reason: 'rejected_fresh' }, meldung.frisch);
    return 'keep';
  }
  if (
    entry &&
    derselbe &&
    entry.rejectedFreshAt !== undefined &&
    now - entry.rejectedFreshAt < REJECTED_FRESH_COOLDOWN_MS
  ) {
    return 'keep';
  }
  if (derselbe) cache.delete(key);
  logger.info({ ...meldung.log, reason: meldung.anlass }, meldung.verworfen);
  return 'renew';
}

/** Discard the entry under `key`, whichever token is in it (disconnect, ADR 0442). */
export function dropCachedOAuth2Token(key: string): void {
  cache.delete(key);
}

/**
 * Discard the token — **only** this one: if another caller has meanwhile already
 * fetched a new one, that one stays.
 */
export function invalidateOAuth2Token(
  req: OAuth2ClientRequest,
  accessToken: string,
  scope: OAuth2FetchScope = {}
): void {
  const key = oauth2CacheKey(req, scope);
  if (cache.get(key)?.accessToken === accessToken) cache.delete(key);
}

/** For tests only: clear the store and running retrievals, read the size. */
export function resetOAuth2TokenCache(): void {
  cache.clear();
  inflight.clear();
}
export function oauth2TokenCacheSize(): number {
  return cache.size;
}
