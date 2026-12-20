import { checkInteractionCell } from '@morfira/builder-shared';
import { type EditConfigDef } from '../table/table-edit.js';

/**
 * Pure grid logic for the `workflow-interaction` element (tested). Columns come from the server
 * (`buildInteractionColumns`); here only the creation of empty rows, the per-cell validation (shared
 * with the server via `checkInteractionCell` from `@morfira/builder-shared`) and the type coercion
 * before submitting. No React/DOM here.
 */

/** An interaction column delivered by the server, ready to render (mirrors the backend counterpart). */
export interface InteractionColumn {
  key: string;
  label: string;
  editable: boolean;
  additional: boolean;
  inputType: 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'textarea';
  required: boolean;
  options?: string[];
  min?: number;
  max?: number;
  pattern?: string;
}

export type GridRow = Record<string, unknown>;

/** Empty row: every editable column initialized ('' or `false` for checkbox). */
export function blankRow(columns: InteractionColumn[]): GridRow {
  const row: GridRow = {};
  for (const col of columns) {
    if (col.editable) row[col.key] = col.inputType === 'checkbox' ? false : '';
  }
  return row;
}

/** Translates an interaction column into the validation config of the `table` inline editor. */
export function toEditConfig(col: InteractionColumn): EditConfigDef {
  const cfg: EditConfigDef = { editable: true, inputType: col.inputType, required: col.required };
  if (col.options) cfg.options = col.options;
  if (col.min !== undefined) cfg.min = col.min;
  if (col.max !== undefined) cfg.max = col.max;
  if (col.pattern !== undefined) cfg.pattern = col.pattern;
  return cfg;
}

export interface GridCellError {
  rowIndex: number;
  key: string;
}

/**
 * Validates every editable cell against its column rules; returns the violations (empty = valid).
 * The server checks the same rule when resuming (`checkInteractionCell`)
 * — here only so that the user sees the spot before submitting.
 */
export function validateGrid(rows: GridRow[], columns: InteractionColumn[]): GridCellError[] {
  const errors: GridCellError[] = [];
  const editable = columns.filter((c) => c.editable && c.inputType !== 'checkbox');
  rows.forEach((row, rowIndex) => {
    for (const col of editable) {
      if (checkInteractionCell(col, row[col.key])) errors.push({ rowIndex, key: col.key });
    }
  });
  return errors;
}

/** Coercion of editable cells before submitting (number → Number|null, checkbox → boolean). */
export function serializeRows(rows: GridRow[], columns: InteractionColumn[]): GridRow[] {
  const byKey = new Map(columns.map((c) => [c.key, c]));
  return rows.map((row) => {
    const out: GridRow = { ...row };
    for (const [key, col] of byKey) {
      if (!col.editable) continue;
      const v = out[key];
      if (col.inputType === 'number') {
        out[key] = v === '' || v === null || v === undefined ? null : Number(v);
      } else if (col.inputType === 'checkbox') {
        out[key] = !!v;
      }
    }
    return out;
  });
}
