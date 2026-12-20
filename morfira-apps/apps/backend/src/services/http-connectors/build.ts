import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { AppError } from '../../middleware/error-handler.js';
import { applyAuth } from './auth.js';
import type { AuthSession, OAuth2TokenSource } from './auth.js';
import { isOAuth2UserRequest } from './auth.js';
import { getOAuth2AccessToken, reportRejectedOAuth2Token } from './oauth2-client.js';
import { getOAuth2UserAccessToken, reportRejectedOAuth2UserToken } from './oauth2-user.js';
import { RequestSecrets } from './request-secrets.js';
import { currentRequestId } from '../request-context.js';
import { endUserHeaders } from '../ai/end-user-context.js';

/** Element-/test-specific overlay over the connector descriptor. */
/** Take over overlay values unchanged — for values that come from the caller or are already resolved. */
export const passThrough = (raw: string): Promise<string> => Promise.resolve(raw);

export interface HttpRequestOverlay {
  /** Relative path on the base URL (empty ⇒ the base URL itself). Absolute http(s) URL only on the same origin. */
  path?: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  /** Additional query parameters (e.g. agent-passed read filters); set before the auth query. */
  query?: Record<string, string>;
}

export interface BuiltHttpRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  /** Set only for POST (JSON-serialized body). */
  body?: string;
  /**
   * Only for a fetched token (`oauth2_client`, ADR 0435): the sign-in that inserts the valid token
   * before every request and decides after a **401** about discarding and retrying.
   * Sending is therefore done via `sendWithAuthRenewal`.
   */
  auth?: AuthSession;
  /**
   * What is secret about this request (ADR 0437): the name of the sign-in as a query parameter, its
   * credentials and every resolved `${secret:…}`. `url` is the **send** address and belongs only to
   * sending; everything that goes outward (debug, test run, message, log) takes
   * `displayUrl` or `secrets.displayUrl(…)`/`secrets.redact(…)`.
   */
  secrets: RequestSecrets;
  /** The display version of `url` — secret values as `***`, everything else readable. */
  displayUrl: string;
  /**
   * The sign-in as a query parameter (`auth.kind = 'query'`), if present. A next page
   * whose address is named by the counterpart does not carry it otherwise (ADR 0437, paging).
   */
  authQuery?: Record<string, string>;
}

/** What `buildHttpRequest` needs to know beyond the descriptor. */
export interface BuildHttpRequestOptions {
  /** Identifier of the connector — part of the token key (a token belongs to one connection). */
  connectorId?: number;
  /**
   * Where a fetched token comes from. Default: the in-process cache, bound to this
   * connector and its host approval — **every** entry point that goes through `buildHttpRequest` gets
   * OAuth2 that way without knowing it. Deviate only deliberately: the test run (`offlineOAuth2`).
   */
  oauth2?: OAuth2TokenSource;
  /**
   * Fetch the first token **fresh** instead of taking it from the store — only for the test button:
   * whoever has just added a role at the counterpart wants to check the new state, not the
   * token from before.
   */
  freshToken?: boolean;
}

/**
 * The token source in operation: the cache, bound to connector and host approval. A
 * connected account (`oauth2_user`, ADR 0442) renews via the renewal token of its connection,
 * client credentials fetch at the token address (ADR 0435) — the same store, its own namespace.
 */
export function processOAuth2Source(
  config: HttpConnectorConfig,
  connectorId?: number,
  { freshToken = false }: { freshToken?: boolean } = {}
): OAuth2TokenSource {
  const scope = { connectorId, allowHosts: config.allowPrivateHosts };
  let erzwingen = freshToken;
  return {
    token: (req) => {
      const force = erzwingen;
      erzwingen = false;
      return isOAuth2UserRequest(req)
        ? getOAuth2UserAccessToken(req, scope, { force })
        : getOAuth2AccessToken(req, scope, { force });
    },
    rejected: (req, sent) =>
      isOAuth2UserRequest(req)
        ? reportRejectedOAuth2UserToken(req, sent, scope)
        : reportRejectedOAuth2Token(req, sent, scope),
  };
}

/**
 * A token source that fetches **nothing** — for the test run, which stays offline. The header
 * carries a placeholder; it never leaves the process.
 */
export const offlineOAuth2: OAuth2TokenSource = {
  token: () => Promise.resolve({ accessToken: 'oauth2-not-fetched-in-dry-run', fromCache: true }),
  rejected: () => 'keep',
};

/**
 * Send once — with the token that is valid **now** —, and after a **401** retry with a fresh token
 * at most once if the sign-in carries a fetched token (ADR 0435). `send`
 * gets the headers it should send with; `discard` releases an unread response.
 * No loop: the second response too goes back as it comes (its 401 is only
 * noted). The headers of `built` are carried forward — the next page when paging
 * asks the sign-in anew anyway.
 */
export async function sendWithAuthRenewal<R extends { status: number }>(
  built: Pick<BuiltHttpRequest, 'headers' | 'auth'>,
  send: (headers: Record<string, string>) => Promise<R>,
  discard?: (res: R) => Promise<void>
): Promise<R> {
  const auth = built.auth;
  if (!auth) return send(built.headers);
  Object.assign(built.headers, await auth.beforeSend());
  const first = await send(built.headers);
  if (first.status !== 401) return first;
  let fresh: Record<string, string> | null;
  try {
    fresh = await auth.onUnauthorized(true);
  } catch (err) {
    // If even the renewal fails, the first response no longer goes back — its body is
    // released instead of holding a connection unread.
    if (discard) await discard(first).catch(() => undefined);
    throw err;
  }
  if (!fresh) return first;
  if (discard) await discard(first);
  Object.assign(built.headers, fresh);
  const second = await send(built.headers);
  if (second.status === 401) await auth.onUnauthorized(false);
  return second;
}

/**
 * Joins base URL and relative path. An absolute http(s) URL in the path replaces the base —
 * **but only on the same origin** (scheme, host, port; ADR 0164). That carries what it was meant
 * for (a `next` address when paging, which the service itself delivers as absolute), and closes what
 * it could also do on the side: send the request together with the connector's credentials to a foreign host.
 * The host belongs to the connector, not to the path.
 */
export function joinUrl(baseUrl: string, path: string | undefined): string {
  const p = (path ?? '').trim();
  if (!p) return baseUrl;
  if (/^https?:\/\//i.test(p)) {
    if (!sameOrigin(p, baseUrl)) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        "An absolute path must stay on the connector's own host — the host belongs to the connector, not to the path"
      );
    }
    return p;
  }
  return `${baseUrl.replace(/\/+$/, '')}/${p.replace(/^\/+/, '')}`;
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/**
 * Appends query parameters to a URL (an existing query is kept) — **encoded**, via
 * `URLSearchParams`. Exported because the `api` data source takes the same path: its
 * `queryParams` must arrive identically with or without a connector (ADR 0113). An empty
 * parameter object leaves the address untouched (no URL parse, no change in behavior).
 */
export function withQuery(url: string, query: Record<string, string>): string {
  const keys = Object.keys(query);
  if (keys.length === 0) return url;
  const u = new URL(url);
  for (const k of keys) u.searchParams.set(k, query[k] ?? '');
  return u.toString();
}

/**
 * Resolves `${…}` templates in a JSON value — every string, nested to any depth.
 *
 * The body was the only place of the request that was **not** resolved: base URL, path, header
 * and auth went through `resolveValue`, the body was serialized literally. A POST data source
 * with `{"collection": "${app.COLLECTION}"}` thus sent the template as text — and the error
 * arose only at the other end ("Unknown collection '${app.COLLECTION}'"), far from its
 * cause. Numbers, booleans and `null` stay untouched.
 */
export async function resolveJsonTokens(
  value: unknown,
  resolveValue: (raw: string) => Promise<string>
): Promise<unknown> {
  if (typeof value === 'string') return resolveValue(value);
  if (Array.isArray(value)) {
    return Promise.all(value.map((item) => resolveJsonTokens(item, resolveValue)));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = await resolveJsonTokens(v, resolveValue);
    }
    return out;
  }
  return value;
}

/**
 * Builds the effective request from connector descriptor + overlay — **pure**: `resolveValue` resolves the
 * `${…}` templates (secrets + tokens if applicable) in the **descriptor** (base URL, default headers, auth).
 * Header priority: descriptor defaults < overlay (element-specific) < auth (always wins). Query
 * from the auth is appended to the URL. The SSRF guard runs at the caller on `url`.
 *
 * **The overlay has its own resolver** (`resolveOverlay`, default: the same; ADR 0164). An
 * overlay from admin-maintained configuration (element data source, connector test) is a template
 * and is resolved like the descriptor. If it comes from the caller instead (MCP bridge, byte retrieval) or
 * is already resolved (a step that has substituted its tokens itself), the caller passes
 * `passThrough`: otherwise a `${secret:…}` **in a value** — from a request, a mail,
 * a webhook — would be replaced by a secret on the server side and sent along with the request.
 */
export async function buildHttpRequest(
  config: HttpConnectorConfig,
  overlay: HttpRequestOverlay,
  resolveValue: (raw: string) => Promise<string>,
  resolveOverlay: (raw: string) => Promise<string> = resolveValue,
  options: BuildHttpRequestOptions = {}
): Promise<BuiltHttpRequest> {
  // Every resolved secret reference is recorded (ADR 0437): the place that builds the address
  // knows what is secret about it — and outputs the display version next to the send address.
  // Even an exception of the build itself (after resolving) goes out only scrubbed.
  const secrets = new RequestSecrets();
  try {
    return await baue(config, overlay, resolveValue, resolveOverlay, options, secrets);
  } catch (err) {
    throw secrets.redactError(err);
  }
}

/**
 * A sign-in that reports every token it sends out to the secrets of the request —
 * also the one after a renewal (ADR 0437). A counterpart that quotes its headers would otherwise
 * bring it into step errors, debug and run log.
 */
function mitVermerk(session: AuthSession, secrets: RequestSecrets): AuthSession {
  const vermerke = (kopf: Record<string, string> | null): Record<string, string> | null => {
    for (const wert of Object.values(kopf ?? {})) {
      secrets.addValue(wert.replace(/^Bearer\s+/i, ''));
    }
    return kopf;
  };
  return {
    beforeSend: async () => vermerke(await session.beforeSend()) ?? {},
    onUnauthorized: async (retry) => vermerke(await session.onUnauthorized(retry)),
  };
}

async function baue(
  config: HttpConnectorConfig,
  overlay: HttpRequestOverlay,
  resolveValue: (raw: string) => Promise<string>,
  resolveOverlay: (raw: string) => Promise<string>,
  options: BuildHttpRequestOptions,
  secrets: RequestSecrets
): Promise<BuiltHttpRequest> {
  const resolveDescriptor = secrets.track(resolveValue);
  const resolveOverlayTracked = secrets.track(resolveOverlay);

  const base = await resolveDescriptor(config.baseUrl);
  const path = overlay.path ? await resolveOverlayTracked(overlay.path) : '';

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(config.defaultHeaders ?? {}))
    headers[k] = await resolveDescriptor(v);
  for (const [k, v] of Object.entries(overlay.headers ?? {}))
    headers[k] = await resolveOverlayTracked(v);

  // The sign-in resolves only descriptor values (`resolveValue`), never the overlay (ADR 0164); a
  // fetched token comes from the source of the options, otherwise from the in-process store (ADR 0435).
  const applied = await applyAuth(config.auth, resolveDescriptor, {
    oauth2:
      options.oauth2 ??
      processOAuth2Source(config, options.connectorId, { freshToken: options.freshToken ?? false }),
  });
  for (const [k, v] of Object.entries(applied.headers)) headers[k] = v;
  for (const c of applied.credentials) secrets.addValue(c);
  for (const name of Object.keys(applied.query)) secrets.addParam(name);

  /**
   * The thread across the seam (ADR 0144, E6) — **only if the connector says so**. For the own
   * suite (Core) passing it on is the point: only through it is a call over there traceable. For
   * a foreign service it would be an identifier without reason; therefore off as long as nobody turns it on.
   */
  if (config.forwardRequestId) {
    const id = currentRequestId();
    if (id) headers['X-Request-Id'] = id;
  }
  // E3: who is asking right now? Without a signed-in end user it stays with no header — then
  // Apps asserts no identity instead of accidentally speaking with the rights of the server key
  // (`endUserHeaders` is empty in this case).
  if (config.forwardEndUser) Object.assign(headers, endUserHeaders());

  // Overlay query first, then auth query (auth wins on equal names — no overwriting by inputs).
  const url = withQuery(joinUrl(base, path), { ...(overlay.query ?? {}), ...applied.query });
  const method: 'GET' | 'POST' = overlay.method === 'POST' ? 'POST' : 'GET';

  const built: BuiltHttpRequest = {
    url,
    method,
    headers,
    secrets,
    displayUrl: secrets.displayUrl(url),
    ...(Object.keys(applied.query).length > 0 ? { authQuery: { ...applied.query } } : {}),
  };
  if (applied.session) built.auth = mitVermerk(applied.session, secrets);
  if (method === 'POST' && overlay.body !== undefined) {
    built.body = JSON.stringify(await resolveJsonTokens(overlay.body, resolveOverlayTracked));
    if (headers['Content-Type'] === undefined) headers['Content-Type'] = 'application/json';
  }
  return built;
}
