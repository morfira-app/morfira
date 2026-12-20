import type { ContextTree } from '@morfira/types';
import type { HttpPaginate } from '@morfira/zod-schemas';
import { resolveTokens } from '@morfira/token-resolver';

import { assertPublicHttpUrl } from './actions/url-guard.js';
import {
  performHttpRequest,
  type HttpBinaryBody,
  type HttpRequestOptions,
  type HttpRequestResult,
  type HttpResponseAs,
} from './http-fetch.js';
import { loadHttpConnector } from './http-connectors/service.js';
import {
  buildHttpRequest,
  joinUrl,
  offlineOAuth2,
  passThrough,
  sendWithAuthRenewal,
} from './http-connectors/build.js';
import type { AuthSession } from './http-connectors/auth.js';
import { RequestSecrets } from './http-connectors/request-secrets.js';
import { resolveJsonTokens } from './json-tokens.js';
import { parseSourceFromValue } from './file-parsers/parse-source.js';
import { AppError } from '../middleware/error-handler.js';
import { logger } from '../logger.js';
import { readResponsePath, readVarPath } from './var-path.js';
import { resolveSecretRefs } from './secrets/service.js';
import type { SchrittFehlerInfo } from './schritt-fehler.js';

/**
 * The **one** outgoing dispatch of the platform — used by the `http_request` step of both engines.
 *
 * Before, it existed twice, and the two copies were not the same capability: the action
 * variant could do structured JSON bodies, file uploads, `${secret:…}` in headers and treating
 * a 4xx/5xx response as an error — the workflow variant none of these. A workflow, exactly the
 * place for time- and event-driven handovers, thus did not send secrets along at all and
 * carried on contentedly after a `500`. The difference was not a design but the consequence of two
 * implementations; that is why there is now only one.
 */

/** What an `http_request` step of both unions carries in common. */
export interface HttpStepSpec {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string> | undefined;
  body?: string | undefined;
  /** Structured body; for a finished-built operation also an array (body template). */
  bodyJson?: Record<string, unknown> | unknown[] | undefined;
  multipart?:
    | {
        fileField: string;
        filename?: string | undefined;
        /** Content as text (token template). */
        fileContent?: string | undefined;
        /** Variable with the file envelope `{ base64, mimeType, filename }` (ADR 0105/0106). */
        fileSourceKey?: string | undefined;
        fields?: Record<string, string> | undefined;
      }
    | undefined;
  responseAs?: HttpResponseAs | undefined;
  expectOk?: boolean | undefined;
  httpConnectorId?: number | undefined;
  paginate?: HttpPaginate | undefined;
  /**
   * The request is **finished-built** — from a connector operation (`connector_call`, ADR 0440):
   * `url` is path including the encoded query, `headers` and `bodyJson` carry the substituted values. None
   * of it is resolved again — neither tokens nor `${secret:…}`: a value from a form,
   * a mail or a webhook that looks like a placeholder stays text (ADR 0164). Works only
   * via a connector. Response paths (`itemsPath`, `nextPath`) also find keys with a dot
   * (`readResponsePath`, Ä1); the free step stays with `readVarPath` (ADR 0436).
   */
  prepared?: boolean | undefined;
  /**
   * Where the remote side puts its error message (ADR 0439, Ä3) — lists and objects are joined into one
   * text. Without a statement: `message`, otherwise the whole body.
   */
  errorPaths?: string[] | undefined;
}

/**
 * A response outside 2xx that the step treats as an error (`expectOk`, and when paging
 * any whose body is not a page). Carries status and message of the remote side **separately**, so that
 * a caller can decide who sees the plain text (`connector_call`: admins only, ADR 0440). The
 * message is already cleaned of the secrets of the request (ADR 0437).
 */
export class HttpStepStatusError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
    message: string,
    /**
     * Set if the plain text of the remote side belongs **to admins only** (`schritt-fehler.ts`): when
     * paging without `expectOk` (review K1) — there until phase 2 there was only “paginate expected an array”.
     * With `expectOk` the message stays with the free step what it was (existing data: forms show
     * it to the user, ADR 0440 § 7).
     */
    readonly info?: SchrittFehlerInfo,
    /** The sentence about the throttling (Retry-After), without text of the remote side — for neutral messages. */
    readonly hinweis = '',
    /**
     * How long the remote side made us wait (`Retry-After`, ms), if we did not wait — the
     * polling trigger does not schedule its next fetch before that (ADR 0445, M7).
     */
    readonly warteMs?: number
  ) {
    super(message);
    this.name = 'HttpStepStatusError';
  }
}

/** Paging has reached `maxPages` — the run fails instead of handing over a part (ADR 0110). */
export class HttpStepMaxPagesError extends Error {
  constructor(
    readonly maxPages: number,
    readonly items: number,
    message: string
  ) {
    super(message);
    this.name = 'HttpStepMaxPagesError';
  }
}

/** A value of the error message as text: lists with `; `, objects as `field: text`. */
function fehlerText(value: unknown, depth = 0): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (depth > 3) return '';
  if (Array.isArray(value)) {
    return value
      .map((v) => fehlerText(v, depth + 1))
      .filter(Boolean)
      .join('; ');
  }
  if (typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => {
        const text = fehlerText(v, depth + 1);
        return text ? `${k}: ${text}` : '';
      })
      .filter(Boolean)
      .join('; ');
  }
  return '';
}

/**
 * The message of the remote side from its response. With `errorPaths` (Ä3) the named places, in
 * this order — Jira puts `errorMessages[]` **and** `errors{}`; without, or if nothing is
 * there, as before `message` and otherwise the whole body.
 */
export function remoteErrorMessage(body: unknown, errorPaths?: string[]): string {
  if (errorPaths && errorPaths.length > 0 && body !== null && typeof body === 'object') {
    const teile = errorPaths.map((p) => fehlerText(readResponsePath(body, p))).filter(Boolean);
    if (teile.length > 0) return teile.join('; ');
  }
  const b = body as { message?: unknown } | null | undefined;
  return b && typeof b === 'object' && 'message' in b ? String(b.message) : JSON.stringify(body);
}

/**
 * The file of a `multipart` upload — as text (`fileContent`) or as a **file** from a
 * variable (`fileSourceKey`).
 *
 * The shape conversion lies with `parseSourceFromValue` (ADR 0105) — the same helper that
 * `parse_file`, `ocr_extract` and `ai_vision_extract` use. A second place that recognizes base64
 * would be exactly the drift that ADR 0105 removed.
 *
 * The file name comes from the envelope if it is there and nobody sets it explicitly: for
 * an upload from a form the builder does not know it, but the user does.
 */
function multipartDatei(
  mp: NonNullable<HttpStepSpec['multipart']>,
  ctx: HttpStepContext
): { blob: Blob; name: string } {
  const vorgabe = mp.filename ?? 'upload.txt';
  if (mp.fileSourceKey === undefined) {
    const text = resolveTokens(mp.fileContent ?? '', ctx.context, ctx.isAdmin);
    return { blob: new Blob([text]), name: vorgabe };
  }
  const roh = pfadWert(ctx.context.vars, mp.fileSourceKey);
  const quelle = parseSourceFromValue(roh);
  if (!quelle) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `multipart: "${mp.fileSourceKey}" contains neither text nor a file ({ base64 })`
    ).withMessageKey('serverErrors.httpStep.multipartEmpty', { key: mp.fileSourceKey });
  }
  const huelle = (roh && typeof roh === 'object' ? roh : {}) as {
    filename?: unknown;
    mimeType?: unknown;
  };
  const name =
    mp.filename !== undefined
      ? mp.filename
      : typeof huelle.filename === 'string' && huelle.filename
        ? huelle.filename
        : vorgabe;
  const typ = typeof huelle.mimeType === 'string' ? { type: huelle.mimeType } : {};
  const blob =
    quelle.kind === 'bytes'
      ? new Blob([new Uint8Array(quelle.bytes)], typ)
      : new Blob([quelle.text], typ);
  return { blob, name };
}

/** Dotted path into the run variables (`antwort.body` as with `sourceKey`, ADR 0106). */
function pfadWert(vars: unknown, pfad: string): unknown {
  let cur: unknown = vars;
  for (const teil of pfad.split('.')) {
    cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[teil] : undefined;
  }
  return cur;
}

export interface HttpStepContext {
  context: ContextTree;
  isAdmin: boolean;
  /**
   * App on whose behalf secrets and connectors are resolved. **If it is missing**, only
   * the instance-wide ones (`app_id IS NULL`) apply — the normal case for a cross-app workflow that has no
   * app of its own. Pretending an app membership would be more dangerous here than omitting it.
   */
  appId?: number | undefined;
  signal?: AbortSignal | undefined;
  /** Dry run: check the URL (without DNS), send nothing — not even fetch a token. */
  dryRun?: boolean | undefined;
  /**
   * How long this step may wait for `Retry-After` **in total** (milliseconds, ADR 0436).
   * The engine passes in its budget (`HTTP_RETRY_WAIT_BUDGET_MS`); if it is missing, it never waits.
   */
  retryWaitBudgetMs?: number | undefined;
  /**
   * Preview (test run of the Administration, ADR 0440): if paging reaches `maxPages`, it ends with the
   * fetched pages and `truncated` instead of failing. A real run still fails (ADR 0110).
   */
  preview?: boolean | undefined;
  /**
   * Polling trigger (ADR 0445): if paging reaches `maxPages`, it ends like the preview with the
   * fetched pages and `truncated` — the trigger knows the limit and fetches the rest at the next
   * tick. A step still fails (ADR 0110).
   */
  teilBisGrenze?: boolean | undefined;
}

/**
 * Wait budget per step for `Retry-After` (ADR 0436). An **action** keeps a database
 * transaction open while it waits — hence tight; a **workflow** runs in the background.
 */
export const HTTP_RETRY_WAIT_BUDGET_MS = { action: 10_000, workflow: 60_000 } as const;

/** Maximum number of retries per request after a throttling with `Retry-After`. */
export const MAX_RETRY_AFTER_RETRIES = 3;

/**
 * `Retry-After` in milliseconds from `now` (RFC 9110 section 10.2.3): seconds or HTTP date.
 * A date in the past means “immediately”; unreadable means “no statement” (`undefined`).
 *
 * A date is computed against the `Date` header of **the same response** if it is readable:
 * both come from the clock of the remote side, their distance is the intended wait time — computed against
 * our own clock, every deviation between the clocks would enter the wait time.
 */
export function retryAfterMs(
  header: string | undefined,
  now: number,
  dateHeader?: string
): number | undefined {
  if (header === undefined) return undefined;
  const v = header.trim();
  if (v === '') return undefined;
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  // An HTTP date carries weekday and month as a word; otherwise `Date.parse` would also accept “-3” (year -3).
  if (!/[a-z]/i.test(v)) return undefined;
  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  const serverJetzt = dateHeader !== undefined ? Date.parse(dateHeader) : NaN;
  return Math.max(0, at - (Number.isNaN(serverJetzt) ? now : serverJetzt));
}

/** Is this a throttling that may be waited out? 429 always, 503 only without a side effect. */
function istDrosselung(status: number, method: string): boolean {
  return status === 429 || (status === 503 && (method === 'GET' || method === 'HEAD'));
}

/** Wait until the time is up — or stop immediately if the run is canceled. */
function warte(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const abbruch = () => new Error('http_request: waiting for Retry-After was aborted');
    if (signal?.aborted) {
      reject(abbruch());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abbruch());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Only the host — a complete URL goes into no log (with `query` auth the key is there). */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '?';
  }
}

/** Target of a request together with the mutable auth (a renewed token ends up in `headers`). */
interface StepTarget {
  url: string;
  headers: Record<string, string>;
  allowHosts?: string[];
  /**
   * Only connectors with a fetched token (`oauth2_client`, ADR 0435): sets the current token before
   * every request (long runs renew before expiry) and decides after a 401.
   */
  auth?: AuthSession;
  /** Only connectors with `auth.kind = 'query'`: the auth that every follow-up page carries again. */
  authQuery?: Record<string, string>;
}

/** Running state of the dispatch of a step: what is left of the wait budget. */
interface Versand {
  budgetLeftMs: number;
  signal?: AbortSignal | undefined;
}

/** Why a throttling was not waited out — for the message with `expectOk`. */
interface Drosselung {
  waitMs: number;
  grund: 'budget' | 'retries';
}

/**
 * The dispatch core of the step — per request, when paging per page (ADR 0435/0436):
 *
 *  1. A **401** with a fetched token: discard the token, retry once with a fresh one.
 *  2. A throttling (**429**, or **503** for GET) **with** `Retry-After`: wait and retry —
 *     at most `MAX_RETRY_AFTER_RETRIES` times and only within the wait budget of the step.
 *     If the remote side demands more than is left, it does **not** wait; the response goes back.
 *     Without `Retry-After` no retry — retrying blindly would mean continuing to burden an
 *     overloaded remote side.
 *
 * The body (text or `FormData`) is passed anew per attempt; both can be sent
 * repeatedly.
 */
async function senden(
  request: Omit<HttpRequestOptions, 'headers' | 'signal'>,
  target: StepTarget,
  versand: Versand
): Promise<{ res: HttpRequestResult; drosselung?: Drosselung }> {
  const einmal = () =>
    sendWithAuthRenewal(target, (headers) =>
      performHttpRequest({
        ...request,
        headers,
        ...(versand.signal ? { signal: versand.signal } : {}),
      })
    );
  let res = await einmal();
  for (let versuch = 0; ; versuch++) {
    if (!istDrosselung(res.status, request.method)) return { res };
    const waitMs = retryAfterMs(res.headers['retry-after'], Date.now(), res.headers['date']);
    if (waitMs === undefined) return { res };
    if (versuch >= MAX_RETRY_AFTER_RETRIES)
      return { res, drosselung: { waitMs, grund: 'retries' } };
    if (waitMs > versand.budgetLeftMs) return { res, drosselung: { waitMs, grund: 'budget' } };
    versand.budgetLeftMs -= waitMs;
    logger.info(
      { host: hostOf(request.url), status: res.status, waitMs, attempt: versuch + 1 },
      'http_request: honouring Retry-After'
    );
    await warte(waitMs, versand.signal);
    res = await einmal();
  }
}

/** Sentence for the message when a throttling was not waited out. */
function drosselHinweis(d: Drosselung | undefined, versand: Versand): string {
  if (!d) return '';
  const s = Math.ceil(d.waitMs / 1000);
  return d.grund === 'budget'
    ? ` — the server asked to wait ${s} s (Retry-After), more than the remaining wait budget of ${Math.floor(versand.budgetLeftMs / 1000)} s`
    : ` — still throttled after ${MAX_RETRY_AFTER_RETRIES} retries (Retry-After ${s} s)`;
}

/**
 * Resolve headers: first secret refs (server-side, secrets seam), then the remaining tokens. Every
 * resolved secret ends up in `secrets` — a remote side that quotes a header in its
 * error message would otherwise bring it into run log and log (ADR 0437).
 */
async function resolveHeaders(
  raw: Record<string, string> | undefined,
  ctx: HttpStepContext,
  secrets: RequestSecrets
): Promise<Record<string, string>> {
  const resolveSecrets = secrets.track((v) => resolveSecretRefs(v, ctx.appId));
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    headers[k] = resolveTokens(await resolveSecrets(v), ctx.context, ctx.isAdmin);
  }
  return headers;
}

/** Target and headers — depending on whether a curated connector supplies the URL. */
async function resolveTarget(
  step: HttpStepSpec,
  ctx: HttpStepContext,
  secrets: RequestSecrets
): Promise<StepTarget> {
  if (step.prepared && step.httpConnectorId === undefined) {
    // A finished-built request without a connector would have no origin to which it is bound.
    throw new Error('http_request: a prepared request needs a connector');
  }
  const stepHeaders = step.prepared
    ? { ...(step.headers ?? {}) }
    : await resolveHeaders(step.headers, ctx, secrets);

  if (step.httpConnectorId === undefined) {
    return { url: resolveTokens(step.url, ctx.context, ctx.isAdmin), headers: stepHeaders };
  }

  // Via a connector `url` is the **path** on its base URL; an absolute URL
  // replaces the base only on the same origin (`joinUrl`, ADR 0164). Base, default headers and
  // auth come from the admin-curated descriptor — the secrets are there as `${secret:…}`.
  // Path and step headers are **already resolved** here and therefore travel on unchanged: a
  // second pass would have resolved a `${secret:…}` that got into the path only through a token value (webhook,
  // mail subject, form field).
  const connector = await loadHttpConnector(ctx.appId ?? null, step.httpConnectorId);
  const built = await buildHttpRequest(
    connector.config,
    {
      path: step.prepared ? step.url : resolveTokens(step.url, ctx.context, ctx.isAdmin),
      headers: stepHeaders,
    },
    async (rawValue) =>
      resolveTokens(await resolveSecretRefs(rawValue, ctx.appId), ctx.context, ctx.isAdmin),
    passThrough,
    // The dry run stays offline — it does not fetch a token either (ADR 0435).
    { connectorId: connector.id, ...(ctx.dryRun ? { oauth2: offlineOAuth2 } : {}) }
  );
  // The connector build knows only GET/POST for its own body; method and body come here
  // from the step. URL and headers are taken over (auth wins, as fixed in the build).
  const headers = { ...stepHeaders, ...built.headers };
  const allowHosts = connector.config.allowPrivateHosts;
  secrets.absorb(built.secrets);
  return {
    url: built.url,
    headers,
    ...(allowHosts && allowHosts.length > 0 ? { allowHosts } : {}),
    ...(built.auth ? { auth: built.auth } : {}),
    ...(built.authQuery ? { authQuery: built.authQuery } : {}),
  };
}

/**
 * The **finished-built** request of a step, without sending it (ADR 0443, correction H1): URL,
 * method, all headers — also those that the connector sets only at build (`X-End-User` with
 * `forwardEndUser`, auth, query auth) — and the body. Offline like the dry run: no
 * token fetched (a fetched token would be there as a placeholder). For the cache key of the
 * data source and the display URL — what can determine the response is in it.
 */
export async function gebauteAnfrage(
  step: HttpStepSpec,
  ctx: HttpStepContext
): Promise<{
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
  displayUrl: string;
}> {
  const secrets = new RequestSecrets();
  try {
    const target = await resolveTarget(step, { ...ctx, dryRun: true }, secrets);
    const body =
      step.bodyJson !== undefined
        ? JSON.stringify(
            step.prepared
              ? step.bodyJson
              : resolveJsonTokens(step.bodyJson, ctx.context, ctx.isAdmin)
          )
        : step.body !== undefined
          ? resolveTokens(step.body, ctx.context, ctx.isAdmin)
          : undefined;
    return {
      method: step.method,
      url: target.url,
      headers: target.headers,
      body,
      displayUrl: secrets.displayUrl(target.url),
    };
  } catch (err) {
    throw secrets.redactError(err);
  }
}

/** Append query parameters to a URL (existing ones stay, same-named ones are replaced). */
function withParam(url: string, name: string, value: string | number): string {
  const u = new URL(url);
  u.searchParams.set(name, String(value));
  return u.toString();
}

/**
 * Append the auth as a query parameter to a **follow-up page** (ADR 0437). The URL names
 * the remote side with `link`/`nextUrl`; it replaces the first one completely, and the key hung
 * only on the first — the follow-up page went out without auth. **Never doubled:** if the
 * URL already carries the parameter with the same value, it stays as it is; with a different value or
 * twice, the auth replaces it (it wins, as in the build) — and only it: the remaining query stays
 * literal. Parameter names are case-sensitive (`API_KEY` is a different one). Called only
 * after the origin check: the key goes only to the origin of the first request.
 */
/** The decoded name of a query part (`api%5Fkey=…` → `api_key`); case stays. */
function paramName(teil: string): string {
  const gleich = teil.indexOf('=');
  const n = gleich === -1 ? teil : teil.slice(0, gleich);
  try {
    return decodeURIComponent(n.replace(/\+/g, ' '));
  } catch {
    return n;
  }
}

function mitAnmeldung(url: string, authQuery: Record<string, string> | undefined): string {
  if (!authQuery) return url;
  const u = new URL(url);
  const roh = u.search.slice(1);
  const teile = roh === '' ? [] : roh.split('&');
  const gesetzt = new Set<string>();
  const neu: string[] = [];
  let geaendert = false;
  for (const teil of teile) {
    const name = paramName(teil);
    if (!Object.prototype.hasOwnProperty.call(authQuery, name)) {
      neu.push(teil);
      continue;
    }
    const wert = authQuery[name] ?? '';
    if (gesetzt.has(name)) {
      geaendert = true; // a second occurrence is dropped — never double
      continue;
    }
    gesetzt.add(name);
    const paar = new URLSearchParams([[name, wert]]).toString();
    const alt = new URLSearchParams(teil).get(name);
    if (alt === wert) {
      neu.push(teil);
    } else {
      neu.push(paar);
      geaendert = true;
    }
  }
  for (const [name, wert] of Object.entries(authQuery)) {
    if (gesetzt.has(name)) continue;
    neu.push(new URLSearchParams([[name, wert]]).toString());
    geaendert = true;
  }
  if (!geaendert) return url;
  // Only the auth parameter is written; the remaining query stays character for character as the
  // remote side named it (`$skiptoken` stays `$skiptoken` instead of being re-encoded).
  u.search = `?${neu.join('&')}`;
  return u.toString();
}

/**
 * Value of a response path: for a finished-built operation also keys with a dot (Ä1,
 * `readResponsePath`), for the free step split at the dot as before (ADR 0436).
 */
function antwortPfad(body: unknown, path: string, step: HttpStepSpec): unknown {
  return step.prepared
    ? readResponsePath(body, path)
    : readVarPath(body as Record<string, unknown>, path);
}

/** The elements of a response: the path, otherwise the response itself — either must be an array. */
function itemsOf(raw: unknown, itemsPath: string | undefined): Record<string, unknown>[] {
  if (!Array.isArray(raw)) {
    throw new Error(
      `http_request: paginate expected an array at ${itemsPath ? `'${itemsPath}'` : 'the response root'}`
    );
  }
  return raw as Record<string, unknown>[];
}

/** `rel="next"` from a `Link` header (RFC 8288). */
function nextFromLinkHeader(header: string | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel\s*=\s*"?next"?/i.exec(part.trim());
    if (match?.[1]) return match[1];
  }
  return undefined;
}

/**
 * The next page for `link` and `nextUrl`: here the **remote side dictates** the URL — and
 * the request carries the headers of the step together with the auth of the connector. A redirect
 * trims the headers on origin change (ADR 0170); a **new** request to the
 * named URL did not. So it stays on the origin of the first request, otherwise the
 * step aborts (ADR 0436). Relative URLs apply against the current page.
 */
function naechsteSeite(next: string, current: string, ersteAnfrage: string): string {
  let url: URL;
  try {
    url = new URL(next, current);
  } catch {
    throw new Error('http_request: paginate — the next page address is not a valid address');
  }
  const origin = new URL(ersteAnfrage).origin;
  if (url.origin !== origin) {
    // Origins only (scheme, host, port) — never path or query of the URL, a key can be there.
    // Also http↔https and a redirected host (api.x → www.api.x) are a different origin.
    throw new Error(
      `http_request: paginate — the next page is on ${url.origin}, the first request went to ${origin}; ` +
        'stopped so the credentials of this step stay with their origin. If the service always ' +
        `answers with ${url.origin}, set the base address (or the step URL) to that origin`
    );
  }
  return url.toString();
}

/**
 * Fetch all pages and merge them into **one** rows array.
 *
 * It ends as soon as a page is empty, no continuation value comes anymore or `maxPages`
 * is reached — and the limit reached is **reported**, not concealed: a run that
 * silently hands over only the first 2,000 of 5,000 records is worse than one
 * that fails.
 */
async function runPaginated(
  step: HttpStepSpec,
  target: StepTarget,
  body: string | FormData | undefined,
  versand: Versand,
  secrets: RequestSecrets
): Promise<{ items: Record<string, unknown>[]; pages: number; truncated: boolean }> {
  const p = step.paginate as HttpPaginate;
  const items: Record<string, unknown>[] = [];
  let url = target.url;
  let pages = 0;
  let truncated = false;
  /**
   * `page`/`offset`: the page size (length of the first page, at most `limit`) and the length of the
   * page fetched last (ADR 0443, correction M3). Paging ends only at an **empty** page —
   * a shorter page in the middle of the sequence occurs (Jira `users/search` filters by permissions and advises
   * paging until the empty page), and ending there would silently lose the rest. But if `maxPages` is
   * reached and the **last** page was shorter than the page size, the result is complete —
   * before, a run that had everything failed just because the empty page behind it no longer came.
   */
  let seitengroesse: number | undefined;
  let letzteSeite = -1;

  if (p.limitParam && p.limit !== undefined) url = withParam(url, p.limitParam, p.limit);

  /**
   * Check fetch (second round, reviewer N3): if `maxPages` is reached and the last page is short, that can
   * be the end — or a remote side that filters in the middle of the sequence (pages 3, 2, then 3 again).
   * **One** more request decides: empty ⇒ complete; not empty ⇒ truncated as before
   * (its content is not appended — the limit stays the limit).
   */
  let pruefabruf = false;
  for (;;) {
    if (pages >= p.maxPages && !pruefabruf) {
      const kurzeLetzte =
        (p.mode === 'page' || p.mode === 'offset') &&
        seitengroesse !== undefined &&
        pages > 1 &&
        letzteSeite < seitengroesse;
      // The check fetch is an **additional** fetch with the same method — only for `GET`
      // (final round R5). A `POST` (even a “reading” one) is not sent a further time;
      // then the previous verdict stays: truncated or error.
      if (!kurzeLetzte || String(step.method ?? 'GET').toUpperCase() !== 'GET') {
        truncated = true;
        break;
      }
      pruefabruf = true;
    }
    const stepUrl =
      p.mode === 'page' && pages > 0 && p.pageParam
        ? withParam(url, p.pageParam, (p.startPage ?? 1) + pages)
        : p.mode === 'offset' && pages > 0 && p.offsetParam
          ? withParam(url, p.offsetParam, items.length)
          : url;

    const { res, drosselung } = await senden(
      {
        url: stepUrl,
        method: step.method,
        ...(body !== undefined ? { body } : {}),
        responseAs: 'json',
        ...(target.allowHosts ? { allowHosts: target.allowHosts } : {}),
      },
      target,
      versand
    );
    pages += 1;

    const roh = p.itemsPath ? antwortPfad(res.body, p.itemsPath, step) : res.body;
    // An error response whose body is not a page ends with the message of the remote side — until
    // here without `expectOk` it was only “paginate expected an array”, and the information from the
    // remote side was lost (spike Connectors, finding on existing data).
    if (!res.ok && (step.expectOk || !Array.isArray(roh))) {
      // The message of the remote side travels along — without the secrets, in case it quotes the URL.
      const detail = secrets.redact(
        step.errorPaths ? remoteErrorMessage(res.body, step.errorPaths) : JSON.stringify(res.body)
      );
      // Without `expectOk` the plain text belongs to admins only (ADR 0440 § 3): the message stays neutral, the
      // remote side travels only in the parts. With `expectOk` it stays as for existing data (§ 7).
      const hinweis = drosselHinweis(drosselung, versand);
      throw new HttpStepStatusError(
        res.status,
        detail,
        step.expectOk
          ? `HTTP ${res.status}: ${detail}${hinweis}`
          : `HTTP ${res.status} from the service${hinweis}`,
        step.expectOk
          ? undefined
          : { art: 'http_status', teile: { status: res.status }, gegenstelle: detail },
        hinweis,
        drosselung?.waitMs
      );
    }

    const page = itemsOf(roh, p.itemsPath);
    if (pruefabruf) {
      if (page.length > 0) truncated = true;
      break;
    }
    items.push(...page);
    if (page.length === 0) break;

    // The first page carries no parameter yet with `page`/`offset`; from here on the step counts.
    if (p.mode === 'page' || p.mode === 'offset') {
      if (seitengroesse === undefined) seitengroesse = Math.min(page.length, p.limit ?? Infinity);
      letzteSeite = page.length;
      continue;
    }

    if (p.mode === 'link') {
      const next = nextFromLinkHeader(res.headers['link']);
      if (!next) break;
      url = mitAnmeldung(naechsteSeite(next, stepUrl, target.url), target.authQuery);
      continue;
    }

    if (p.mode === 'nextUrl') {
      if (!p.nextPath) {
        throw new Error(
          "http_request: paginate mode 'nextUrl' needs nextPath (e.g. '@odata.nextLink')"
        );
      }
      // A literal key with a dot (`@odata.nextLink`) is found (ADR 0436).
      const next = readResponsePath(res.body, p.nextPath);
      if (next === undefined || next === null || next === '') break;
      if (typeof next !== 'string') {
        throw new Error(
          `http_request: paginate expected an address at '${p.nextPath}', got ${typeof next}`
        );
      }
      url = mitAnmeldung(naechsteSeite(next, stepUrl, target.url), target.authQuery);
      continue;
    }

    const cursor = antwortPfad(res.body, p.nextPath ?? '', step);
    if (cursor === undefined || cursor === null || cursor === '') break;
    if (!p.cursorParam) throw new Error("http_request: paginate mode 'cursor' needs cursorParam");
    url = withParam(url, p.cursorParam, String(cursor));
  }

  return { items, pages, truncated };
}

type HttpStepResult =
  | HttpRequestResult
  | { would: string; method: string; url: string }
  | { status: number; ok: boolean; body: unknown; pages: number; truncated?: boolean };

/**
 * Executes the dispatch. Throws with `expectOk` on a 4xx/5xx response — the message of the remote side
 * travels along, because it is usually the only usable information about the error.
 *
 * **What leaves the step carries no secret** (ADR 0437): the dry run names the
 * display version of the URL, and every exception — also one coming from further down — is
 * cleaned of the secrets of this request before being rethrown. Otherwise it ends up in the
 * step log of both engines, in the log, and via `dry_run_action`/`get_run_detail` with the
 * language model.
 */
export async function runHttpStep(
  step: HttpStepSpec,
  ctx: HttpStepContext
): Promise<HttpStepResult> {
  const secrets = new RequestSecrets();
  try {
    return await versende(step, ctx, secrets);
  } catch (err) {
    throw secrets.redactError(err);
  }
}

async function versende(
  step: HttpStepSpec,
  ctx: HttpStepContext,
  secrets: RequestSecrets
): Promise<HttpStepResult> {
  const target = await resolveTarget(step, ctx, secrets);

  let body: string | FormData | undefined;
  if (step.prepared && (step.multipart || step.body !== undefined)) {
    throw new Error('http_request: a prepared request carries its body as bodyJson');
  }
  if (step.multipart) {
    // `multipart/form-data`: a file + form fields. Remove Content-Type so that `fetch` sets the
    // boundary itself (for upload APIs, e.g. Core's RAG ingestion).
    const fd = new FormData();
    const { blob, name } = multipartDatei(step.multipart, ctx);
    fd.append(step.multipart.fileField, blob, name);
    for (const [k, v] of Object.entries(step.multipart.fields ?? {})) {
      fd.append(k, resolveTokens(v, ctx.context, ctx.isAdmin));
    }
    delete target.headers['Content-Type'];
    body = fd;
  } else if (step.bodyJson !== undefined) {
    body = JSON.stringify(
      step.prepared ? step.bodyJson : resolveJsonTokens(step.bodyJson, ctx.context, ctx.isAdmin)
    );
    if (target.headers['Content-Type'] === undefined) {
      target.headers['Content-Type'] = 'application/json';
    }
  } else if (step.body !== undefined) {
    body = resolveTokens(step.body, ctx.context, ctx.isAdmin);
  }

  if (ctx.dryRun) {
    // Check the URL without resolving — a dry run stays offline.
    // With the host allowance of the connector — otherwise the dry run of a step whose
    // real run may go into the internal network would fail.
    await assertPublicHttpUrl(target.url, {
      resolveDns: false,
      ...(target.allowHosts ? { allowHosts: target.allowHosts } : {}),
    });
    // The display version: the dry run ends up in the step log and with the assistant.
    return { would: 'http_request', method: step.method, url: secrets.displayUrl(target.url) };
  }

  const versand: Versand = {
    budgetLeftMs: Math.max(0, ctx.retryWaitBudgetMs ?? 0),
    signal: ctx.signal,
  };

  if (step.paginate) {
    const { items, pages, truncated } = await runPaginated(step, target, body, versand, secrets);
    if (truncated && (ctx.preview || ctx.teilBisGrenze)) {
      return { status: 200, ok: true, body: secrets.redactData(items), pages, truncated: true };
    }
    if (truncated) {
      throw new HttpStepMaxPagesError(
        step.paginate.maxPages,
        items.length,
        `http_request: paginate stopped at maxPages=${step.paginate.maxPages} after ${items.length} items — ` +
          'raise the limit or narrow the query (a run that silently hands over a part is worse than one that fails)'
      );
    }
    // Paging has already read its follow-up URLs; only the result is cleaned.
    return { status: 200, ok: true, body: secrets.redactData(items), pages };
  }

  const { res: result, drosselung } = await senden(
    {
      url: target.url,
      method: step.method,
      ...(body !== undefined ? { body } : {}),
      ...(step.responseAs ? { responseAs: step.responseAs } : {}),
      ...(target.allowHosts ? { allowHosts: target.allowHosts } : {}),
    },
    target,
    versand
  );

  if (step.expectOk && !result.ok) {
    const detail = secrets.redact(remoteErrorMessage(result.body, step.errorPaths));
    const hinweis = drosselHinweis(drosselung, versand);
    throw new HttpStepStatusError(
      result.status,
      detail,
      `HTTP ${result.status}: ${detail}${hinweis}`,
      undefined,
      hinweis,
      drosselung?.waitMs
    );
  }
  return bereinigtesErgebnis(result, step, secrets);
}

/**
 * What the step stores as its result (run variables, step log, `get_run_detail`) carries
 * no secret of the request (ADR 0437): response headers (a `Link` header that the remote side builds from
 * the incoming query) and strings in the body are erased — a file envelope
 * (`base64`) stays untouched, except for the file name if it comes from the URL.
 */
function bereinigtesErgebnis(
  result: HttpRequestResult,
  step: HttpStepSpec,
  secrets: RequestSecrets
): HttpRequestResult {
  const headers = secrets.redactData(result.headers);
  if (step.responseAs === 'base64' && result.body && typeof result.body === 'object') {
    const datei = result.body as HttpBinaryBody;
    // Without `Content-Disposition` the file name is the last path segment of the **sending URL** —
    // only this substitute name is erased; a name from the remote side (`Rechnung-2024.pdf`) is not.
    const vonGegenstelle = /filename/i.test(result.headers['content-disposition'] ?? '');
    const body = vonGegenstelle ? datei : { ...datei, filename: secrets.redact(datei.filename) };
    return { ...result, headers, body };
  }
  return { ...result, headers, body: secrets.redactData(result.body) };
}

/** The URL that a step would address — for editor preview and error messages. */
export { joinUrl };
