import { liestNur, type ConnectorOperation } from '@morfira/zod-schemas';

import { AppError } from '../../middleware/error-handler.js';
import { applyAppVariables } from '../app-variables.js';
import { runOperation } from '../connector-call.js';
import { buildSystemContextTree } from '../context.js';
import type { HttpConnectorRecord } from './service.js';

/**
 * **Read tool for agents: declared read operations instead of a free path** (ADR 0446)
 * — the shared core for the MCP tool `apps_call_http_connector` and
 * the build assistant's tool `read_connector_operation`.
 *
 * Until now an agent read **every path** on every connector via `GET`. If a connector has
 * operations, it says thereby what one can do with it — then the tool offers **only** its
 * read operations (the same decision as the risk level: `liestNur`), with their typed
 * parameters, built as in the step (`requestForValues`, the same operations build as `requestForStep`)
 * and sent via the same path (`runOperation` → `runHttpStep`): origin binding, protection against
 * internal targets, sign-in, secret scrubbing (ADR 0437), log.
 *
 * **Connectors without operations** stay readable with a free path so that nothing breaks —
 * Administration shows this to the operator. Whoever wants it narrower declares operations.
 *
 * The values of an agent are **literal**: a `${app.…}` or `${secret:…}` in them travels as text.
 */

/** At most this many rows go to the agent (as with the free path). */
export const LESE_MAX_ZEILEN = 200;
/** The tool pages through at most this many pages — more is a case for an action. */
export const LESE_MAX_SEITEN = 5;
/** A body without rows stays under this size (characters of JSON), otherwise it is shortened. */
const LESE_MAX_ZEICHEN = 100_000;
/** How long the tool waits for the counterpart. */
const LESE_TIMEOUT_MS = 20_000;

/** A parameter as an agent is offered it — without fixed ones (the operation sets those). */
export interface LeseParameter {
  key: string;
  type: string;
  required?: true;
  label?: string;
  description?: string;
  options?: string[];
  default?: unknown;
}

export interface LeseOperation {
  key: string;
  label: string;
  description?: string;
  params: LeseParameter[];
}

/** What an agent can read on a connector. */
export interface LeseAngebot {
  /** Without operations: free path via `GET`, as before. */
  freierPfad: boolean;
  /**
   * With operations: only the read ones according to `liestNur` (`effect: read` with `GET` or confirmed
   * `POST`, no overriders on operation and connector, connector switched on).
   */
  operationen: LeseOperation[];
}

function angebotene(op: ConnectorOperation): LeseOperation {
  return {
    key: op.key,
    label: op.label,
    ...(op.description ? { description: op.description } : {}),
    params: op.params
      .filter((p) => !p.fixed)
      .map((p) => ({
        key: p.key,
        type: p.type,
        // Path parameters without a preset are required, even without `required` (as in the step).
        ...(p.default === undefined && (p.required || p.in === 'path')
          ? { required: true as const }
          : {}),
        ...(p.label ? { label: p.label } : {}),
        ...(p.description ? { description: p.description } : {}),
        ...(p.options ? { options: p.options } : {}),
        ...(p.default !== undefined ? { default: p.default } : {}),
      })),
  };
}

/** The offer on a connector — one place for catalog and call. */
export function leseAngebot(c: Pick<HttpConnectorRecord, 'isActive' | 'config'>): LeseAngebot {
  const ops = c.config.operations ?? [];
  if (ops.length === 0) return { freierPfad: true, operationen: [] };
  return {
    freierPfad: false,
    operationen: ops
      .filter((o) =>
        liestNur({
          isActive: c.isActive,
          operation: o,
          defaultHeaders: c.config.defaultHeaders,
          baseUrl: c.config.baseUrl,
        })
      )
      .map(angebotene),
  };
}

export interface LeseErgebnis {
  connector: string;
  operation: string;
  /** For a row operation the rows (at most `LESE_MAX_ZEILEN`). */
  rows?: unknown[];
  /** Otherwise the body of the response (shortened if too large). */
  value?: unknown;
  /** Capped — at the row limit, the page limit or the size. */
  truncated: boolean;
}

/**
 * Execute a read operation for an agent. Rejects what is not offered: a connector
 * without operations (the free path applies there), an operation that does not read, a
 * parameter that the operation does not know or fixes. Errors of the counterpart come as
 * `SchrittFehler` with a neutral message — only an admin output appends the text of the counterpart.
 */
export async function leseOperation(opts: {
  appId: number;
  connector: HttpConnectorRecord;
  operation: string;
  werte: Record<string, unknown>;
  username: string;
  isAdmin: boolean;
  werkzeug: string;
}): Promise<LeseErgebnis> {
  const { connector } = opts;
  const angebot = leseAngebot(connector);
  if (angebot.freierPfad) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Connector "${connector.name}" declares no operations — read it with a path instead.`
    );
  }
  const op = (connector.config.operations ?? []).find((o) => o.key === opts.operation);
  if (!op || !angebot.operationen.some((o) => o.key === op.key)) {
    const lesbar = angebot.operationen.map((o) => o.key);
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Connector "${connector.name}": "${opts.operation}" is not a reading operation offered to agents. ` +
        (lesbar.length
          ? `Readable: ${lesbar.join(', ')}.`
          : 'It offers no reading operation (effect read with GET).')
    );
  }
  const context = buildSystemContextTree({
    appId: opts.appId,
    username: opts.username,
    isAdmin: opts.isAdmin,
  });
  await applyAppVariables(context, opts.appId);
  const begrenzt: ConnectorOperation = op.paginate
    ? {
        ...op,
        paginate: { ...op.paginate, maxPages: Math.min(op.paginate.maxPages, LESE_MAX_SEITEN) },
      }
    : op;
  const r = await runOperation(connector, begrenzt, undefined, {
    context,
    isAdmin: opts.isAdmin,
    appId: opts.appId,
    signal: AbortSignal.timeout(LESE_TIMEOUT_MS),
    retryWaitBudgetMs: 0,
    teilBisGrenze: true,
    woertlich: opts.werte,
    protokoll: { quelle: 'lese_werkzeug', werkzeug: opts.werkzeug },
  });
  const seitenGekappt = (r.output as { truncated?: unknown }).truncated === true;
  if (Array.isArray(r.value)) {
    return {
      connector: connector.name,
      operation: op.key,
      rows: r.value.slice(0, LESE_MAX_ZEILEN),
      truncated: seitenGekappt || r.value.length > LESE_MAX_ZEILEN,
    };
  }
  const text = JSON.stringify(r.value ?? null) ?? '';
  return text.length > LESE_MAX_ZEICHEN
    ? {
        connector: connector.name,
        operation: op.key,
        value: text.slice(0, LESE_MAX_ZEICHEN),
        truncated: true,
      }
    : { connector: connector.name, operation: op.key, value: r.value ?? null, truncated: false };
}
