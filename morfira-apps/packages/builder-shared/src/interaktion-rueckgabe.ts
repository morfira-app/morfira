/**
 * What a human may return at a `user_interaction` wait point.
 *
 * Until now only the browser checked: read-only columns, required fields, limits and whether rows
 * may be added or dropped. The server stored the rows unchecked under the output key — an assigned
 * user could, with a direct call, also change the values of the earlier steps that he was only
 * meant to see. These functions are the one rule for both sides: the element checks with them
 * before submitting, the server before resuming.
 *
 * Rows carry their origin in `__row` (index of the input row). A row with a mark gets its
 * read-only values **from the input**, not from the request; one without a mark is new and
 * brings only editable fields. Whatever is not known as a column is dropped.
 */

/** Field name of the origin mark of a row (index in the input rows). */
export const INTERACTION_ROW_MARK = '__row';

export type InteractionInputType = 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'textarea';

/** A resolved column of the interaction (server `buildInteractionColumns`, element grid). */
export interface InteractionColumnRule {
  key: string;
  editable: boolean;
  inputType: InteractionInputType;
  required: boolean;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
}

export type InteractionCellError = 'required' | 'number' | 'min' | 'max' | 'pattern' | 'option';

export type InteractionRow = Record<string, unknown>;

/**
 * Checks a cell value against its column. The same rule as the table's inline editor
 * (`validateEditValue`), plus the choice values of a `select` column — in the browser the
 * select offers only those, on the server any value can arrive.
 */
export function checkInteractionCell(
  col: InteractionColumnRule,
  raw: unknown
): InteractionCellError | null {
  if (col.inputType === 'checkbox') return null;
  const value = raw === null || raw === undefined ? '' : String(raw);
  const trimmed = value.trim();
  if (trimmed === '') return col.required ? 'required' : null;

  if (col.inputType === 'number') {
    const n = Number(trimmed);
    if (Number.isNaN(n)) return 'number';
    if (col.min !== undefined && n < col.min) return 'min';
    if (col.max !== undefined && n > col.max) return 'max';
  }
  if (col.inputType === 'select' && col.options && !col.options.includes(trimmed)) {
    return 'option';
  }
  if (col.pattern) {
    try {
      if (!new RegExp(`^(?:${col.pattern})$`).test(trimmed)) return 'pattern';
    } catch {
      // A broken pattern in the configuration blocks nobody — as in the table editor.
    }
  }
  return null;
}

/** An editable value in the type of its column (number → number or `null`, checkmark → boolean). */
export function coerceInteractionValue(col: InteractionColumnRule, value: unknown): unknown {
  if (col.inputType === 'checkbox') return value === true || value === 'true';
  if (col.inputType === 'number') {
    if (value === '' || value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : value;
  }
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : String(value);
}

export type InteractionReturnIssue =
  | { code: 'not_rows' }
  | { code: 'row_not_object'; row: number }
  | { code: 'unknown_row'; row: number }
  | { code: 'duplicate_row'; row: number }
  | { code: 'add_not_allowed'; row: number }
  | { code: 'delete_not_allowed'; missing: number[] }
  | { code: 'cell'; row: number; key: string; error: InteractionCellError };

export interface InteractionReturnOptions {
  allowAddRows: boolean;
  allowDeleteRows: boolean;
  /** Check cells (resume) or only clean up (save draft). */
  checkCells: boolean;
}

export interface InteractionReturnResult {
  /** Cleaned rows, **with** origin mark (for the draft). */
  rows: InteractionRow[];
  issues: InteractionReturnIssue[];
}

function markOf(row: InteractionRow, inputCount: number): number | null | 'invalid' {
  if (!(INTERACTION_ROW_MARK in row)) return null;
  const mark = row[INTERACTION_ROW_MARK];
  if (typeof mark !== 'number' || !Number.isInteger(mark) || mark < 0 || mark >= inputCount) {
    return 'invalid';
  }
  return mark;
}

/**
 * Cleans the returned rows against input and columns and reports what is not allowed. The
 * read-only values of a row always come from the input — even if no check triggers, a changed
 * read-only value never reaches the run.
 */
export function sanitizeInteractionReturn(
  input: InteractionRow[],
  submitted: unknown,
  columns: InteractionColumnRule[],
  opts: InteractionReturnOptions
): InteractionReturnResult {
  if (!Array.isArray(submitted)) return { rows: [], issues: [{ code: 'not_rows' }] };

  const editable = columns.filter((c) => c.editable);
  const issues: InteractionReturnIssue[] = [];
  const seen = new Set<number>();
  const rows: InteractionRow[] = [];

  submitted.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      issues.push({ code: 'row_not_object', row: index });
      return;
    }
    const row = raw as InteractionRow;
    const mark = markOf(row, input.length);
    if (mark === 'invalid') {
      issues.push({ code: 'unknown_row', row: index });
      return;
    }
    if (mark !== null && seen.has(mark)) {
      issues.push({ code: 'duplicate_row', row: index });
      return;
    }
    if (mark === null && !opts.allowAddRows) {
      issues.push({ code: 'add_not_allowed', row: index });
      return;
    }

    const clean: InteractionRow = mark !== null ? { ...input[mark] } : {};
    for (const col of editable) {
      if (col.key in row) clean[col.key] = coerceInteractionValue(col, row[col.key]);
      else if (mark === null) clean[col.key] = coerceInteractionValue(col, undefined);
    }
    if (mark !== null) {
      seen.add(mark);
      clean[INTERACTION_ROW_MARK] = mark;
    }

    if (opts.checkCells) {
      for (const col of editable) {
        const error = checkInteractionCell(col, clean[col.key]);
        if (error) issues.push({ code: 'cell', row: index, key: col.key, error });
      }
    }
    rows.push(clean);
  });

  if (!opts.allowDeleteRows) {
    const missing = input.map((_, i) => i).filter((i) => !seen.has(i));
    if (missing.length > 0) issues.push({ code: 'delete_not_allowed', missing });
  }
  return { rows, issues };
}

/** Input rows with origin mark, as the element receives them. */
export function markInteractionRows(input: InteractionRow[]): InteractionRow[] {
  return input.map((row, i) => ({ ...row, [INTERACTION_ROW_MARK]: i }));
}

/** Rows without origin mark, as follow-up steps read them. */
export function unmarkInteractionRows(rows: InteractionRow[]): InteractionRow[] {
  return rows.map((row) => {
    const { [INTERACTION_ROW_MARK]: _mark, ...rest } = row;
    return rest;
  });
}
