import type { WorkflowInteractionColumn } from '@morfira/zod-schemas';
import {
  hasTaskContract,
  sanitizeInteractionReturn,
  type InteractionRow,
  type TaskNode,
} from '@morfira/builder-shared';
import { AppError } from '../../middleware/error-handler.js';

/**
 * Pure helpers for the `user_interaction` step (tested). They translate the step config + the
 * input rows into the column list that the `workflow-interaction` element renders, and write the
 * collected output into the run variables on resume; a human's return is checked by
 * `checkInteractionReturn` against the step. No DB/IO access here.
 */

/** A resolved, render-ready column of the interaction page. */
export interface InteractionColumn {
  key: string;
  label: string;
  /** Cell editable? Data columns: from config (default read-only); additional columns: default editable. */
  editable: boolean;
  /** Predefined additional column (no value in the input rows). */
  additional: boolean;
  inputType: 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'textarea';
  required: boolean;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
}

/** Cached editing state (draft), stored under `resume_state.draft`. */
export interface WorkflowInteractionDraft {
  rows: Array<Record<string, unknown>>;
  savedBy: string;
  savedAt: string;
}

function toColumn(
  key: string,
  cfg: WorkflowInteractionColumn | undefined,
  forceAdditional: boolean
): InteractionColumn {
  const additional = forceAdditional || !!cfg?.additional;
  const col: InteractionColumn = {
    key,
    label: cfg?.label ?? key,
    // Additional columns are editable by default (they are meant to be filled), data columns read-only.
    editable: cfg?.editable ?? additional,
    additional,
    inputType: cfg?.inputType ?? 'text',
    required: cfg?.required ?? false,
  };
  if (cfg?.options) col.options = cfg.options;
  if (cfg?.min !== undefined) col.min = cfg.min;
  if (cfg?.max !== undefined) col.max = cfg.max;
  if (cfg?.pattern !== undefined) col.pattern = cfg.pattern;
  return col;
}

/**
 * Merge: every column occurring in the input rows (order of first occurrence) plus the additional
 * columns declared in the step config (`additional` or config keys that are in no row).
 * Config entries for existing data keys override label/editability/input type.
 */
export function buildInteractionColumns(
  rows: Array<Record<string, unknown>>,
  configColumns: WorkflowInteractionColumn[] | undefined
): InteractionColumn[] {
  const cfg = new Map((configColumns ?? []).map((c) => [c.key, c]));
  const seen = new Set<string>();
  const out: InteractionColumn[] = [];

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    for (const key of Object.keys(row)) {
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(toColumn(key, cfg.get(key), false));
    }
  }
  for (const c of configColumns ?? []) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    out.push(toColumn(c.key, c, true));
  }
  return out;
}

function asKey(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

/**
 * Target vars key of the collected output: explicit `outputKey`, else `inputKey`, else `interactionResult`.
 * `node` is the raw graph node (record), so that the `start` node without these fields passes too.
 */
export function resolveInteractionOutputKey(node: Record<string, unknown>): string {
  // With a contract, `inputKey` is meaningless — the output would otherwise overwrite the input variable.
  if (hasTaskContract(node as TaskNode)) return asKey(node['outputKey']) || 'interactionResult';
  return asKey(node['outputKey']) || asKey(node['inputKey']) || 'interactionResult';
}

/**
 * Writes the output collected on approve/reject into the run variables (mutates `vars`). The
 * `rows` part lands directly under the output key (so that follow-up steps like `for_each`/`transform` consume it as a
 * rows array); if `rows` is missing, the whole output is stored. No-op without `output` (so the
 * engine call stays type-free for every paused node — see ADR 0037 / engine-dispatch.test.ts).
 */
export function applyInteractionOutput(
  vars: Record<string, unknown>,
  node: Record<string, unknown>,
  output: Record<string, unknown> | undefined
): void {
  if (!output) return;
  const key = resolveInteractionOutputKey(node);
  // With a task contract (ADR 0415) the output is an object per field — even if a field
  // happens to be called `rows`. Without a contract it stays with the grid: the rows directly.
  if (hasTaskContract(node as TaskNode)) {
    vars[key] = output;
    return;
  }
  const rows = output['rows'];
  vars[key] = Array.isArray(rows) ? rows : output;
}

/** The input rows of a waiting `user_interaction` node from the stored variables. */
export function interactionInputRows(
  vars: Record<string, unknown>,
  node: { inputKey?: string }
): InteractionRow[] {
  const raw = node.inputKey ? vars[node.inputKey] : undefined;
  return (Array.isArray(raw) ? raw : []).filter(
    (r): r is InteractionRow => !!r && typeof r === 'object' && !Array.isArray(r)
  );
}

/**
 * Checks a human's return against the waiting step:
 * the same rule as in the element, binding here. `checkCells: false` when saving a draft —
 * a draft may be incomplete, but it too gets its read-only values from the input.
 * Throws `INTERACTION_INVALID` with every finding in `details.issues`.
 */
export function checkInteractionReturn(
  vars: Record<string, unknown>,
  node: {
    inputKey?: string;
    columns?: WorkflowInteractionColumn[];
    allowAddRows?: boolean;
    allowDeleteRows?: boolean;
  },
  submitted: unknown,
  checkCells: boolean
): InteractionRow[] {
  const input = interactionInputRows(vars, node);
  const columns = buildInteractionColumns(input, node.columns);
  const result = sanitizeInteractionReturn(input, submitted, columns, {
    allowAddRows: node.allowAddRows !== false,
    allowDeleteRows: node.allowDeleteRows !== false,
    checkCells,
  });
  if (result.issues.length > 0) {
    throw new AppError(
      400,
      'INTERACTION_INVALID',
      'The returned rows do not match the waiting step',
      { issues: result.issues }
    );
  }
  return result.rows;
}
