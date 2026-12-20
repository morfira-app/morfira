import type { ContextTree } from '@morfira/types';
import {
  findConnectorOperation,
  quelleDarfSenden,
  type ConnectorOperation,
} from '@morfira/zod-schemas';

import { logger } from '../../../logger.js';
import {
  operationSpec,
  requestForStep,
  sendOperationRequest,
  type ConnectorCallResult,
} from '../../connector-call.js';
import { gebauteAnfrage } from '../../http-step.js';
import { loadHttpConnector } from '../../http-connectors/service.js';
import type { OperationRequest } from '../../http-connectors/operation.js';
import { SchrittFehler, schrittFehlerInfo } from '../../schritt-fehler.js';

/**
 * An **operation as a data source** (ADR 0443).
 *
 * Instead of `endpoint`, the `api` source names an operation of the connector and values for its parameters.
 * The request is built through the **same** function as in the `connector_call` step
 * (`requestForStep`: read values by type, encode for their target, omit missing ones), sent through
 * the same path (`sendOperationRequest` → `runHttpStep`): origin binding, protection against internal targets,
 * size limit, login including OAuth2 renewal, the operation's paging, `errorPaths`. A value from a
 * page viewer (`${params.…}`, filter of another element) is a **value** — it is inserted encoded
 * and cannot rewrite the operation's template.
 *
 * **The data source only reads** (ADR 0109): it runs without confirmation on every page view. It rejects an
 * operation with `effect` ≠ `read` — on saving (linter, `operation-source-refs.ts`)
 * and here on **every** fetch: an operation that was later changed to "writes" must never
 * run through a data source, even if the page was saved while it still read.
 */

/** Does this `api` source carry an operation (instead of `endpoint`)? */
export function istOperationsQuelle(
  dataSource: Record<string, unknown> | null | undefined
): boolean {
  return (
    !!dataSource &&
    dataSource['type'] === 'api' &&
    typeof dataSource['operation'] === 'string' &&
    dataSource['operation'] !== ''
  );
}

/**
 * May this operation run through a data source? `GET` with `effect: read`; a `POST` only if a
 * human has confirmed on the operation that it reads (`readConfirmed`, ADR 0444 correction M1) —
 * no **operation source** sends a `POST` on page view that a human has not confirmed as
 * reading. This does not apply to the **free** `api` source (method by hand, existing since ADR
 * 0109): a human in the editor may still set it to `POST` (with a note at the field), the assistant
 * only with a follow-up question with code, and panel and `check_app` report it as a hint (ADR 0443 § 3).
 */
export function liestNur(
  op: Pick<ConnectorOperation, 'effect' | 'method' | 'readConfirmed'>
): boolean {
  return quelleDarfSenden(op);
}

/** The error when a data source points to an operation that does not only read. */
export function nichtLesendFehler(
  connector: string,
  op: Pick<ConnectorOperation, 'key' | 'effect' | 'method'>
) {
  const post = op.effect === 'read' && op.method === 'POST';
  // With parts (final round R4): admins see the translated sentence on the element instead of the English one.
  return new SchrittFehler(
    400,
    'OPERATION_NOT_READ',
    post
      ? `Data source: operation "${op.key}" of connector "${connector}" reads via POST, which no human has confirmed — a data source sends it on every page view`
      : `Data source: operation "${op.key}" of connector "${connector}" is not read-only (effect: ${op.effect}) — a data source only reads`,
    {
      art: post ? 'source_post_unconfirmed' : 'source_not_read',
      teile: { connector, operation: op.key, effect: op.effect },
    }
  );
}

export interface OperationsQuelle {
  connector: { id: number; name: string; verbundenesKonto?: boolean };
  op: ConnectorOperation;
}

/**
 * Load connector and operation of a source — with the read check. Like every `api` source only an
 * enabled connector of the app or a granted instance-wide one (`loadHttpConnector`).
 */
export async function ladeOperationsQuelle(
  dataSource: Record<string, unknown>,
  appId: number
): Promise<OperationsQuelle> {
  const key = String(dataSource['operation']);
  const id = dataSource['httpConnectorId'];
  if (typeof id !== 'number') {
    throw new SchrittFehler(
      400,
      'VALIDATION_ERROR',
      `Data source: operation "${key}" needs a connector`,
      { art: 'connector_no_connector', teile: { operation: key } }
    );
  }
  const connector = await loadHttpConnector(appId, id, { activeOnly: true });
  const op = findConnectorOperation(connector.config, key);
  if (!op) {
    throw new SchrittFehler(
      400,
      'VALIDATION_ERROR',
      `Data source: connector "${connector.name}" has no operation "${key}"`,
      { art: 'connector_no_operation', teile: { connector: connector.name, operation: key } }
    );
  }
  if (!liestNur(op)) throw nichtLesendFehler(connector.name, op);
  return {
    connector: {
      id: connector.id,
      name: connector.name,
      // Connected account (ADR 0442): the connection belongs in the cache key (reviewer N8).
      ...(connector.config.auth?.kind === 'oauth2_user' ? { verbundenesKonto: true } : {}),
    },
    op,
  };
}

/**
 * The request for the source's values — `null` if there is **nothing to fetch yet**: a
 * required parameter (or path parameter) whose template is set but has no value yet
 * (unresolved token, empty input field). That is the same brake as for an unresolved
 * address (rule 15i): a page without a chosen case shows "empty", not the remote system's validation
 * error. If the template is missing entirely, that is a configuration error and is reported.
 */
export function baueOperationsAnfrage(
  op: ConnectorOperation,
  params: Record<string, string> | undefined,
  context: ContextTree,
  isAdmin: boolean
): OperationRequest | null {
  try {
    return requestForStep(op, params, context, isAdmin);
  } catch (err) {
    const info = schrittFehlerInfo(err);
    const param = info?.teile['param'];
    const vorlage = typeof param === 'string' ? params?.[param] : undefined;
    if (info?.art === 'connector_param_required' && vorlage !== undefined && vorlage.trim() !== '')
      return null;
    throw err;
  }
}

/** The source's values as parameter templates (strings only). */
export function quellParameter(dataSource: Record<string, unknown>): Record<string, string> {
  const roh = dataSource['params'];
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(roh as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

/**
 * Append a `limit`/`offset` page for the source's server paging (`apiPaging`) — encoded, like the
 * operation's query. The names come from the stored source, the values are numbers.
 */
export function mitSeite(
  req: OperationRequest,
  seite: { limitParam: string; offsetParam: string; limit: number; offset: number }
): OperationRequest {
  const [pfad = '', query = ''] = req.url.split('?', 2) as [string, string?];
  const q = new URLSearchParams(query);
  q.set(seite.limitParam, String(seite.limit));
  q.set(seite.offsetParam, String(seite.offset));
  return { ...req, url: `${pfad}?${q.toString()}` };
}

/**
 * Maximum amount of work for flattening: rows × paths × path parts. Above it the rows stay as
 * they are — **named** (`nichtFlach`), not silent: a page view must not block the server for
 * seconds (second round, reviewer N2: 2,000 rows × 30 fields at 99 parts = 12.6 s).
 */
export const MAX_FLACH_SCHRITTE = 2_000_000;

/** Reads an already split path — own keys only, never the prototype inheritance (`constructor.name`). */
function liesTeile(wert: unknown, teile: readonly string[]): unknown {
  let cur: unknown = wert;
  for (const t of teile) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, t)) return undefined;
    cur = (cur as Record<string, unknown>)[t];
  }
  return cur;
}

/**
 * The rows of a result: an array stays one, an object becomes one row, otherwise none. For
 * each declared field with a dot path (`fields.summary`, `start.dateTime`) every row
 * additionally carries a flat value under exactly this name (acceptance A-M7) — so a column
 * `fields.summary` works without code, in every element. The original keys stay; a key
 * that the row already has itself is not overwritten.
 *
 * **Linear** (second round, reviewer N2): each path is split once and then read part by part over
 * own keys — before, `readResponsePath` searched per row and field for keys with
 * dots (quadratic in the number of parts). A key that itself carries a dot is only found on
 * the top level (there as a whole name). Above {@link MAX_FLACH_SCHRITTE} it is left undone.
 */
/** What a source reports when it does not flatten dot paths because of the limit. */
export function meldeNichtFlach(connector: string, operation: string) {
  return (b: { zeilen: number; pfade: number; schritte: number }): void => {
    logger.warn(
      { connector, operation, ...b, grenze: MAX_FLACH_SCHRITTE },
      'operation source: dotted fields not flattened (too much work for one page view)'
    );
  };
}

export function zeilenAus(
  result: ConnectorCallResult,
  felder: readonly string[] = [],
  melde?: (befund: { zeilen: number; pfade: number; schritte: number }) => void
): unknown[] {
  const v = result.value;
  const zeilen = Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : [];
  const pfade = felder
    .filter((f) => f.includes('.'))
    .map((f) => ({ name: f, teile: f.split('.') }));
  if (pfade.length === 0) return zeilen;
  const schritte = zeilen.length * pfade.reduce((n, p) => n + p.teile.length, 0);
  if (schritte > MAX_FLACH_SCHRITTE) {
    melde?.({ zeilen: zeilen.length, pfade: pfade.length, schritte });
    return zeilen;
  }
  return zeilen.map((z) => {
    if (!z || typeof z !== 'object' || Array.isArray(z)) return z;
    const zeile = { ...(z as Record<string, unknown>) };
    for (const { name, teile } of pfade) {
      if (Object.prototype.hasOwnProperty.call(zeile, name)) continue;
      const wert = liesTeile(z, teile);
      if (wert !== undefined) zeile[name] = wert;
    }
    return zeile;
  });
}

/** How long to wait for the remote system — the same value as for the `api` source. */
export const OPERATION_SOURCE_TIMEOUT_MS = 20_000;

/**
 * Send the request. No waiting time on throttling (`retryWaitBudgetMs: 0`) — a page load should
 * fail fast (ADR 0436); time limit as for the `api` source.
 */
/** The operation as the source sends it — with server paging without its own paging. */
export function opFuer(quelle: OperationsQuelle, ohneBlaettern: boolean): ConnectorOperation {
  if (!ohneBlaettern || !quelle.op.paginate) return quelle.op;
  const op = { ...quelle.op };
  delete op.paginate;
  return op;
}

/**
 * The source's **fully built** request — basis of the cache key (`quellCacheSchluessel`,
 * the same path as for the free source) and of the display address in debug (ADR 0443, correction H1).
 * Offline, no token.
 */
export function gebautFuer(
  quelle: OperationsQuelle,
  req: OperationRequest,
  context: ContextTree,
  isAdmin: boolean,
  ohneBlaettern: boolean
) {
  return gebauteAnfrage(operationSpec(quelle.connector, opFuer(quelle, ohneBlaettern), req), {
    context,
    isAdmin,
    appId: context.app.APP_ID,
  });
}

export async function sendeOperationsQuelle(
  quelle: OperationsQuelle,
  req: OperationRequest,
  context: ContextTree,
  isAdmin: boolean,
  { ohneBlaettern = false }: { ohneBlaettern?: boolean } = {}
): Promise<ConnectorCallResult> {
  // Server paging of the table: the page decides the table — the operation's own paging is dropped.
  return sendOperationRequest(quelle.connector, opFuer(quelle, ohneBlaettern), req, {
    context,
    isAdmin,
    appId: context.app.APP_ID,
    retryWaitBudgetMs: 0,
    signal: AbortSignal.timeout(OPERATION_SOURCE_TIMEOUT_MS),
    // Bundled per minute (ADR 0446 § 5): a page calls on every load — one row per fetch would be
    // load without insight.
    protokoll: { quelle: 'datenquelle' },
  });
}
