import type { SchrittFehlerTeile } from '../../shared/schritt-fehler-satz.js';
/**
 * Pure preparation of the run×step matrix for the `workflow-status` element (tested). The data
 * comes from `GET /api/apps/:appId/workflow-status`; here only the filtering of the columns (chosen
 * steps) and the derivation of the cell state (status color + whether the cell is an interaction of
 * the current user).
 */

export interface WfStatusStep {
  nodeId: string;
  type: string;
  label: string;
  /** The step's own name, otherwise `null` — displayed via `schrittName`. */
  name?: string | null;
}

export interface WfStatusCell {
  status: string;
  error: string | null;
  /** Parts or message key of the stored error (ADR 0440, ADR 0591). */
  errorInfo?: SchrittFehlerTeile;
  /** Decision at a wait point (`approved`, `released`, `rejected`, `overdue` …). */
  decision?: string;
}

export interface WfStatusRun {
  id: number;
  status: string;
  startedBy: string | null;
  error: string | null;
  errorInfo?: SchrittFehlerTeile;
  startedAt: string;
  finishedAt: string | null;
  cells: Record<string, WfStatusCell>;
  /** The run's latest decision — its business result if it ends in `success`. */
  decision?: { nodeId: string; value: string } | null;
  /** Only for `status === 'waiting'`: the paused node + whether the current user may act. */
  waiting?: {
    nodeId: string;
    message: string | null;
    canAct: boolean;
    pageSlug?: string | null;
    /** Deadline of the wait point (ADR 0417). */
    dueAt?: string | null;
  };
  /** Record the run is bound to (ADR 0417). */
  subject?: { collection: string; recordKey: string } | null;
}

export interface WfStatusData {
  workflow: { id: number; name: string };
  steps: WfStatusStep[];
  runs: WfStatusRun[];
}

/** Reduce columns to the step nodes chosen in the settings (empty/none = all steps). */
export function visibleSteps(
  steps: WfStatusStep[],
  selected: string[] | undefined
): WfStatusStep[] {
  if (!selected || selected.length === 0) return steps;
  const set = new Set(selected);
  return steps.filter((s) => set.has(s.nodeId));
}

export interface CellState {
  /** Step status for the color; `null` = not (yet) reached by this run → empty cell. */
  status: string | null;
  error: string | null;
  errorInfo?: SchrittFehlerTeile;
  /** True if this run waits at this step AND the current user may take over the interaction. */
  interactive: boolean;
  message: string | null;
  /** Key of the decision label (see `decisionKey`), otherwise `null`. */
  decision: string | null;
}

/**
 * Label key of a decision. A rejected task step (`user_interaction`) went back to the sender —
 * "zurückgegeben" (returned); for an approval the same thing is called "abgelehnt" (rejected).
 */
export function decisionKey(decision: string, stepType: string | undefined): string {
  if (decision === 'rejected' && stepType === 'user_interaction') return 'returned';
  return decision;
}

/**
 * What the run column shows as the result: if a run ends successfully after a decision, that is
 * its result — "success" says the opposite of what happened on a return. Otherwise the run
 * status.
 */
export function runOutcome(
  run: WfStatusRun,
  steps: WfStatusStep[]
): { kind: 'decision' | 'status'; key: string } {
  if (run.status === 'success' && run.decision) {
    const type = steps.find((s) => s.nodeId === run.decision!.nodeId)?.type;
    return { kind: 'decision', key: decisionKey(run.decision.value, type) };
  }
  return { kind: 'status', key: run.status };
}

export function cellState(run: WfStatusRun, step: WfStatusStep): CellState {
  const cell = run.cells[step.nodeId];
  const waiting = run.waiting && run.waiting.nodeId === step.nodeId ? run.waiting : null;
  return {
    status: cell?.status ?? (waiting ? 'waiting' : null),
    error: cell?.error ?? null,
    ...(cell?.errorInfo ? { errorInfo: cell.errorInfo } : {}),
    interactive: !!(waiting && waiting.canAct),
    message: waiting?.message ?? null,
    decision: cell?.decision ? decisionKey(cell.decision, step.type) : null,
  };
}
