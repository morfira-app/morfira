import type { BuilderProblem } from './builder-problems.js';

/**
 * The poll trigger of a workflow (ADR 0445) points at something that has to exist: connector,
 * **reading** operation, its parameters — and the parameters into which the trigger puts its marker.
 * If something is missing, it would only show up at 2 a.m. during the poll.
 *
 * **One source, three places it is shown**, as with `connector_call` (ADR 0440): the “Problems” panel
 * of the workflow editor, `check_app` and the server's save check (saving, switching on, assistant),
 * which rejects on an error. The shape of the declaration itself is checked by the schema
 * (`workflowPollTriggerSchema`); here it is about the references.
 *
 * `lookup` returns `undefined` while the list is loading (report nothing), `null` for “does not exist
 * (for this app)”.
 */

export interface PollParamInfo {
  key: string;
  required?: boolean | undefined;
  default?: unknown;
  fixed?: boolean | undefined;
  in?: string | undefined;
  type?: string | undefined;
}

export interface PollOperationInfo {
  key: string;
  effect?: string | undefined;
  method?: string | undefined;
  /** A human confirmed that this POST only reads (ADR 0443 § 3). */
  readConfirmed?: boolean | undefined;
  resultPath?: string | undefined;
  paginate?: { mode?: string | undefined } | undefined;
  params: PollParamInfo[];
}

export interface PollConnectorInfo {
  name: string;
  isActive?: boolean | undefined;
  operations: PollOperationInfo[];
}

export type PollTriggerLookup = (
  connectorId: number,
  appId: number | undefined
) => PollConnectorInfo | null | undefined;

/** Parameter types that can take a timestamp marker — one list, in the schema package (ADR 0447 N3). */
import { POLL_MARKER_PARAM_TYPES } from '@morfira/zod-schemas';
export { POLL_MARKER_PARAM_TYPES };

function brauchtWert(p: PollParamInfo): boolean {
  if (p.fixed || p.default !== undefined) return false;
  return p.required === true || p.in === 'path';
}

const ID = 'poll-trigger';

/**
 * Findings on the declaration `trigger` (the `trigger_config` of a `poll` workflow). Checks only what
 * is structurally there — a declaration that the schema rejects is reported by saving itself.
 */
export function collectPollTriggerProblems(
  trigger: unknown,
  lookup: PollTriggerLookup
): BuilderProblem[] {
  const t = (trigger ?? {}) as Record<string, unknown>;
  const problems: BuilderProblem[] = [];
  const add = (
    key: string,
    severity: BuilderProblem['severity'],
    params: Record<string, string | number> = {}
  ) =>
    problems.push({
      id: `${ID}:${key}${params['param'] !== undefined ? `:${params['param']}` : ''}`,
      severity,
      messageKey: `problems.${key}`,
      messageParams: params,
    });

  const id = t['httpConnectorId'];
  if (typeof id !== 'number') {
    add('pollNoConnector', 'error');
    return problems;
  }
  const appId = typeof t['appId'] === 'number' ? t['appId'] : undefined;
  const connector = lookup(id, appId);
  if (connector === undefined) return problems;
  if (connector === null) {
    add('pollUnknownConnector', 'error', { connector: id });
    return problems;
  }
  if (connector.isActive === false) {
    add('pollConnectorInactive', 'warning', { connector: connector.name });
  }
  const operation = typeof t['operation'] === 'string' ? t['operation'] : '';
  const op = connector.operations.find((o) => o.key === operation);
  if (!op) {
    add('pollMissingOperation', 'error', { connector: connector.name, operation });
    return problems;
  }
  // A trigger runs without humans on a clock — it must never write or delete (E13).
  if (op.effect !== 'read') {
    add('pollNotRead', 'error', { operation, effect: String(op.effect ?? '?') });
  } else if (op.method === 'POST' && op.readConfirmed !== true) {
    // The same rule as for data sources (ADR 0443 § 3, second round): a “reading” POST that runs
    // without humans on a clock only with the confirmation of a human on the operation.
    add('pollPostUnconfirmed', 'error', { operation });
  }
  if (op.resultPath === undefined && !op.paginate) {
    add('pollNoRows', 'error', { operation });
  }

  const state = (t['state'] ?? {}) as Record<string, unknown>;
  const kind = state['kind'];
  const markerParam =
    kind === 'timestamp' && typeof state['param'] === 'string'
      ? state['param']
      : kind === 'delta' && typeof state['deltaParam'] === 'string'
        ? state['deltaParam']
        : undefined;

  const bekannt = new Map(op.params.map((p) => [p.key, p]));
  if (markerParam !== undefined) {
    const p = bekannt.get(markerParam);
    if (!p || p.fixed) {
      add('pollMarkerParam', 'error', { operation, param: markerParam });
    } else if (
      kind === 'timestamp' &&
      !(POLL_MARKER_PARAM_TYPES as readonly string[]).includes(p.type ?? 'text')
    ) {
      add('pollMarkerParamType', 'error', { operation, param: markerParam, type: p.type ?? '?' });
    } else if (kind === 'delta' && brauchtWert(p)) {
      // The first poll of a round has no marker yet — the parameter must be allowed to be missing.
      add('pollDeltaParamRequired', 'error', { operation, param: markerParam });
    }
  }
  if (kind === 'delta' && op.paginate && op.paginate.mode !== 'nextUrl') {
    add('pollDeltaPaging', 'error', { operation, mode: String(op.paginate.mode ?? '?') });
  }

  const werte =
    t['params'] && typeof t['params'] === 'object' ? (t['params'] as Record<string, unknown>) : {};
  for (const p of op.params) {
    if (p.key === markerParam) continue;
    const v = werte[p.key];
    if (brauchtWert(p) && (typeof v !== 'string' || v.trim() === '')) {
      add('pollMissingParam', 'error', { operation, param: p.key });
    }
  }
  for (const key of Object.keys(werte)) {
    const p = bekannt.get(key);
    if (!p) add('pollUnknownParam', 'error', { operation, param: key });
    else if (p.fixed) add('pollFixedParam', 'error', { operation, param: key });
  }
  return problems;
}

// ── State in operation ───────────────────────────────────────────────────────────────────────

/**
 * Error kinds for which the trigger **halts** instead of backing off: the declaration points at
 * something that is (currently) not fit for use. Shared by server (poller, operations check) and UI.
 */
export const ABFRAGE_ANGEHALTEN_ARTEN = [
  'connector_fehlt',
  'connector_aus',
  'operation_fehlt',
  'nicht_lesend',
  'deklaration',
] as const;

/** After this many failures in a row, a poll trigger is an incident. */
export const ABFRAGE_STOERUNG_AB_FEHLERN = 5;

/**
 * Is the state an incident (operations check, alarm, display)? Halted, rejected sign-in (does not
 * heal by waiting — a human has to reconnect) or too many failures in a row.
 */
export function abfrageIstStoerung(art: string | null, fehlerInFolge: number): boolean {
  if (art === null) return false;
  if ((ABFRAGE_ANGEHALTEN_ARTEN as readonly string[]).includes(art)) return true;
  if (art === 'anmeldung') return true;
  return fehlerInFolge >= ABFRAGE_STOERUNG_AB_FEHLERN;
}
