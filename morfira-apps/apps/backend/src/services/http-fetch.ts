import { assertPublicHttpUrl } from './actions/url-guard.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * Shared, SSRF-protected HTTP call for the `http_request` step of the **action** and the
 * **workflow** engine. The guard (`assertPublicHttpUrl`) allows only public http(s) targets.
 * The caller chooses the shape of the response (`responseAs`); without a statement the behavior that has
 * always applied holds: JSON parsed defensively, otherwise text.
 *
 * **Every hop is checked, not only the first** (audit S-10). Before, the guard validated the
 * start URL and `fetch` then followed every `3xx` itself — an attacker-controlled server
 * answers `302 Location: http://169.254.169.254/…` (cloud metadata) or `http://10.x`, and the
 * redirect ran unchecked. According to the guard comment, the target URL of the step is itself “influenceable via
 * unauthenticated webhook `vars`”, so the bypass was reachable. Core has always done it
 * right in its own tool (`follow_redirects=False`).
 *
 * **One path for all fetches** (ADR 0170). The protection lived only here; connector service, SSE proxy,
 * server paging and the internal services called `fetch` bare — without hop check, partly without
 * a time limit, and read `json()`/`arrayBuffer()` completely before a size check came. Now
 * they go via `guardedFetch` (redirect, guard, headers) and `readBodyBytes` (limit).
 * Guard: `abruf-weg.test.ts`.
 */
export interface HttpRequestOptions {
  url: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: string | FormData;
  signal?: AbortSignal;
  /** Skip the DNS resolution in the SSRF guard (dry runs stay offline). Default: resolve. */
  resolveDns?: boolean;
  /** Hosts that are allowed despite a private address (per-connector allowlist, F2). */
  allowHosts?: string[];
  /** Shape of the response in `body`; without a statement `auto` (JSON for a json content type, otherwise text). */
  responseAs?: HttpResponseAs;
}

export interface HttpRequestResult {
  status: number;
  ok: boolean;
  body: unknown;
  /**
   * Response headers in lowercase. They travel along because a paginated interface often names the
   * next URL **only** there (`Link: <…>; rel="next"`, RFC 8288) — without them the most common
   * paging route could not be served.
   */
  headers: Record<string, string>;
}

/**
 * How the response ends up in `body`.
 *
 *  - `auto` (default, previous behavior): JSON for `application/json`, otherwise text.
 *  - `text` / `json`: forced, regardless of the declared type of the remote side.
 *  - `base64`: **bytes** as `{ base64, mimeType, filename }` — the same shape that
 *    `load_resource` returns, so that `parse_file`/`ocr_extract`/`ai_vision_extract` dock
 *    onto it directly. Without this choice a PDF or image behind a link was unreachable:
 *    `res.text()` turned the bytes into a mangled string, and a second
 *    way to download did not exist.
 */
export type HttpResponseAs = 'auto' | 'text' | 'json' | 'base64';

/** File response of a `responseAs: 'base64'` fetch. */
export interface HttpBinaryBody {
  base64: string;
  mimeType: string;
  filename: string;
}

/**
 * How many redirects are followed. Each one runs through the guard again; the limit
 * prevents chains and loops (undici follows 20 by default).
 */
const MAX_REDIRECTS = 5;

/**
 * Upper limit of the response read (25 MB).
 *
 * Before, `res.text()` read **without limit**: a remote side that accidentally delivers a database dump
 * would have dragged the backend process down with it — and according to the guard comment the target URL of a step
 * is influenceable all the way into unauthenticated webhook `vars`. Reading is therefore
 * **streaming with a counter**: on exceeding it the fetch aborts, instead of first accepting the
 * whole body and judging afterwards. The limit is deliberately above
 * `MAX_RESOURCE_BYTES` (10 MB) — what arrives here need not be storable as a resource.
 */
export const MAX_HTTP_BODY_BYTES = 25 * 1024 * 1024;

/** Status codes on which the method switches to GET (RFC 9110) — as a browser does. */
const TO_GET = new Set([301, 302, 303]);

/**
 * How a message of this layer names a target: **only the origin** (scheme, host, port) —
 * never path or query (ADR 0437). The URL that arrives here is the sending URL: for a
 * connector with `auth.kind = 'query'` the key is in the query, for a `${secret:…}` in
 * the base URL possibly in the path (`/bot<token>/…`). A caller that forgets the display version
 * still reveals nothing this way; whoever wants to name more knows the display version themselves.
 */
export function zielInMeldung(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '(invalid address)';
  }
}

/**
 * Read response bytes and count while doing so; above the limit it aborts instead of filling up.
 *
 * Exported because **every** fetch of the backend needs this limit (ADR 0170): `res.json()`,
 * `res.text()` and `res.arrayBuffer()` first accept the whole body and judge afterwards — a
 * size check behind them comes too late.
 */
export async function readBodyBytes(
  res: Response,
  url: string,
  limit: number = MAX_HTTP_BODY_BYTES
): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limit) {
    await res.body?.cancel();
    throw new AppError(
      400,
      'BAD_REQUEST',
      `http_request: response too large (${declared} bytes > ${limit}) — ${zielInMeldung(url)}`
    );
  }
  if (!res.body) return Buffer.alloc(0);

  const chunks: Buffer[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new AppError(
        400,
        'BAD_REQUEST',
        `http_request: response exceeded ${limit} bytes — ${zielInMeldung(url)}`
      );
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** Like `readBodyBytes`, as text (UTF-8). */
export async function readBodyText(
  res: Response,
  url: string,
  limit: number = MAX_HTTP_BODY_BYTES
): Promise<string> {
  return (await readBodyBytes(res, url, limit)).toString('utf8');
}

/**
 * Headers that survive a redirect to a **foreign origin** (ADR 0170).
 *
 * Deliberately an allowlist, not a blocklist: browsers and undici strip `Authorization`,
 * `Cookie` and `Proxy-Authorization` — but here more secrets travel in headers than a
 * blocklist can know: the auth header of a connector carries a freely chosen name
 * (`X-Api-Key`), `defaultHeaders` may contain `${secret:…}`, and `forwardEndUser` attaches the
 * identity of the end user. What is not demonstrably harmless stays with the origin it was
 * intended for.
 */
const CROSS_ORIGIN_SAFE_HEADERS = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'content-language',
  'content-type',
  'user-agent',
]);

/** Headers that describe the body — they drop with it when the method switches to GET. */
const BODY_HEADERS = new Set([
  'content-type',
  'content-language',
  'content-encoding',
  'content-length',
]);

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/**
 * The headers for the next hop. Before, with `performHttpRequest` all headers went to
 * every redirect target — the credentials of a connector thus to the host that the
 * remote side writes into `Location`.
 */
export function headersForRedirect(
  headers: Record<string, string>,
  from: string,
  to: string,
  bodyDropped: boolean
): Record<string, string> {
  const crossOrigin = !sameOrigin(from, to);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (crossOrigin && !CROSS_ORIGIN_SAFE_HEADERS.has(lower)) continue;
    if (bodyDropped && BODY_HEADERS.has(lower)) continue;
    out[name] = value;
  }
  return out;
}

/**
 * Where a fetch may go (ADR 0170).
 *
 *  - `public`: a target from configuration or tokens. **Every hop** runs through
 *    `assertPublicHttpUrl`; `allowHosts` is the per-connector allowlist (F2) — it applies only if
 *    the caller has it from a connector, never for a freely entered URL (ADR 0039).
 *  - `internal`: a service of the deployment (plugin service, solver, `remote` connector). Private
 *    addresses are the normal case there, the caller checks the guard (`assertPluginUrl`). A
 *    redirect is **never** followed: an internal service does not redirect, and if it did,
 *    the target would be an address that nobody approved.
 */
export type FetchTarget =
  | {
      kind: 'public';
      allowHosts?: string[] | undefined;
      resolveDns?: boolean;
      /**
       * Do not follow any redirect, not even to the same origin — for requests whose
       * **body** carries a secret (token fetch, ADR 0435): a 307/308 would send the body
       * unchanged to the target that the remote side names, and the header trimming on
       * origin change does not see the body.
       */
      noRedirect?: boolean;
    }
  | { kind: 'internal'; label: string };

export interface GuardedFetchInit {
  method?: string;
  headers?: Record<string, string>;
  /** `Uint8Array` for raw bytes (passing a file on to a connector, ADR 0226). */
  body?: string | FormData | Uint8Array | undefined;
  signal?: AbortSignal | undefined;
}

/**
 * The one fetch path of the backend (ADR 0170): `redirect: 'manual'`, guard per hop, headers trimmed on
 * origin change. Returns the **unread** response of the last hop — the caller
 * reads it via `readBodyBytes`/`readBodyText` (with limit) or passes it on as a stream (SSE).
 * The caller brings the time limit as `signal`; it also takes effect while reading the body.
 */
export async function guardedFetch(
  startUrl: string,
  init: GuardedFetchInit,
  target: FetchTarget
): Promise<{ response: Response; url: string }> {
  let url = startUrl;
  let method = init.method ?? 'GET';
  let body = init.body;
  let headers = init.headers ?? {};

  for (let hop = 0; ; hop++) {
    if (target.kind === 'public') {
      await assertPublicHttpUrl(url, {
        resolveDns: target.resolveDns ?? true,
        ...(target.allowHosts ? { allowHosts: target.allowHosts } : {}),
      });
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        ...(body !== undefined && method !== 'GET' ? { body } : {}),
        ...(init.signal ? { signal: init.signal } : {}),
        // The core of the matter: not the HTTP client decides on the next target, but we do.
        redirect: 'manual',
      });
    } catch (err) {
      throw abrufFehler(url, err);
    }

    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!location) return { response: res, url };

    await res.body?.cancel();
    if (target.kind === 'internal') {
      throw new Error(
        `${target.label}: service answered with a redirect (HTTP ${res.status}) — not followed`
      );
    }
    if (target.noRedirect) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `${new URL(url).host} answered with a redirect (HTTP ${res.status}) — not followed`
      );
    }
    if (hop >= MAX_REDIRECTS) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `http_request: too many redirects (${zielInMeldung(url)})`
      );
    }
    // Resolve a relative `Location` against the current URL — otherwise the guard would come with “no http(s)”
    // instead of with the actual target.
    const next = new URL(location, url).toString();
    const toGet = TO_GET.has(res.status) && method !== 'GET';
    if (toGet) {
      method = 'GET';
      body = undefined;
    }
    headers = headersForRedirect(headers, url, next, toGet);
    url = next;
  }
}

/**
 * Reasons why no response came — Node's error codes in words (ADR 0373).
 */
const NETZ_GRUND: Readonly<Record<string, string>> = {
  ETIMEDOUT: 'Zeitüberschreitung beim Verbindungsaufbau',
  UND_ERR_CONNECT_TIMEOUT: 'Zeitüberschreitung beim Verbindungsaufbau',
  ECONNREFUSED: 'Verbindung abgelehnt',
  ECONNRESET: 'Verbindung abgebrochen',
  UND_ERR_SOCKET: 'Verbindung abgebrochen',
  ENOTFOUND: 'Adresse unbekannt (DNS)',
  EAI_AGAIN: 'Namensauflösung vorübergehend gescheitert (DNS)',
  ENETUNREACH: 'Netz nicht erreichbar',
  EHOSTUNREACH: 'Rechner nicht erreichbar',
  CERT_HAS_EXPIRED: 'Zertifikat abgelaufen',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Zertifikat nicht prüfbar',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'selbst signiertes Zertifikat',
};

/**
 * A network error with target and reason (ADR 0373). Node's `fetch` reports every error before the response as
 * “fetch failed” — the reason is in `cause.code`. Exactly this sentence was in the toast: nobody
 * learned **which** remote side did not respond **why**. The abort by our own
 * time limit (`AbortSignal`) stays recognizable as such.
 */
export function abrufFehler(url: string, err: unknown): Error {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    /* an address that the guard has passed is valid — the fallback is pure caution */
  }
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = e.cause?.code;
  const grund =
    e.name === 'TimeoutError' || e.name === 'AbortError'
      ? 'Zeitlimit überschritten'
      : ((code && NETZ_GRUND[code]) ?? e.cause?.message ?? e.message ?? String(err));
  return new Error(`${host} nicht erreichbar: ${grund}${code ? ` (${code})` : ''}`, { cause: err });
}

/**
 * File name of the response: `Content-Disposition` beats the last path segment of the URL.
 * It serves only for display and as a hint to the format — the content decides, not the name.
 */
function responseFilename(res: Response, url: string): string {
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  if (match?.[1]) return decodeURIComponent(match[1].trim());
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop();
    if (last) return decodeURIComponent(last);
  } catch {
    /* an address that the guard has passed is valid — the fallback is pure caution */
  }
  return 'download';
}

/** Bring the read bytes into the shape the caller wants. */
function shapeBody(bytes: Buffer, res: Response, url: string, responseAs: HttpResponseAs): unknown {
  if (responseAs === 'base64') {
    const body: HttpBinaryBody = {
      base64: bytes.toString('base64'),
      mimeType: (res.headers.get('content-type') ?? 'application/octet-stream')
        .split(';')[0]!
        .trim(),
      filename: responseFilename(res, url),
    };
    return body;
  }

  const text = bytes.toString('utf8');
  if (responseAs === 'text') return text;

  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  if (responseAs === 'json' || (responseAs === 'auto' && isJson)) {
    try {
      return JSON.parse(text);
    } catch {
      // Even with a forced `json` the raw text stays: the error message of the remote side
      // is often exactly what the builder needs to see — discarding it helps nobody.
      return text;
    }
  }
  return text;
}

export async function performHttpRequest(opts: HttpRequestOptions): Promise<HttpRequestResult> {
  const { response: res, url } = await guardedFetch(
    opts.url,
    {
      method: opts.method,
      ...(opts.headers ? { headers: opts.headers } : {}),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
      ...(opts.signal ? { signal: opts.signal } : {}),
    },
    {
      kind: 'public',
      resolveDns: opts.resolveDns ?? true,
      ...(opts.allowHosts ? { allowHosts: opts.allowHosts } : {}),
    }
  );
  const bytes = await readBodyBytes(res, url);
  const headers: Record<string, string> = {};
  res.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  return {
    status: res.status,
    ok: res.ok,
    body: shapeBody(bytes, res, url, opts.responseAs ?? 'auto'),
    headers,
  };
}
