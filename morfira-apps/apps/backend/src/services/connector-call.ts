import type { ContextTree } from '@morfira/types';
import type { ConnectorOperation, ConnectorOperationParam } from '@morfira/zod-schemas';
import { findConnectorOperation, stufenGrund } from '@morfira/zod-schemas';
import { resolveSingleTokenValue, resolveTokens } from '@morfira/token-resolver';

import {
  HttpStepMaxPagesError,
  HttpStepStatusError,
  runHttpStep,
  type HttpStepSpec,
} from './http-step.js';
import { loadHttpConnector } from './http-connectors/service.js';
import { OAuth2TokenError, OAUTH2_NICHT_ADMIN_MELDUNG } from './http-connectors/oauth2-error.js';
import {
  FEHLT,
  buildOperationRequest,
  operationValues,
  wertFehler,
  type OperationRequest,
} from './http-connectors/operation.js';
import { readResponsePath } from './var-path.js';
import { buildSystemContextTree } from './context.js';
import { nurLesendeOperationen } from './records/daten-lauf.js';
import {
  protokolliereAufruf,
  zaehleQuellenAbruf,
  type AufrufEintrag,
  type AufrufHerkunft,
  type ErgebnisArt,
} from './http-connectors/aufruf-protokoll.js';
import {
  SchrittFehler,
  fehlerFuer,
  schrittFehlerInfo,
  type SchrittFehlerInfo,
} from './schritt-fehler.js';

/**
 * The kind of a failed call for the call statistics — a message with a key (`art: 'meldung'`,
 * ADR 0591) is no kind of its own there; it counts like any other failure.
 */
function aufrufFehlerArt(err: unknown): string | undefined {
  const art = schrittFehlerInfo(err)?.art;
  return art === 'meldung' ? undefined : art;
}

/**
 * The `connector_call` step (ADR 0440) — **one** implementation for action and workflow.
 *
 * It reads the operation on the connector, inserts the step's values by its rules
 * (`operation.ts`) and sends the finished request through `runHttpStep` — the same dispatch as
 * `http_request`. So protection against internal targets, size limit, hop check, login including
 * OAuth2 renewal, `Retry-After`, secret scrubbing and approval apply unchanged; there is no second
 * fetch implementation.
 *
 * Its own errors are thrown as `SchrittFehler` (kind + parts, the remote system's message kept apart):
 * the engines store the parts next to the text, and whoever shows a run to a non-admin leaves out
 * the remote system's message (`schritt-fehler.ts`).
 */

/** What a `connector_call` step of both unions carries. */
export interface ConnectorCallSpec {
  httpConnectorId?: number | undefined;
  operation: string;
  params?: Record<string, string> | undefined;
}

export interface ConnectorCallContext {
  context: ContextTree;
  isAdmin: boolean;
  /** App for connector and secrets — without it only the instance-wide ones (like `http_request`). */
  appId?: number | undefined;
  signal?: AbortSignal | undefined;
  dryRun?: boolean | undefined;
  retryWaitBudgetMs?: number | undefined;
  /** Test run from the administration: paging ends at `maxPages` without failing (preview). */
  preview?: boolean | undefined;
  /** Query trigger (ADR 0445): paging ends at `maxPages` with `truncated`, without failing. */
  teilBisGrenze?: boolean | undefined;
  /**
   * Where the call comes from — for the log of connector calls (ADR 0446). Without a value, a
   * step. `false`: the caller logs itself (polling on a timer, ADR 0445 — its own log,
   * not twice). A test run without sending (`dryRun`) is never in the log.
   */
  protokoll?: AufrufHerkunft | false | undefined;
  /**
   * Values that apply **literally** instead of as a token template (ADR 0446): those of an agent via
   * the read tool. A `${…}` in them stays text. With them, `params` is empty.
   */
  woertlich?: Record<string, unknown> | undefined;
}

export interface ConnectorCallResult {
  /** For the step log: status, operation, row count — no payload. */
  output: Record<string, unknown>;
  /** For `resultKey`: the rows (with `resultPath`), the header value (`resultHeader`), otherwise the body. */
  value: unknown;
  /**
   * The whole (scrubbed) body of a response without paging — only for readers that need another field
   * besides the rows (total count for a data source's server paging, ADR 0443). The step does not
   * store it.
   */
  body?: unknown;
}

/**
 * The value a step gives for a parameter — or `FEHLT`. A template that is exactly one token
 * returns the value with its type (Ä7). Empty (even just spaces), a token that does not resolve
 * (rule 15i leaves it in place), or `null` counts as **not specified** (Ä6) — the placeholder
 * text never travels to the remote system.
 */
export function stepParamValue(
  template: string | undefined,
  context: ContextTree,
  isAdmin: boolean
): unknown {
  if (template === undefined || template.trim() === '') return FEHLT;
  const roh = resolveSingleTokenValue(template, context, isAdmin);
  if (roh !== undefined) return typeof roh === 'string' && roh.trim() === '' ? FEHLT : roh;
  const tokens = [...template.matchAll(/\$\{[^}]+\}/g)].map((m) => m[0]);
  for (const token of tokens) {
    if (resolveTokens(token, context, isAdmin) === token) return FEHLT;
  }
  const text = resolveTokens(template, context, isAdmin);
  return text.trim() === '' ? FEHLT : text;
}

/** The operation `key` of the connector — or an error that names both. */
export function requireOperation(
  connector: { name: string; config: { operations?: ConnectorOperation[] | undefined } },
  key: string
): ConnectorOperation {
  const op = findConnectorOperation(connector.config, key);
  if (!op) {
    throw new SchrittFehler(
      400,
      'VALIDATION_ERROR',
      `connector_call: connector "${connector.name}" has no operation "${key}"`,
      { art: 'connector_no_operation', teile: { connector: connector.name, operation: key } }
    );
  }
  return op;
}

/**
 * The finished request for a step's values. A value for a parameter that the operation does not
 * (any longer) know or that is fixed is an **error** — silently dropping it would mean simply not
 * sending a renamed entry (review M4).
 */
export function requestForStep(
  op: ConnectorOperation,
  params: Record<string, string> | undefined,
  context: ContextTree,
  isAdmin: boolean,
  /**
   * A value that is **not** read as a template — the query trigger's marker (ADR 0445),
   * which comes from the remote system. It counts as specified and keeps its text.
   */
  wert: { param: string; wert: string } | null = null
): OperationRequest {
  pruefeSchluessel(op, [...Object.keys(params ?? {}), ...(wert ? [wert.param] : [])]);
  const values = operationValues(op, (p: ConnectorOperationParam) =>
    wert && p.key === wert.param ? wert.wert : stepParamValue(params?.[p.key], context, isAdmin)
  );
  return buildOperationRequest(op, values);
}

/** A value for a parameter that the operation does not know or fixes is an error. */
function pruefeSchluessel(op: ConnectorOperation, keys: string[]): void {
  const bekannt = new Map(op.params.map((p) => [p.key, p]));
  for (const key of keys) {
    const p = bekannt.get(key);
    if (!p || p.fixed) throw wertFehler(op, key, 'param_unknown');
  }
}

/**
 * The same request from **literal** values (ADR 0446) — for an agent's read tool. No value is read
 * as a template: a `${app.…}` or `${secret:…}` travels as text, as the agent wrote it. Empty (even
 * just spaces) or `null` means "not specified", as in the step.
 */
export function requestForValues(
  op: ConnectorOperation,
  werte: Record<string, unknown>
): OperationRequest {
  pruefeSchluessel(op, Object.keys(werte));
  const values = operationValues(op, (p: ConnectorOperationParam) => {
    const w = werte[p.key];
    if (w === undefined || w === null) return FEHLT;
    if (typeof w === 'string' && w.trim() === '') return FEHLT;
    return w;
  });
  return buildOperationRequest(op, values);
}

/** The rows at the result path — an array, otherwise an error that names the path. */
function zeilen(body: unknown, resultPath: string, op: ConnectorOperation): unknown[] {
  const roh = readResponsePath(body, resultPath);
  if (!Array.isArray(roh)) {
    throw new SchrittFehler(
      502,
      'CONNECTOR_ERROR',
      `connector_call ${op.key}: expected rows (an array) at '${resultPath}' in the response`,
      { art: 'connector_rows_expected', teile: { operation: op.key, path: resultPath } }
    );
  }
  return roh;
}

/**
 * Runs the operation. A response outside 2xx is always an error (`expectOk`); what is thrown is a
 * `SchrittFehler` with the remote system's message (`errorPaths`, Ä3) kept **apart** in
 * `gegenstelle`. Who sees the plain text is decided by the exit (engine, run route) at this field:
 * admins yes, everyone else no — like the `api` source (ADR 0112) and the token fetch (ADR 0435).
 */
export async function runConnectorCall(
  step: ConnectorCallSpec,
  ctx: ConnectorCallContext
): Promise<ConnectorCallResult> {
  if (step.httpConnectorId === undefined) {
    throw new SchrittFehler(
      400,
      'VALIDATION_ERROR',
      'connector_call: no connector set (was it missing when the app was imported or restored?)',
      { art: 'connector_no_connector', teile: { operation: step.operation } }
    );
  }
  const connector = await loadHttpConnector(ctx.appId ?? null, step.httpConnectorId);
  const op = requireOperation(connector, step.operation);
  pruefeAufsichtsGrenze(connector, op, ctx);
  return runOperation(connector, op, step.params, ctx);
}

/**
 * The "read-only operations" boundary (ADR 0446): if the action runs without consent because its
 * operations only read when evaluated, the step decides **at the moment of sending** once more —
 * with the same function and the connector as it is loaded now. Nothing goes out if the
 * operation meanwhile writes, deletes or no longer calls via `GET`.
 */
function pruefeAufsichtsGrenze(
  connector: {
    name: string;
    isActive: boolean;
    id: number;
    config: { defaultHeaders?: Record<string, string> | undefined; baseUrl: string };
  },
  op: ConnectorOperation,
  ctx: Pick<ConnectorCallContext, 'appId' | 'dryRun'>
): void {
  if (!nurLesendeOperationen()) return;
  const grund = stufenGrund({
    isActive: connector.isActive,
    operation: op,
    defaultHeaders: connector.config.defaultHeaders,
    baseUrl: connector.config.baseUrl,
  });
  if (grund === null) return;
  // The rejected attempt is in the log — nothing was sent.
  if (!ctx.dryRun) {
    protokolliereAufruf({
      appId: ctx.appId ?? null,
      connectorId: connector.id,
      connector: connector.name,
      operation: op.key,
      wirkung: op.effect,
      methode: op.method,
      herkunft: SCHRITT,
      ergebnis: 'abgewiesen',
      fehlerArt: 'connector_not_read',
      dauerMs: 0,
    });
  }
  throw new SchrittFehler(
    409,
    'CONFLICT',
    `connector_call ${connector.name}/${op.key}: the operation no longer only reads (${grund}) — ` +
      'this action ran without a human confirmation, so nothing was sent',
    { art: 'connector_not_read', teile: { connector: connector.name, operation: op.key, grund } }
  );
}

/**
 * Run an operation of a loaded connector — the core of step and test run. The operation comes from
 * the caller: in the step from the stored descriptor, in the administration's test run from the
 * editor (not yet saved, but checked).
 */
export async function runOperation(
  connector: { id: number; name: string },
  op: ConnectorOperation,
  params: Record<string, string> | undefined,
  ctx: ConnectorCallContext
): Promise<ConnectorCallResult> {
  const req = ctx.woertlich
    ? requestForValues(op, ctx.woertlich)
    : requestForStep(op, params, ctx.context, ctx.isAdmin);
  return sendOperationRequest(connector, op, req, ctx);
}

/**
 * The dispatch description of a built operation — **one** place for step, test run and data source
 * (ADR 0443). The data source's cache key is also derived from it (`gebauteAnfrage`), so that key
 * and dispatch never drift apart.
 */
export function operationSpec(
  connector: { id: number },
  op: ConnectorOperation,
  req: OperationRequest
): HttpStepSpec {
  return {
    method: req.method,
    url: req.url,
    headers: req.headers,
    ...(req.bodyJson !== undefined ? { bodyJson: req.bodyJson } : {}),
    httpConnectorId: connector.id,
    prepared: true,
    expectOk: true,
    ...(op.errorPaths ? { errorPaths: op.errorPaths } : {}),
    ...(op.paginate
      ? {
          paginate: {
            ...op.paginate,
            ...(op.resultPath ? { itemsPath: op.resultPath } : {}),
          },
        }
      : { responseAs: 'json' as const }),
  };
}

/**
 * Send an operation's **fully built** request and read its result — the second part of
 * `runOperation`, shared with the `api` data source (ADR 0443): it builds the request through the
 * same function (`requestForStep`) and sends through this path — there is no second operation build
 * and no second dispatch. Errors as in the step: `SchrittFehler` with a neutral message, the
 * remote system's text only in the parts.
 */
export async function sendOperationRequest(
  connector: { id: number; name: string },
  op: ConnectorOperation,
  req: OperationRequest,
  ctx: ConnectorCallContext
): Promise<ConnectorCallResult> {
  const spec = operationSpec(connector, op, req);

  // What went out is in the log (ADR 0446) — from here on, because a request that already failed
  // while being built never left the house. A test run without sending is never in it.
  const herkunft = ctx.dryRun || ctx.protokoll === false ? null : (ctx.protokoll ?? SCHRITT);
  const beginn = Date.now();
  const festhalten = (
    ausgang: Pick<AufrufEintrag, 'ergebnis' | 'status' | 'fehlerArt' | 'zeilen' | 'seiten'> & {
      ergebnisArt?: ErgebnisArt;
    }
  ) => {
    if (!herkunft) return;
    const eintrag = {
      appId: ctx.appId ?? null,
      connectorId: connector.id,
      connector: connector.name,
      operation: op.key,
      wirkung: op.effect,
      methode: op.method,
      dauerMs: Date.now() - beginn,
      ...ausgang,
    };
    // A data source calls on every page view — bundled per minute instead of per fetch (ADR 0446 § 5).
    if (herkunft.quelle === 'datenquelle') zaehleQuellenAbruf(eintrag);
    else protokolliereAufruf({ ...eintrag, herkunft });
  };

  let result: Awaited<ReturnType<typeof runHttpStep>>;
  try {
    result = await runHttpStep(spec, {
      context: ctx.context,
      isAdmin: ctx.isAdmin,
      appId: ctx.appId,
      signal: ctx.signal,
      dryRun: ctx.dryRun,
      retryWaitBudgetMs: ctx.retryWaitBudgetMs,
      ...(ctx.preview ? { preview: true } : {}),
      ...(ctx.teilBisGrenze ? { teilBisGrenze: true } : {}),
    });
  } catch (err) {
    const fehler = connectorFehler(err, connector, op);
    festhalten({
      ergebnis: 'fehler',
      ...(err instanceof HttpStepStatusError ? { status: err.status } : {}),
      fehlerArt: aufrufFehlerArt(fehler) ?? 'connector_failed',
    });
    throw fehler;
  }

  if ('would' in result) {
    // Test run: nothing sent. With a result path an empty row list lies under `resultKey`,
    // so that a following step (`for_each`, `transform`) does not fail on the shape in the test run.
    const output = {
      would: 'connector_call',
      connector: connector.name,
      operation: op.key,
      effect: op.effect,
      method: result.method,
      url: result.url,
    };
    return { output, value: op.resultPath !== undefined || op.paginate ? [] : output };
  }

  const status = result.status;
  let ergebnis: ConnectorCallResult;
  try {
    ergebnis = auswerten(result, op);
  } catch (err) {
    // The response came but did not fit (no rows at the result path).
    festhalten({ ergebnis: 'fehler', status, fehlerArt: aufrufFehlerArt(err) });
    throw err;
  }
  const out = ergebnis.output as { rows?: number; pages?: number; header?: string };
  festhalten({
    ergebnis: 'ok',
    status,
    ...(typeof out.rows === 'number' ? { zeilen: out.rows } : {}),
    ...(typeof out.pages === 'number' ? { seiten: out.pages } : {}),
    ergebnisArt:
      typeof out.rows === 'number'
        ? 'zeilen'
        : out.header !== undefined
          ? 'kopfzeile'
          : ergebnis.value === undefined || ergebnis.value === null || ergebnis.value === ''
            ? 'leer'
            : 'koerper',
  });
  return ergebnis;
}

/** Without a value, a call is a step (action, workflow). */
const SCHRITT: AufrufHerkunft = { quelle: 'schritt' };

/** The sent response into result and step log — rows, header or body. */
function auswerten(
  result: Exclude<Awaited<ReturnType<typeof runHttpStep>>, { would: unknown }>,
  op: ConnectorOperation
): ConnectorCallResult {
  const basis = { status: result.status, operation: op.key, effect: op.effect };
  if ('pages' in result) {
    const rows = result.body as unknown[];
    return {
      output: {
        ...basis,
        rows: rows.length,
        pages: result.pages,
        ...('truncated' in result && result.truncated ? { truncated: true } : {}),
      },
      value: rows,
    };
  }

  if (op.resultPath !== undefined) {
    const rows = zeilen(result.body, op.resultPath, op);
    return { output: { ...basis, rows: rows.length }, value: rows, body: result.body };
  }
  if (op.resultHeader !== undefined) {
    // After a `201` without a body, the identifier is often only in `Location` (K10).
    const wert = 'headers' in result ? result.headers[op.resultHeader] : undefined;
    return {
      output: { ...basis, header: op.resultHeader },
      value:
        wert === undefined
          ? null
          : op.resultHeaderPart === 'lastSegment'
            ? letzterAbschnitt(wert)
            : wert,
    };
  }
  return { output: basis, value: result.body, body: result.body };
}

/**
 * A dispatch error as `SchrittFehler` with a **neutral** message (ADR 0440 § 3): status, paging
 * limit, token fetch. The remote system's text is only in the parts. Shared by step,
 * test run and query trigger (ADR 0445, which fetches its pages itself); everything else passes
 * through unchanged.
 */
export function connectorFehler(
  err: unknown,
  connector: { name: string },
  op: Pick<ConnectorOperation, 'key'>
): unknown {
  const wo = `connector_call ${connector.name}/${op.key}`;
  if (err instanceof HttpStepStatusError) {
    const info: SchrittFehlerInfo = {
      art: 'connector_status',
      teile: {
        connector: connector.name,
        operation: op.key,
        status: err.status,
        // Requested pause (Retry-After) that was not waited out — only a number, no text.
        ...(err.warteMs !== undefined ? { retryAfterS: Math.ceil(err.warteMs / 1000) } : {}),
      },
      ...(err.detail ? { gegenstelle: err.detail } : {}),
    };
    // Neutral (ADR 0440 § 3): the remote system's text is never in the message — whoever passes it
    // on (`try`, `for_each … collect`) only passes on connector, operation and status.
    return new SchrittFehler(
      502,
      'CONNECTOR_ERROR',
      `${wo}: the service answered HTTP ${err.status}${err.hinweis}`,
      info
    );
  }
  if (err instanceof HttpStepMaxPagesError) {
    return new SchrittFehler(502, 'CONNECTOR_ERROR', `${wo}: ${err.message}`, {
      art: 'connector_max_pages',
      teile: { connector: connector.name, operation: op.key, maxPages: err.maxPages },
    });
  }
  // A failed token fetch names the host and description of the authorization server — plain text
  // of the remote system as above: only in the parts. A workflow call also runs "as admin", its
  // `try` would otherwise pass the message on to everyone who sees the variables.
  if (err instanceof OAuth2TokenError) {
    // Connected account (ADR 0442): "not connected" and "reconnect needed" are not an answer
    // of the remote system but a task for an admin — own kind, own sentence. Only what the
    // authorization server said on `invalid_grant` is the remote system's text (admins only).
    if (err.info.grund === 'not_connected') {
      return new SchrittFehler(502, 'CONNECTOR_ERROR', `${wo}: ${OAUTH2_NICHT_ADMIN_MELDUNG}`, {
        art: 'connector_not_connected',
        teile: { connector: connector.name, operation: op.key },
      });
    }
    if (err.info.grund === 'reconnect_required') {
      const anbieter = [err.info.error, err.info.description].filter(Boolean).join(': ');
      return new SchrittFehler(502, 'CONNECTOR_ERROR', `${wo}: ${OAUTH2_NICHT_ADMIN_MELDUNG}`, {
        art: 'connector_reconnect',
        teile: { connector: connector.name, operation: op.key, grund: err.info.detail ?? '' },
        ...(anbieter ? { gegenstelle: anbieter } : {}),
      });
    }
    return new SchrittFehler(502, 'CONNECTOR_ERROR', `${wo}: ${OAUTH2_NICHT_ADMIN_MELDUNG}`, {
      art: 'connector_token',
      teile: { connector: connector.name, operation: op.key },
      gegenstelle: err.message,
    });
  }
  return err;
}

/**
 * The last path segment of an address, decoded (acceptance N2) — `…/users/4f2a%20b` → `4f2a b`.
 * Absolute or relative; query and fragment do not count, nor does a trailing `/`. If the
 * segment cannot be decoded (a lone `%`), it stays as it came. An empty address or
 * one ending in `.`/`..` returns `null`.
 */
export function letzterAbschnitt(adresse: string): string | null {
  // Read from the **raw** path: `new URL` resolves dot segments (`…/users/.` → `/users/`), and the
  // last segment would then be `users` — an identifier that does not exist (ADR 0443, remainder of phase 2).
  const ohneQuery = adresse.split(/[?#]/)[0] ?? '';
  const ursprung = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i.exec(ohneQuery);
  const pfad = ursprung ? ohneQuery.slice(ursprung[0].length) : ohneQuery;
  const teile = pfad.replace(/\/+$/, '').split('/');
  const letzter = teile[teile.length - 1] ?? '';
  let wert: string;
  try {
    wert = decodeURIComponent(letzter);
  } catch {
    wert = letzter;
  }
  // Empty or a dot segment (also encoded, `%2e`) is not an identifier: `null` instead of `''`, so that a
  // following step can tell "nothing created" from "created with an empty identifier".
  return wert === '' || wert === '.' || wert === '..' ? null : wert;
}

/** What the test run of an operation returns in the administration. */
export interface OperationProbeResult {
  ok: boolean;
  /** Was it really sent? */
  sent: boolean;
  /** The request in display form (secrets as `***`, ADR 0437) and the body. */
  request?: { method: string; url: string; body?: unknown };
  status?: number;
  rows?: number;
  /** When paging: there are more pages — the preview shows only the first. */
  morePages?: boolean;
  /** Start of the result as JSON text (at most 4,000 characters). */
  preview?: string;
  /**
   * Why it was not sent: `inactive` (connector off), `needsConfirm` (a reading `POST`
   * only sends with explicit confirmation), `notRead` (writes or deletes — only the request).
   */
  reason?: 'inactive' | 'needsConfirm' | 'notRead';
  /** `timeout`: the remote system did not answer within the limit. */
  failure?: 'timeout';
  error?: string;
  errorInfo?: SchrittFehlerInfo;
}

const VORSCHAU_ZEICHEN = 4_000;
/** How long a test run waits for the remote system — like the connection test (`TEST_TIMEOUT_MS`). */
export const PROBE_TIMEOUT_MS = 15_000;

function vorschau(value: unknown): string {
  const text = JSON.stringify(Array.isArray(value) ? value.slice(0, 5) : value, null, 2) ?? '';
  return text.length > VORSCHAU_ZEICHEN ? `${text.slice(0, VORSCHAU_ZEICHEN)}…` : text;
}

/**
 * Does a test run send this operation? Without further ado only `GET` with `effect: read`; a reading
 * `POST` (search endpoints) only after explicit confirmation — and then it is in the admin audit.
 * Everything that writes or deletes shows only the built request. The effect is bound to the
 * method anyway (schema: `DELETE` deletes, `PUT`/`PATCH` never read).
 */
export function probeSendet(
  op: Pick<ConnectorOperation, 'effect' | 'method'>,
  bestaetigt: boolean
): 'send' | 'needsConfirm' | 'notRead' {
  if (op.effect !== 'read') return 'notRead';
  if (op.method === 'GET') return 'send';
  if (op.method === 'POST') return bestaetigt ? 'send' : 'needsConfirm';
  return 'notRead';
}

/**
 * Test run of an operation from the administration (ADR 0440). Runs through the same path as the step
 * (`runOperation` → `runHttpStep`), as admin in the context of the connector's app, with a time limit and
 * as a preview: when paging it fetches only the first page and says whether there are more. Errors come
 * back as a result, not as an exception: the test run is meant to show what goes wrong.
 */
export async function probeOperation(
  connector: { id: number; appId: number | null; name: string; isActive: boolean },
  op: ConnectorOperation,
  params: Record<string, string> | undefined,
  user: { username: string },
  {
    confirmSend = false,
    timeoutMs = PROBE_TIMEOUT_MS,
  }: { confirmSend?: boolean; timeoutMs?: number } = {}
): Promise<OperationProbeResult> {
  if (!connector.isActive) return { ok: false, sent: false, reason: 'inactive' };
  const context = buildSystemContextTree({
    appId: connector.appId ?? 0,
    username: user.username,
    isAdmin: true,
  });
  context.vars = {};
  const ctx: ConnectorCallContext = {
    context,
    isAdmin: true,
    ...(connector.appId !== null ? { appId: connector.appId } : {}),
  };
  let request: OperationProbeResult['request'];
  const entscheidung = probeSendet(op, confirmSend);
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const gebaut = requestForStep(op, params, context, true);
    const trocken = await runOperation(connector, op, params, { ...ctx, dryRun: true });
    const o = trocken.output as { method?: string; url?: string };
    request = {
      method: String(o.method ?? op.method),
      url: String(o.url ?? ''),
      ...(gebaut.bodyJson !== undefined ? { body: gebaut.bodyJson } : {}),
    };
    if (entscheidung !== 'send') return { ok: true, sent: false, request, reason: entscheidung };
    const vorschauOp: ConnectorOperation = op.paginate
      ? { ...op, paginate: { ...op.paginate, maxPages: 1 } }
      : op;
    const echt = await runOperation(connector, vorschauOp, params, {
      ...ctx,
      signal,
      preview: true,
      protokoll: { quelle: 'probelauf' },
    });
    const out = echt.output as { status?: number; rows?: number; truncated?: boolean };
    return {
      ok: true,
      sent: true,
      request,
      ...(typeof out.status === 'number' ? { status: out.status } : {}),
      ...(typeof out.rows === 'number' ? { rows: out.rows } : {}),
      ...(out.truncated ? { morePages: true } : {}),
      preview: vorschau(echt.value),
    };
  } catch (err) {
    // The test run is an output for admins (administration): neutral sentence including the remote system.
    const sicht = fehlerFuer(
      err instanceof Error ? err.message : String(err),
      schrittFehlerInfo(err),
      true
    );
    // If the login already failed (token, not connected, reconnect), nothing went out (N5).
    const anmeldungGescheitert = [
      'connector_token',
      'connector_not_connected',
      'connector_reconnect',
    ].includes(schrittFehlerInfo(err)?.art ?? '');
    return {
      ok: false,
      sent: request !== undefined && entscheidung === 'send' && !anmeldungGescheitert,
      ...(request ? { request } : {}),
      ...(signal.aborted ? { failure: 'timeout' as const } : {}),
      error: sicht.error ?? '',
      ...(sicht.errorInfo ? { errorInfo: sicht.errorInfo } : {}),
    };
  }
}
