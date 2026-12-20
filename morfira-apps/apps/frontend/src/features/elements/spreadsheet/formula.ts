import {
  evaluateFormula,
  isFormulaError,
  parseFormula,
  type CellResult,
  type FormulaValue,
} from '@morfira/builder-shared';
import { columnLetter } from './spreadsheet-model.js';

/**
 * Formula evaluation of the `spreadsheet` element (ADR 0049). Language, parser, evaluator and
 * function registry have been shared in `@morfira/builder-shared` since ADR 0310 (`formel.ts`,
 * context `zellen`); what remains here is what only the sheet needs: cell names and the calculation of a
 * whole sheet.
 *
 * `computeSheet` resolves formula cells via DFS with memo and cycle detection (`#CYCLE!`); errors
 * are Excel-style error values and propagate through dependent cells.
 */
export {
  isFormulaError,
  parseCellRef,
  parseFormula,
  registerFormulaFunction,
  listFormulaFunctions,
  type CellResult,
  type FormulaError,
  type FormulaValue,
} from '@morfira/builder-shared';

/** A cell is a formula if its raw value begins with `=` (Excel convention). */
export function isFormula(raw: string): boolean {
  return raw.startsWith('=');
}

/** Inverse of `parseCellRef`: `{row:6,col:1}` → `B7`. */
export function cellRefName(row: number, col: number): string {
  return `${columnLetter(col)}${row + 1}`;
}

export interface ComputedSheet {
  /** Display matrix: formula cells show their result, all others the raw value. */
  display: string[][];
  /** Calculated values per cell (non-formula cells coerced like `coerceCell`). */
  values: CellResult[][];
  /** Non-empty cells under their Excel name (`B7`) — basis of the token output. */
  byName: Record<string, FormulaValue>;
}

export function formatResult(v: CellResult): string {
  if (isFormulaError(v)) return v.error;
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number')
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
  return v;
}

export function computeSheet(cells: string[][]): ComputedSheet {
  const memo = new Map<string, CellResult>();
  const visiting = new Set<string>();

  const rawAt = (row: number, col: number): string => cells[row]?.[col] ?? '';

  const compute = (row: number, col: number): CellResult => {
    const key = `${row}:${col}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    if (visiting.has(key)) return { error: '#CYCLE!' };

    const raw = rawAt(row, col);
    let result: CellResult;
    if (isFormula(raw)) {
      visiting.add(key);
      try {
        result = evaluateFormula(parseFormula(raw.slice(1), 'zellen'), {
          kontext: 'zellen',
          getCell: compute,
        });
      } catch {
        result = { error: '#ERROR!' };
      }
      visiting.delete(key);
    } else {
      const trimmed = raw.trim();
      if (trimmed === '') result = null;
      else if (/^-?\d+(\.\d+)?$/.test(trimmed) && Number.isFinite(Number(trimmed))) {
        result = Number(trimmed);
      } else result = raw;
    }
    memo.set(key, result);
    return result;
  };

  const values: CellResult[][] = cells.map((row, ri) => row.map((_, ci) => compute(ri, ci)));
  const display: string[][] = cells.map((row, ri) =>
    row.map((raw, ci) => (isFormula(raw) ? formatResult(values[ri]![ci]!) : raw))
  );
  const byName: Record<string, FormulaValue> = {};
  values.forEach((row, ri) =>
    row.forEach((v, ci) => {
      if (v === null) return;
      byName[cellRefName(ri, ci)] = isFormulaError(v) ? v.error : v;
    })
  );
  return { display, values, byName };
}
