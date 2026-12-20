import {
  checkInteractionCell,
  isTaskFileRef,
  ohnePflicht,
  type InteractionInputType,
  type TaskField,
  type TaskFileRef,
  unmarkInteractionRows,
} from '@morfira/builder-shared';
import { validateGrid, type GridRow, type InteractionColumn } from './interaction-grid.js';

/**
 * Pure form logic of the task (ADR 0415),
 * tested. The server delivers the fields of the contract with their values (`GET …/task`); here
 * only what the browser checks itself before submitting — the same rules as on the server — and how
 * findings of the server become markings. No React/DOM here.
 */

/** A field, as `GET …/task` returns it. */
export interface TaskFieldView extends TaskField {
  value: unknown;
  resolvedColumns?: InteractionColumn[];
}

export interface TaskViewData {
  runId: number;
  workflowName: string;
  nodeId: string | null;
  message: string | null;
  contract: boolean;
  fields: TaskFieldView[];
  hasDraft: boolean;
  canAct: boolean;
  /** Reason: never, on returning, or always required (ADR 0416). */
  requireComment?: 'never' | 'reject' | 'always';
  /** Taken over by, whether the viewer may take over, and the deadline (ADR 0417). */
  claimedBy?: string | null;
  canClaim?: boolean;
  dueAt?: string | null;
}

/** Has the deadline passed? */
export function isOverdue(dueAt: string | null | undefined, jetzt: number = Date.now()): boolean {
  return !!dueAt && new Date(dueAt).getTime() <= jetzt;
}

/** Is a reason missing that the step demands for this decision? */
export function commentMissing(
  pflicht: TaskViewData['requireComment'],
  decision: 'released' | 'rejected',
  comment: string
): boolean {
  if (comment.trim()) return false;
  return pflicht === 'always' || (pflicht === 'reject' && decision === 'rejected');
}

/** Key of a marking: field (`rabatt`) or cell of a grid (`pos:2:menge`). */
export const fieldMark = (key: string) => key;
export const cellMark = (key: string, row: number, col: string) => `${key}:${row}:${col}`;

/**
 * Without the marking of the field `key` — whoever changes a field has corrected it. Grid cells
 * keep their markings: one changed cell does not make the others right.
 */
export function clearMarks(marks: Set<string>, key: string): Set<string> {
  if (!marks.has(fieldMark(key))) return marks;
  const rest = new Set(marks);
  rest.delete(fieldMark(key));
  return rest;
}

/** Checks the values before submitting; returns the markings (empty = valid). */
export function validateTask(
  fields: TaskFieldView[],
  values: Record<string, unknown>,
  vonElementen: ReadonlySet<string> = new Set(),
  /**
   * On returning, required fields do not apply — only the reason (demo finding EA4); type and
   * limits of what is entered do. The server checks the same rule.
   */
  entscheidung: 'released' | 'rejected' = 'released'
): Set<string> {
  const marks = new Set<string>();
  const pflicht = entscheidung !== 'rejected';
  for (const f of fields) {
    if (f.mode === 'show') continue;
    const v = values[f.key];
    if (f.type === 'rows') {
      const rows = Array.isArray(v) ? (v as GridRow[]) : [];
      const spalten = f.resolvedColumns ?? [];
      for (const e of validateGrid(rows, pflicht ? spalten : spalten.map(ohnePflicht))) {
        marks.add(cellMark(f.key, e.rowIndex, e.key));
      }
      continue;
    }
    if (f.type === 'file') {
      if (pflicht && f.required && !isTaskFileRef(v)) marks.add(fieldMark(f.key));
      continue;
    }
    // What another element supplies is checked by the server; nothing visible could be marked here.
    if (vonElementen.has(f.key)) continue;
    const col = {
      key: f.key,
      editable: true,
      inputType: (f.type ?? 'text') as InteractionInputType,
      required: pflicht && (f.required ?? false),
      ...(f.options ? { options: f.options } : {}),
      ...(f.min !== undefined ? { min: f.min } : {}),
      ...(f.max !== undefined ? { max: f.max } : {}),
      ...(f.pattern !== undefined ? { pattern: f.pattern } : {}),
    };
    if (checkInteractionCell(col, v)) marks.add(fieldMark(f.key));
  }
  return marks;
}

/** The findings of the server (`details.issues` on `INTERACTION_INVALID`) as markings. */
export function marksFromServer(details: unknown): Set<string> {
  const out = new Set<string>();
  const issues = (details as { issues?: unknown } | null | undefined)?.issues;
  if (!Array.isArray(issues)) return out;
  for (const raw of issues) {
    const i = raw as {
      code?: unknown;
      key?: unknown;
      issue?: { code?: unknown; row?: unknown; key?: unknown };
    };
    if (i.code === 'field' && typeof i.key === 'string') out.add(fieldMark(i.key));
    if (
      i.code === 'rows' &&
      typeof i.key === 'string' &&
      i.issue?.code === 'cell' &&
      typeof i.issue.row === 'number' &&
      typeof i.issue.key === 'string'
    ) {
      out.add(cellMark(i.key, i.issue.row, i.issue.key));
    }
  }
  return out;
}

/** The initial values of the form: every changeable field with its value from the server. */
export function initialValues(fields: TaskFieldView[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) if (f.mode !== 'show') out[f.key] = f.value;
  return out;
}

/** Values for submitting: numbers and checkmarks in the type of their field; grids with origin mark. */
export function valuesToSend(
  fields: TaskFieldView[],
  values: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.mode === 'show' || !(f.key in values)) continue;
    const v = values[f.key];
    if (f.type === 'number')
      out[f.key] = v === '' || v === null || v === undefined ? null : Number(v);
    else if (f.type === 'checkbox') out[f.key] = v === true;
    else out[f.key] = v;
  }
  return out;
}

/** Rows of a grid without the mark — for displaying read-only grids. */
export function withoutMark(row: GridRow): GridRow {
  return unmarkInteractionRows([row])[0] ?? {};
}

export function fileLabel(ref: TaskFileRef): string {
  const kb = Math.max(1, Math.round(ref.size / 1024));
  return `${ref.filename ?? '—'} · ${kb} KB`;
}
