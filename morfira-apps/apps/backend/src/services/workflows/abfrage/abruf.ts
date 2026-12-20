import type {
  ConnectorOperation,
  HttpConnectorConfig,
  WorkflowPollTrigger,
} from '@morfira/zod-schemas';
import { findConnectorOperation, quelleDarfSenden } from '@morfira/zod-schemas';

import { buildSystemContextTree } from '../../context.js';
import { connectorFehler, requestForStep, runOperation } from '../../connector-call.js';
import type { OperationRequest } from '../../http-connectors/operation.js';
import { runHttpStep } from '../../http-step.js';
import { loadHttpConnector } from '../../http-connectors/service.js';
import { readResponsePath } from '../../var-path.js';
import { AbfrageFehler } from './kern.js';

/**
 * The retrieval of the polling trigger (ADR 0445) — **via the one send path** (`runOperation` or
 * `runHttpStep`, ADR 0440): protection against internal targets, size limit, sign-in including OAuth2 renewal,
 * `Retry-After` in the wait budget, secret scrubbing and app release apply unchanged. What is here is only
 * what the trigger needs differently: a limit at which paging **ends instead of failing**, and —
 * for the delta marker — the last page itself, which says where to continue next time.
 */

/** How long a retrieval may take in total; after that it aborts (the other side hangs). */
export const ABRUF_ZEIT_MS = 60_000;
/** After this time the delta round fetches no further page — the rest comes in the next tick. */
export const ABRUF_WEITERBLAETTERN_BIS_MS = 40_000;
/** Wait budget for `Retry-After` per retrieval (part of the total time). */
export const ABRUF_WARTE_BUDGET_MS = 30_000;

export interface GeladenerConnector {
  id: number;
  appId: number | null;
  name: string;
  config: HttpConnectorConfig;
  isActive: boolean;
}

/**
 * Connector and operation as a run would see them — or the reason why the trigger stops: connector
 * missing (deleted, without release of the app), switched off, operation missing or not (any more) reading.
 * The effect is checked **at runtime**, not only on saving: a connector can be changed
 * or a bundle imported without the workflow being saved.
 */
export async function connectorUndOperation(
  trigger: WorkflowPollTrigger
): Promise<{ connector: GeladenerConnector; op: ConnectorOperation }> {
  let connector: GeladenerConnector;
  try {
    connector = await loadHttpConnector(trigger.appId ?? null, trigger.httpConnectorId, {
      activeOnly: false,
    });
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code === 'CONNECTOR_NOT_FOUND' || code === 'FORBIDDEN')
      throw new AbfrageFehler(
        'connector_fehlt',
        `connector ${trigger.httpConnectorId} does not exist for this trigger (deleted or not granted)`
      );
    throw err;
  }
  if (!connector.isActive) {
    throw new AbfrageFehler('connector_aus', `connector "${connector.name}" is switched off`);
  }
  const op = findConnectorOperation(connector.config, trigger.operation);
  if (!op) {
    throw new AbfrageFehler(
      'operation_fehlt',
      `connector "${connector.name}" has no operation "${trigger.operation}"`
    );
  }
  if (op.effect !== 'read') {
    throw new AbfrageFehler(
      'nicht_lesend',
      `operation "${op.key}" is declared "${op.effect}" — a poll trigger only reads`
    );
  }
  // The same rule as the data source (`quelleDarfSenden`, ADR 0443 § 3): a "reading" POST only with
  // the confirmation of a human — a trigger sends without anybody in a tick.
  if (!quelleDarfSenden(op)) {
    throw new AbfrageFehler(
      'nicht_lesend',
      `operation "${op.key}" reads via POST, which no human has confirmed — a poll trigger does not send it`
    );
  }
  return { connector, op };
}

export interface AbrufErgebnis {
  items: unknown[];
  seiten: number;
  /** There is more than this retrieval fetched (page limit, time). */
  abgeschnitten: boolean;
  /** Delta only: where it continues — next page of this round or delta address/marker. */
  folge?: { wert: string; art: 'delta' | 'seite' };
}

export interface AbrufKontext {
  signal: AbortSignal;
  /** For deadline limits within the retrieval (delta). */
  jetzt: () => number;
}

function kontextFuer(trigger: WorkflowPollTrigger) {
  const context = buildSystemContextTree({
    appId: trigger.appId ?? 0,
    username: 'system:poll',
    isAdmin: true,
  });
  context.vars = {};
  return context;
}

/** A value that the trigger sets itself (marker) — travels as a value, never as a template. */
export type MarkenWert = { param: string; wert: string } | null;

/** Where the operation sends: origin and path, from a dry run without network. */
export interface Ziel {
  ursprung: string;
  pfad: string;
}

async function zielDer(
  trigger: WorkflowPollTrigger,
  connector: GeladenerConnector,
  req: OperationRequest
): Promise<Ziel> {
  const r = await runHttpStep(
    {
      method: req.method,
      url: req.url,
      headers: req.headers,
      httpConnectorId: connector.id,
      prepared: true,
    },
    {
      context: kontextFuer(trigger),
      isAdmin: true,
      ...(trigger.appId !== undefined ? { appId: trigger.appId } : {}),
      dryRun: true,
    }
  );
  const u = new URL(String((r as { url?: unknown }).url ?? ''));
  return { ursprung: u.origin, pfad: u.pathname };
}

/**
 * A path for comparison (M6): decoded, OData key `seg('id')` like `seg/id`, case-insensitive
 * and without a trailing `/`. Microsoft Graph names in `@odata.nextLink`/`@odata.deltaLink` for
 * `…/mailfolders/{id}/messages/delta` the form `…/mailfolders('{id}')/messages/delta` and changes the
 * spelling (`mailFolders`/`mailfolders`; learn.microsoft.com/graph/delta-query-messages, example 1).
 */
export function pfadNormal(pfad: string): string {
  let p = pfad;
  try {
    p = decodeURIComponent(p);
  } catch {
    /* stays as it came */
  }
  return p
    .replace(/\('([^']*)'\)/g, '/$1')
    .replace(/\(([^()']*)\)/g, '/$1')
    .toLowerCase()
    .replace(/\/+$/, '');
}

/**
 * An address that the other side names (next page, delta address), as a **storable** form —
 * it is called without a human in every tick, with sign-in:
 *  - on the origin of the connector (ADR 0436 — otherwise the sign-in would go to a foreign host),
 *  - on the **same path** as the operation (M6, per `pfadNormal`; only the query may deviate) —
 *    otherwise the other side could steer the trigger to any other endpoint,
 *  - without the sign-in as a query parameter (ADR 0437 — it is appended again on sending), without
 *    fragment. Otherwise `folgeadresse`; the message names only origins, never path or query.
 */
export function speicherbareFolge(
  roh: string,
  aktuell: string,
  ziel: Ziel,
  config: HttpConnectorConfig
): string {
  let u: URL;
  try {
    u = new URL(roh, aktuell);
  } catch {
    throw new AbfrageFehler(
      'folgeadresse',
      'the service named a follow-up address that is not valid'
    );
  }
  if (u.origin !== ziel.ursprung) {
    throw new AbfrageFehler(
      'folgeadresse',
      `the service named a follow-up address on ${u.origin}, the connector sends to ${ziel.ursprung}; not followed`
    );
  }
  if (pfadNormal(u.pathname) !== pfadNormal(ziel.pfad)) {
    throw new AbfrageFehler(
      'folgeadresse',
      'the service named a follow-up address on another path than the operation; not followed'
    );
  }
  u.hash = '';
  if (config.auth.kind === 'query' && u.search) {
    // Only the sign-in parameter is dropped; the rest of the query stays character for character, as the
    // other side named it (`$deltatoken` stays `$deltatoken`, as when paging per ADR 0437).
    const name = config.auth.name;
    const teile = u.search
      .slice(1)
      .split('&')
      .filter((teil) => {
        const roh = teil.split('=')[0] ?? '';
        try {
          return decodeURIComponent(roh.replace(/\+/g, ' ')) !== name;
        } catch {
          return roh !== name;
        }
      });
    u.search = teile.length > 0 ? `?${teile.join('&')}` : '';
  }
  return u.toString();
}

/** `rel="next"` from a `Link` header (RFC 8288). */
function naechsteAusLink(kopf: string | undefined): string | undefined {
  if (!kopf) return undefined;
  for (const teil of kopf.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel\s*=\s*"?next"?/i.exec(teil.trim());
    if (m?.[1]) return m[1];
  }
  return undefined;
}

/**
 * Fetch pages individually when **the other side** names the next address (`nextUrl`, `link`) or
 * no paging happens at all — every named address goes through `speicherbareFolge` (origin, path,
 * without sign-in), also the one that is only followed within this retrieval. Limit before every further page:
 * `maxPages`, the time, and — in the delta round — `maxItems`.
 */
async function seitenAbruf(
  trigger: WorkflowPollTrigger,
  connector: GeladenerConnector,
  op: ConnectorOperation,
  wert: MarkenWert,
  start: string | null,
  ctx: AbrufKontext,
  { elementGrenze, deltaPfad }: { elementGrenze: boolean; deltaPfad?: string | undefined }
): Promise<AbrufErgebnis & { delta?: unknown }> {
  const beginn = ctx.jetzt();
  const kontext = kontextFuer(trigger);
  const req = requestForStep(op, trigger.params, kontext, true, wert);
  const ziel = await zielDer(trigger, connector, req);
  // A stored address is checked once more before sending — it may have come into the table from an older
  // state or by hand.
  let url = start ? speicherbareFolge(start, start, ziel, connector.config) : req.url;
  const items: unknown[] = [];
  let seiten = 0;
  for (;;) {
    let body: unknown;
    let kopf: Record<string, string>;
    try {
      const res = await runHttpStep(
        {
          method: req.method,
          url,
          headers: req.headers,
          ...(req.bodyJson !== undefined ? { bodyJson: req.bodyJson } : {}),
          httpConnectorId: connector.id,
          prepared: true,
          expectOk: true,
          responseAs: 'json',
          ...(op.errorPaths ? { errorPaths: op.errorPaths } : {}),
        },
        {
          context: kontext,
          isAdmin: true,
          ...(trigger.appId !== undefined ? { appId: trigger.appId } : {}),
          signal: ctx.signal,
          retryWaitBudgetMs: ABRUF_WARTE_BUDGET_MS,
        }
      );
      body = (res as { body?: unknown }).body;
      kopf = (res as { headers?: Record<string, string> }).headers ?? {};
    } catch (err) {
      throw connectorFehler(err, connector, op);
    }
    seiten += 1;
    const zeilen = op.resultPath !== undefined ? readResponsePath(body, op.resultPath) : body;
    if (!Array.isArray(zeilen)) {
      throw new AbfrageFehler(
        'antwort',
        `expected rows (an array) at '${op.resultPath ?? '(root)'}' in the response`
      );
    }
    items.push(...(zeilen as unknown[]));

    const aktuell = new URL(url, ziel.ursprung).toString();
    const naechste =
      op.paginate?.mode === 'nextUrl' && op.paginate.nextPath
        ? readResponsePath(body, op.paginate.nextPath)
        : op.paginate?.mode === 'link'
          ? naechsteAusLink(kopf['link'])
          : undefined;
    if (typeof naechste === 'string' && naechste !== '') {
      const folge = speicherbareFolge(naechste, aktuell, ziel, connector.config);
      if (
        seiten >= trigger.maxPages ||
        (elementGrenze && items.length >= trigger.maxItems) ||
        ctx.jetzt() - beginn >= ABRUF_WEITERBLAETTERN_BIS_MS
      ) {
        return { items, seiten, abgeschnitten: true, folge: { wert: folge, art: 'seite' } };
      }
      url = folge;
      continue;
    }
    if (deltaPfad === undefined) return { items, seiten, abgeschnitten: false };
    const delta = readResponsePath(body, deltaPfad);
    if (
      delta === undefined ||
      delta === null ||
      delta === '' ||
      (typeof delta !== 'string' && typeof delta !== 'number')
    ) {
      throw new AbfrageFehler(
        'antwort',
        `the last page of the round has no follow-up marker at '${deltaPfad}'`
      );
    }
    const st = trigger.state;
    const folgeWert =
      st.kind === 'delta' && st.deltaParam !== undefined
        ? String(delta)
        : speicherbareFolge(String(delta), aktuell, ziel, connector.config);
    return { items, seiten, abgeschnitten: false, folge: { wert: folgeWert, art: 'delta' } };
  }
}

/** Paging kinds in which the other side names the next address — the trigger pages itself. */
function gegenstelleNenntAdresse(op: ConnectorOperation): boolean {
  return !op.paginate || op.paginate.mode === 'nextUrl' || op.paginate.mode === 'link';
}

/**
 * Timestamp marker and identifiers: the operation with the values of the declaration, plus (timestamp)
 * the marker in the marker parameter. At most `maxPages` pages are paged; once the limit is reached,
 * the retrieval ends with what was fetched — the core decides what of it is delivered. If the
 * other side names the addresses, the trigger pages itself (path binding, M6); if the request itself counts
 * (`page`, `offset`, `cursor`), it goes via the step's send path (`teilBisGrenze`).
 */
export async function listenAbruf(
  trigger: WorkflowPollTrigger,
  connector: GeladenerConnector,
  op: ConnectorOperation,
  marke: MarkenWert,
  ctx: AbrufKontext
): Promise<AbrufErgebnis> {
  if (gegenstelleNenntAdresse(op)) {
    const r = await seitenAbruf(trigger, connector, op, marke, null, ctx, { elementGrenze: false });
    return { items: r.items, seiten: r.seiten, abgeschnitten: r.abgeschnitten };
  }
  const params: Record<string, string> = { ...(trigger.params ?? {}) };
  // Here the request itself counts — the marker is a string of its own (ISO or milliseconds).
  if (marke) params[marke.param] = marke.wert;
  const begrenzt: ConnectorOperation = op.paginate
    ? {
        ...op,
        paginate: { ...op.paginate, maxPages: Math.min(op.paginate.maxPages, trigger.maxPages) },
      }
    : op;
  const r = await runOperation(connector, begrenzt, params, {
    context: kontextFuer(trigger),
    isAdmin: true,
    ...(trigger.appId !== undefined ? { appId: trigger.appId } : {}),
    signal: ctx.signal,
    retryWaitBudgetMs: ABRUF_WARTE_BUDGET_MS,
    teilBisGrenze: true,
    // Own retrieval log (`workflow_abfrage_protokoll`) — not twice (ADR 0446).
    protokoll: false,
  });
  if (!Array.isArray(r.value)) {
    throw new AbfrageFehler('antwort', `operation "${op.key}" did not return rows`);
  }
  const out = r.output as { pages?: number; truncated?: boolean };
  return {
    items: r.value,
    seiten: typeof out.pages === 'number' ? out.pages : 1,
    abgeschnitten: out.truncated === true,
  };
}

/**
 * Follow address/delta marker: one round over the pages (`nextUrl`), whose last one under `deltaPath`
 * says where to continue next time. If a limit is reached (pages, items, time), the retrieval
 * ends **between** two pages and remembers the next one — the other side continues there, no
 * item is lost. A page is always delivered entirely (half of one could not be continued).
 */
export async function deltaAbruf(
  trigger: WorkflowPollTrigger,
  connector: GeladenerConnector,
  op: ConnectorOperation,
  stand: { folge: string | null; folgeArt: 'delta' | 'seite' | null },
  ctx: AbrufKontext
): Promise<AbrufErgebnis> {
  if (trigger.state.kind !== 'delta') throw new Error('deltaAbruf: not a delta trigger');
  const state = trigger.state;
  const adresseGespeichert =
    stand.folge !== null && (stand.folgeArt === 'seite' || state.deltaParam === undefined);
  // The marker is a **value** of the other side: it never goes through template resolution (a
  // `${app.X}` in it would stay text instead of sending an app variable to the other side — ADR 0164).
  const marke: MarkenWert =
    stand.folge !== null && !adresseGespeichert && state.deltaParam !== undefined
      ? { param: state.deltaParam, wert: stand.folge }
      : null;
  const r = await seitenAbruf(
    trigger,
    connector,
    op,
    marke,
    adresseGespeichert ? stand.folge : null,
    ctx,
    { elementGrenze: true, deltaPfad: state.deltaPath }
  );
  return {
    items: r.items,
    seiten: r.seiten,
    abgeschnitten: r.abgeschnitten,
    ...(r.folge ? { folge: r.folge } : {}),
  };
}
