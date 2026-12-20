import { httpConnectorConfigSchema } from '@morfira/zod-schemas';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { SchrittFehler } from '../schritt-fehler.js';
import { resolveTokens } from '@morfira/token-resolver';
import { guardedFetch, readBodyBytes } from '../http-fetch.js';
import type { GuardedFetchInit } from '../http-fetch.js';
import { resolveSecretRefs } from '../secrets/index.js';
import { buildSystemContextTree } from '../context.js';
import { applyAppVariables } from '../app-variables.js';
import { assertConnectorUsable } from '../connector-grants.js';
import { buildHttpRequest, passThrough, sendWithAuthRenewal } from './build.js';
import type { BuiltHttpRequest, HttpRequestOverlay } from './build.js';
import { OAuth2TokenError } from './oauth2-error.js';
import type { OAuth2Fehler } from './oauth2-error.js';

const TEST_TIMEOUT_MS = 15_000;
const QUERY_TIMEOUT_MS = 20_000;
/** Upper limit for rows from a connector read (protects the agent context from huge responses). */
const MAX_HTTP_ROWS = 200;

/**
 * Read JSON of the remote side — with a **fixed** message if it is not JSON (ADR 0437). The message of
 * `JSON.parse` quotes a window of ten characters of the body; if it cuts into a secret,
 * one half would remain that no pattern finds anymore.
 */
function leseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError(400, 'CONNECTOR_ERROR', 'Upstream did not return valid JSON');
  }
}

/** A loaded HTTP connector: connection metadata (no plaintext secret). */
export interface HttpConnectorRecord {
  id: number;
  /** Owning app — `null` means “global”, i.e. usable by every app (migration 107). */
  appId: number | null;
  name: string;
  config: HttpConnectorConfig;
  isActive: boolean;
}

interface DbHttpConnectorRow {
  id: number;
  app_id: number | null;
  name: string;
  config: unknown;
  is_active: boolean;
}

/**
 * Loads an HTTP connector visible to the app and validates its descriptor (sets defaults,
 * e.g. `auth.kind='none'`). Visible are the app's **own** and the **global** ones
 * (`app_id IS NULL`, migration 107), the latter only with a grant for the app (ADR 0222) — a foreign
 * app connector stays unreachable. `activeOnly` controls
 * whether only active ones are loaded: the `api` data source reads only active ones; the test button tests
 * **also inactive ones** (agent-created drafts before approval).
 */
export async function loadHttpConnector(
  appId: number | null,
  connectorId: number,
  { activeOnly = true }: { activeOnly?: boolean } = {}
): Promise<HttpConnectorRecord> {
  const res = await pool.query<DbHttpConnectorRow>(
    `SELECT id, app_id, name, config, is_active FROM app.application_http_connector
     WHERE id = $1 AND (app_id = $2 OR app_id IS NULL)`,
    [connectorId, appId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'CONNECTOR_NOT_FOUND', `HTTP connector ${connectorId} not found`);
  }
  // A global connector needs the grant of the app (ADR 0222).
  await assertConnectorUsable(appId, 'http', row);
  // Disabled is something other than “does not exist” (final round R4): the admin sees on the
  // page that they have to enable it — with parts for the translated sentence.
  if (activeOnly && !row.is_active) {
    throw new SchrittFehler(
      409,
      'CONNECTOR_INACTIVE',
      `HTTP connector "${row.name}" is switched off — an admin switches it on under Connections → REST API`,
      { art: 'connector_inactive', teile: { connector: row.name } }
    );
  }
  const parsed = httpConnectorConfigSchema.safeParse(row.config);
  if (!parsed.success) {
    // With a reason (final round R4): before, there was only “invalid descriptor”, and a connector that
    // violates a new rule (method overrider in `defaultHeaders`) dropped out without a hint.
    const issue = parsed.error.issues[0];
    const feld = issue?.path.join('.') || 'config';
    throw new SchrittFehler(
      400,
      'CONNECTOR_ERROR',
      `HTTP connector "${row.name}" has an invalid descriptor (${feld}: ${issue?.message ?? 'invalid'}) — open it under Connections → REST API`,
      { art: 'connector_invalid', teile: { connector: row.name, feld } }
    );
  }
  return {
    id: row.id,
    appId: row.app_id,
    name: row.name,
    config: parsed.data,
    isActive: row.is_active,
  };
}

/**
 * In which secret store the `${secret:db:…}` references of this connector are looked up.
 *
 * What matters is the connector's **owner**, not the app that happens to be asking: a global
 * connector resolves against the global secrets. Otherwise its token would depend on which app
 * happens to use it — the same connection would yield a different result per caller.
 */
function secretScope(connector: HttpConnectorRecord): number | undefined {
  return connector.appId ?? undefined;
}

/**
 * The fetch target of a connector: checked as public, with **its** allowlist (F2). The allowlist
 * applies to every hop — a redirect to another private host stays blocked, because
 * that host is not on the list (ADR 0039/0170).
 */
function connectorTarget(connector: HttpConnectorRecord) {
  return { kind: 'public' as const, allowHosts: connector.config.allowPrivateHosts };
}

/**
 * Send a built connector request — over the one fetch path (ADR 0170) and with the one
 * retry after a 401 if the auth carries a fetched token (ADR 0435).
 * `extraHeaders` are set by the caller **after** the built ones (e.g. the `Content-Type` of an upload).
 */
async function sendViaConnector(
  req: BuiltHttpRequest,
  init: Omit<GuardedFetchInit, 'headers'>,
  connector: HttpConnectorRecord,
  extraHeaders: Record<string, string> = {}
): Promise<{ response: Response; url: string }> {
  const out = await sendWithAuthRenewal(
    req,
    async (headers) => {
      const r = await guardedFetch(
        req.url,
        { ...init, headers: { ...headers, ...extraHeaders } },
        connectorTarget(connector)
      );
      return { ...r, status: r.response.status };
    },
    async (r) => {
      await r.response.body?.cancel();
    }
  );
  return { response: out.response, url: out.url };
}

/**
 * Result of the test button. `stage` says **where** it fails: `token` — already the token fetch at the
 * token URL failed (`status` is then its HTTP status, 0 = no response), `request` — the
 * interface itself was asked.
 */
export interface HttpConnectorTestResult {
  ok: boolean;
  status: number;
  stage: 'token' | 'request';
  /** English version for log and assistant; the UI builds its sentence from `token`. */
  message?: string;
  /** Only for `stage: 'token'`: the parts of the message (kind, host, status, code of the remote side …). */
  token?: OAuth2Fehler;
}

/**
 * Verifies an HTTP connector via its declared `test` request. Builds the effective request
 * (base URL + auth), checks it with the SSRF guard and fires it with a timeout. Result: the
 * HTTP status + whether it meets the expectation (`expectStatus`, otherwise 2xx). Secrets **and** `${app.X}`
 * tokens are resolved (F3): so a tokenized base URL — as a
 * portable bundle uses it (`${app.core_base_url}`) — can also be checked via the test button. No request ⇒
 * system ContextTree + app variables.
 */
export async function testHttpConnector(
  appId: number | null,
  connectorId: number,
  opts?: { username?: string; isAdmin?: boolean }
): Promise<HttpConnectorTestResult> {
  const connector = await loadHttpConnector(appId, connectorId, { activeOnly: false });
  const test = connector.config.test ?? {};
  const overlay: HttpRequestOverlay = {};
  if (test.path !== undefined) overlay.path = test.path;
  if (test.method !== undefined) overlay.method = test.method;

  const isAdmin = opts?.isAdmin ?? true;
  const context = buildSystemContextTree({
    appId: appId ?? 0,
    username: opts?.username ?? 'system',
    isAdmin,
  });
  // A global connector has no app variables — and a global test runs without an app.
  if (appId !== null) await applyAppVariables(context, appId);
  const resolve = async (raw: string): Promise<string> =>
    resolveTokens(await resolveSecretRefs(raw, secretScope(connector)), context, isAdmin);
  let req: BuiltHttpRequest;
  try {
    // Freshly fetched, not from memory: the test should show the state of the remote side now.
    req = await buildHttpRequest(connector.config, overlay, resolve, resolve, {
      connectorId: connector.id,
      freshToken: true,
    });
  } catch (err) {
    // Already the token fetch failed (ADR 0435) — the interface was never asked. Its own
    // stage, so that the human does not look in the wrong place.
    if (err instanceof OAuth2TokenError) {
      return {
        ok: false,
        status: err.tokenStatus,
        stage: 'token',
        message: err.message,
        token: err.info,
      };
    }
    throw err;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    // Over the one fetch path (ADR 0170): guard per hop, no credentials to foreign origins.
    const { response: res } = await sendViaConnector(
      req,
      { method: req.method, body: req.body, signal: controller.signal },
      connector
    );
    // The test asks only for the status — nobody reads the body, so it is not accepted either.
    await res.body?.cancel();
    const ok = test.expectStatus !== undefined ? res.status === test.expectStatus : res.ok;
    return { ok, status: res.status, stage: 'request' };
  } catch (errRoh) {
    // Continue without the secrets of the request (ADR 0437): the message reaches the UI,
    // assistant (`test_http_connector`) and log.
    const err = req.secrets.redactError(errRoh);
    // The renewal after a 401 also fetches a token — if it fails, it is the token stage.
    if (err instanceof OAuth2TokenError) {
      return {
        ok: false,
        status: err.tokenStatus,
        stage: 'token',
        message: err.message,
        token: err.info,
      };
    }
    if (controller.signal.aborted) {
      throw new AppError(400, 'CONNECTOR_ERROR', 'HTTP connector test timed out');
    }
    if (err instanceof AppError) throw err;
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'HTTP connector test failed'
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes a **read-only GET** via an (active) HTTP connector — the basis for the
 * MCP read bridge (N2): connection/auth/base URL come from the connector descriptor, the caller
 * gives only a relative `path` + optional `query` parameters. Response as rows (JSON array → rows,
 * an object → one row), optionally pulled out of an envelope via `rootPath` (like the `api` data source);
 * limited to `MAX_HTTP_ROWS`. SSRF guard + timeout. Always GET — no write path.
 */
export async function queryHttpConnector(
  appId: number,
  connectorId: number,
  opts: { path?: string; query?: Record<string, string>; rootPath?: string } = {}
): Promise<unknown[]> {
  const connector = await loadHttpConnector(appId, connectorId, { activeOnly: true });
  const overlay: HttpRequestOverlay = { method: 'GET' };
  if (opts.path !== undefined) overlay.path = opts.path;
  if (opts.query !== undefined) overlay.query = opts.query;

  // Path and headers come from the caller — resolve secrets only in the descriptor (ADR 0164).
  const req = await buildHttpRequest(
    connector.config,
    overlay,
    (raw) => resolveSecretRefs(raw, secretScope(connector)),
    passThrough,
    { connectorId: connector.id }
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);
  try {
    const { response: res, url } = await sendViaConnector(
      req,
      { method: 'GET', signal: controller.signal },
      connector
    );
    if (!res.ok) {
      await res.body?.cancel();
      throw new AppError(400, 'CONNECTOR_ERROR', `HTTP connector returned HTTP ${res.status}`);
    }
    let parsed = leseJson((await readBodyBytes(res, url)).toString('utf8'));
    if (opts.rootPath) {
      for (const seg of opts.rootPath.split('.')) {
        parsed =
          parsed && typeof parsed === 'object'
            ? (parsed as Record<string, unknown>)[seg]
            : undefined;
      }
    }
    const rows = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? [parsed]
        : [];
    // A reflected secret of the request is no payload (ADR 0437).
    return req.secrets.redactData(rows.slice(0, MAX_HTTP_ROWS));
  } catch (errRoh) {
    // Continue without the secrets of the request (ADR 0437) — the message goes to the MCP agent.
    const err = req.secrets.redactError(errRoh);
    if (controller.signal.aborted) {
      throw new AppError(400, 'CONNECTOR_ERROR', 'HTTP connector query timed out');
    }
    if (err instanceof AppError) throw err;
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'HTTP connector query failed'
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Upper limit for a byte fetch: the same limit as an attachment in Core (25 MB). */
const MAX_CONNECTOR_BYTES = 25 * 1024 * 1024;

/** A connector fetch that returns **bytes** instead of JSON (images, PDFs). */
export interface ConnectorBytes {
  bytes: Buffer;
  mimeType: string;
}

/**
 * Fetch bytes via an HTTP connector — the byte sibling of `queryHttpConnector`.
 *
 * Why at all: an `<img src>` cannot send an `Authorization` header, and the Core key
 * must never reach a browser anyway. So the server fetches the bytes itself and passes them
 * on. Via the connector instead of a fixed URL, so that base URL and secret stay
 * where they belong (ADR 0039) — no second path to Core alongside.
 *
 * `path` is formed **server-side**, never taken from a request: a client-controlled
 * path would turn this into an open proxy to everything this API can do.
 *
 * `extraHeaders` carries the end-user identity (ADR-018) — without it Core would see only public
 * documents, and a private attachment would be unreachable for its own author.
 */
export async function fetchHttpConnectorBytes(
  appId: number,
  connectorId: number,
  path: string,
  extraHeaders: Record<string, string> = {}
): Promise<ConnectorBytes> {
  const connector = await loadHttpConnector(appId, connectorId, { activeOnly: true });
  const overlay: HttpRequestOverlay = { method: 'GET', path, headers: extraHeaders };
  // Path and headers come from the caller — resolve secrets only in the descriptor (ADR 0164).
  const req = await buildHttpRequest(
    connector.config,
    overlay,
    (raw) => resolveSecretRefs(raw, secretScope(connector)),
    passThrough,
    { connectorId: connector.id }
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);
  try {
    const { response: res, url } = await sendViaConnector(
      req,
      { method: 'GET', signal: controller.signal },
      connector
    );
    if (!res.ok) {
      await res.body?.cancel();
      // Pass the status through, do not smooth it over: a 404 from Core is a 404, and a 403 due to
      // missing permission must not appear as a “connection error”.
      throw new AppError(
        res.status === 404 ? 404 : 400,
        res.status === 404 ? 'NOT_FOUND' : 'CONNECTOR_ERROR',
        `Upstream returned HTTP ${res.status}`
      );
    }
    // Streaming with a limit (ADR 0170): `arrayBuffer()` accepted everything first and checked afterwards.
    let buffer: Buffer;
    try {
      buffer = await readBodyBytes(res, url, MAX_CONNECTOR_BYTES);
    } catch (err) {
      if (!(err instanceof AppError) || controller.signal.aborted) throw err;
      throw new AppError(413, 'TOO_LARGE', 'Upstream response exceeds the size limit');
    }
    return {
      bytes: buffer,
      mimeType: (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0]!,
    };
  } catch (errRoh) {
    const err = req.secrets.redactError(errRoh); // ADR 0437
    if (controller.signal.aborted) {
      throw new AppError(400, 'CONNECTOR_ERROR', 'HTTP connector request timed out');
    }
    if (err instanceof AppError) throw err;
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'HTTP connector request failed'
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * **Send** bytes via a connector and return its JSON response — the opposite direction of
 * `fetchHttpConnectorBytes` (ADR 0226: attach a file to a Core note).
 *
 * The same rules as for reading: path and query are formed by the **server**, never the request
 * (otherwise an open proxy to every POST the remote side knows); base URL and secret stay on the
 * connector (ADR 0039); `extraHeaders` carries the end-user identity, so that the remote side checks
 * the write permission like for any other access. An error of the remote side travels on with its
 * status (413 stays 413, 415 stays 415) — the UI should be able to say why.
 */
export async function postHttpConnectorBytes(
  appId: number,
  connectorId: number,
  path: string,
  query: Record<string, string>,
  bytes: Uint8Array,
  mimeType: string,
  extraHeaders: Record<string, string> = {}
): Promise<unknown> {
  const connector = await loadHttpConnector(appId, connectorId, { activeOnly: true });
  const overlay: HttpRequestOverlay = { method: 'POST', path, query, headers: extraHeaders };
  const req = await buildHttpRequest(
    connector.config,
    overlay,
    (raw) => resolveSecretRefs(raw, secretScope(connector)),
    passThrough,
    { connectorId: connector.id }
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);
  try {
    // Raw bytes can be sent again unchanged after a 401.
    const { response: res, url } = await sendViaConnector(
      req,
      { method: 'POST', body: bytes, signal: controller.signal },
      connector,
      { 'Content-Type': mimeType }
    );
    const text = (await readBodyBytes(res, url)).toString('utf8');
    if (!res.ok) {
      let message = `Upstream returned HTTP ${res.status}`;
      try {
        const body = JSON.parse(text) as { message?: unknown };
        if (typeof body.message === 'string') message = body.message;
      } catch {
        // Not JSON — the status line suffices as information.
      }
      if (res.status === 404) throw new AppError(404, 'NOT_FOUND', message);
      if (res.status === 413) throw new AppError(413, 'TOO_LARGE', message);
      if (res.status === 415) throw new AppError(415, 'BAD_MIME', message);
      // The throttling of the remote side is not an error of the caller: whoever uploads in pieces (import
      // of a vault, ADR 0503) waits on a 429 and sends the same piece again.
      if (res.status === 429) throw new AppError(429, 'RATE_LIMITED', message);
      throw new AppError(400, 'CONNECTOR_ERROR', message);
    }
    return text ? req.secrets.redactData(leseJson(text)) : null;
  } catch (errRoh) {
    const err = req.secrets.redactError(errRoh); // ADR 0437
    if (controller.signal.aborted) {
      throw new AppError(400, 'CONNECTOR_ERROR', 'HTTP connector request timed out');
    }
    if (err instanceof AppError) throw err;
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'HTTP connector request failed'
    );
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch JSON via a connector — like `queryHttpConnector`, but without row normalization. */
export async function fetchHttpConnectorJson(
  appId: number,
  connectorId: number,
  path: string,
  extraHeaders: Record<string, string> = {}
): Promise<unknown> {
  const { status, data, json } = await requestHttpConnectorJson(appId, connectorId, {
    path,
    headers: extraHeaders,
  });
  if (status < 200 || status >= 300) {
    throw new AppError(
      status === 404 ? 404 : 400,
      status === 404 ? 'NOT_FOUND' : 'CONNECTOR_ERROR',
      `Upstream returned HTTP ${status}`
    );
  }
  if (!json) throw new AppError(400, 'CONNECTOR_ERROR', 'Upstream did not return JSON');
  return data;
}

/**
 * A JSON request via a connector, **with** the response also in the error case: `status` and the
 * parsed body (`json: false` and `null` if it is not JSON). For callers that address their own service
 * and want to pass on its error code (Knowledge check run, ADR 0347) — the body
 * of a foreign API, on the other hand, does not belong unchecked in front of a user, so
 * `fetchHttpConnectorJson` continues to throw only the status. A network or timeout error is an `AppError`.
 */
export async function requestHttpConnectorJson(
  appId: number,
  connectorId: number,
  request: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    path: string;
    body?: unknown;
    headers?: Record<string, string>;
  }
): Promise<{ status: number; data: unknown; json: boolean }> {
  const connector = await loadHttpConnector(appId, connectorId, { activeOnly: true });
  const method = request.method ?? 'GET';
  // The connector build knows only GET and POST (ADR 0039). URL, headers and auth are the same for
  // PUT and DELETE — PUT is built like POST (with a body), DELETE like GET, sent with
  // the real method; the `http_request` step does the same (`http-step.ts`). Needed by the
  // notebook (ADR 0380), which saves and deletes via Core's note API.
  const overlay: HttpRequestOverlay = {
    method: method === 'POST' || method === 'PUT' ? 'POST' : 'GET',
    path: request.path,
    headers: request.headers ?? {},
    ...(request.body !== undefined ? { body: request.body } : {}),
  };
  // Path, body and headers come from the caller — resolve secrets only in the descriptor
  // (ADR 0164); `passThrough` leaves a `${…}` in a note text alone.
  const req = await buildHttpRequest(
    connector.config,
    overlay,
    (raw) => resolveSecretRefs(raw, secretScope(connector)),
    passThrough,
    { connectorId: connector.id }
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUERY_TIMEOUT_MS);
  try {
    const { response: res, url } = await sendViaConnector(
      req,
      {
        method,
        ...(req.body !== undefined ? { body: req.body } : {}),
        signal: controller.signal,
      },
      connector
    );
    const text = (await readBodyBytes(res, url)).toString('utf8');
    try {
      return {
        status: res.status,
        data: req.secrets.redactData(JSON.parse(text) as unknown),
        json: true,
      };
    } catch {
      return { status: res.status, data: null, json: false };
    }
  } catch (errRoh) {
    const err = req.secrets.redactError(errRoh); // ADR 0437
    if (controller.signal.aborted) {
      throw new AppError(400, 'CONNECTOR_ERROR', 'HTTP connector request timed out');
    }
    if (err instanceof AppError) throw err;
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'HTTP connector request failed'
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Find a connector by its **name** (bundles know names, not IDs). Searches first in the
 * app, then among the global ones — an app connector of the same name wins, so that an import does not
 * suddenly attach to a central connection that it did not mean.
 */
export async function connectorIdByName(appId: number, name: string): Promise<number> {
  const res = await pool.query<{ id: number }>(
    `SELECT id FROM app.application_http_connector
     WHERE name = $2 AND (app_id = $1 OR app_id IS NULL)
     ORDER BY (app_id IS NULL) LIMIT 1`,
    [appId, name]
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'CONNECTOR_NOT_FOUND', `No HTTP connector named '${name}'`);
  return row.id;
}
