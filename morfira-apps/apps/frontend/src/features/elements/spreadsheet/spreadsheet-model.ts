/**
 * Grid model for the `spreadsheet` element (pure, framework-free — modeled on `table/*.ts`).
 *
 * A sheet is a grid of string cells (`cells[row][col]`, Excel-style: every
 * cell is text) plus column metadata. The helpers are immutable: mutations return a
 * new `SheetState`, so that React state updates stay clean. The DB persists nothing
 * of this directly — the element exposes its state as an element value (`sheetToRows`) or via
 * an optional save action (coding rule 15 / ADR 0002).
 */

import { neutralizeCsvFormula } from '@morfira/builder-shared';

export interface SpreadsheetColumn {
  /** Stable field key (object key in `sheetToRows`). */
  key: string;
  /** Displayed column title (field name or letter). */
  title: string;
  /** Optional column width in pixels. */
  width?: number;
  /** Display format (ADR 0050): number | currency | percent | date — default text. */
  format?: 'text' | 'number' | 'currency' | 'percent' | 'date';
  /** Validation type (ADR 0050): marks mismatching values, never blocks input. */
  type?: 'text' | 'number' | 'date' | 'select';
  /** Allowed values for `type: 'select'`. */
  options?: string[];
}

export interface SheetState {
  name: string;
  columns: SpreadsheetColumn[];
  /** Row-major axis: `cells[rowIndex][colIndex]`. */
  cells: string[][];
  /** Cell comments (ADR 0053) under the key `row:col`. */
  comments?: Record<string, { text: string; author: string; at: string }>;
  /** Cell styles (ADR 0050) under the key `row:col` — sparse matrix. */
  styles?: Record<
    string,
    {
      bold?: boolean;
      italic?: boolean;
      align?: 'left' | 'center' | 'right';
      tone?: 'red' | 'green' | 'amber' | 'blue';
    }
  >;
}

/** 0 → `A`, 25 → `Z`, 26 → `AA`, … (the usual spreadsheet column letters). */
export function columnLetter(index: number): string {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Converts any data value into a cell string (object → JSON, null → ''). */
export function toCellString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }
  return String(value);
}

/**
 * Coerces a cell string back into a data value for the element value/save:
 * empty → null, plain number → Number, otherwise the string. Deliberately conservative (no bool/date
 * magic), so that downstream SQL/aggregation consumers get something predictable.
 */
export function coerceCell(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return value;
}

/** Creates `count` default columns with letter titles (empty grid). */
export function defaultColumns(count: number): SpreadsheetColumn[] {
  return Array.from({ length: Math.max(1, count) }, (_, i) => ({
    key: `col${i + 1}`,
    title: columnLetter(i),
  }));
}

/** Collects column keys in order of first appearance across all rows. */
function inferColumns(rows: Record<string, unknown>[]): SpreadsheetColumn[] {
  const seen = new Set<string>();
  const cols: SpreadsheetColumn[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    for (const key of Object.keys(row)) {
      if (seen.has(key)) continue;
      seen.add(key);
      cols.push({ key, title: key });
    }
  }
  return cols.length > 0 ? cols : defaultColumns(1);
}

/** Empty grid of `rows` × `cols` empty cells. */
function blankCells(rows: number, cols: number): string[][] {
  return Array.from({ length: Math.max(1, rows) }, () =>
    Array.from({ length: Math.max(1, cols) }, () => '')
  );
}

/**
 * Builds a sheet either from data source rows OR as an empty grid.
 * Column precedence: explicit `columns` → derived from `rows` → default letters.
 */
export function buildSheet(opts: {
  name: string;
  rows?: Record<string, unknown>[];
  columns?: SpreadsheetColumn[];
  blankRows?: number;
  blankCols?: number;
}): SheetState {
  const rows = opts.rows ?? [];
  const hasData = rows.length > 0;

  const columns =
    opts.columns && opts.columns.length > 0
      ? opts.columns
      : hasData
        ? inferColumns(rows)
        : defaultColumns(opts.blankCols ?? 8);

  const cells: string[][] = hasData
    ? rows.map((row) =>
        columns.map((col) => toCellString((row as Record<string, unknown>)[col.key]))
      )
    : blankCells(opts.blankRows ?? 20, columns.length);

  return { name: opts.name, columns, cells };
}

/** Sets a cell (immutable); the grid grows as needed up to the target cell. */
export function setCell(sheet: SheetState, row: number, col: number, value: string): SheetState {
  const grown = ensureSize(sheet, row + 1, col + 1);
  const cells = grown.cells.map((r, ri) =>
    ri === row ? r.map((c, ci) => (ci === col ? value : c)) : r
  );
  return { ...grown, cells };
}

/** Inserts an empty row (default: at the end). */
export function addRow(sheet: SheetState, at?: number): SheetState {
  const width = sheet.columns.length;
  const newRow = Array.from({ length: width }, () => '');
  const index = at ?? sheet.cells.length;
  const cells = [...sheet.cells];
  cells.splice(index, 0, newRow);
  return { ...sheet, cells };
}

/** Inserts a column (default: at the end); adds an empty cell in every row. */
export function addColumn(sheet: SheetState, at?: number): SheetState {
  const index = at ?? sheet.columns.length;
  const columns = [...sheet.columns];
  columns.splice(index, 0, { key: nextColumnKey(sheet.columns), title: columnLetter(index) });
  const cells = sheet.cells.map((r) => {
    const copy = [...r];
    copy.splice(index, 0, '');
    return copy;
  });
  return { ...sheet, columns, cells };
}

/** Removes a row (at least one row is kept). */
export function removeRow(sheet: SheetState, index: number): SheetState {
  if (sheet.cells.length <= 1) return sheet;
  return { ...sheet, cells: sheet.cells.filter((_, ri) => ri !== index) };
}

/** Removes a column (at least one column is kept). */
export function removeColumn(sheet: SheetState, index: number): SheetState {
  if (sheet.columns.length <= 1) return sheet;
  return {
    ...sheet,
    columns: sheet.columns.filter((_, ci) => ci !== index),
    cells: sheet.cells.map((r) => r.filter((_, ci) => ci !== index)),
  };
}

/** Renames the sheet (immutable). */
export function renameSheet(sheet: SheetState, name: string): SheetState {
  return { ...sheet, name };
}

/**
 * Makes sure the grid is at least `rows` × `cols` in size (fills with empty cells
 * and adds default columns). Used by `setCell`/paste, so that input outside
 * the current grid extends the sheet automatically.
 */
export function ensureSize(sheet: SheetState, rows: number, cols: number): SheetState {
  let columns = sheet.columns;
  if (cols > columns.length) {
    columns = [...columns];
    for (let i = columns.length; i < cols; i++) {
      columns.push({ key: nextColumnKey(columns), title: columnLetter(i) });
    }
  }
  const width = columns.length;
  const targetRows = Math.max(rows, sheet.cells.length);
  const cells: string[][] = [];
  for (let r = 0; r < targetRows; r++) {
    const existing = sheet.cells[r] ?? [];
    const padded = Array.from({ length: width }, (_, c) => existing[c] ?? '');
    cells.push(padded);
  }
  return { ...sheet, columns, cells };
}

/**
 * Adopts a (possibly grown) cell matrix into a sheet and reconciles columns/width:
 * missing columns are added as default columns, short rows are padded. Bridge between
 * the pure clipboard helpers (`clipboard.ts`, matrix only) and the sheet schema.
 */
export function withCells(sheet: SheetState, cells: string[][]): SheetState {
  const width = cells.reduce((max, r) => Math.max(max, r.length), sheet.columns.length);
  const columns = [...sheet.columns];
  for (let i = columns.length; i < width; i++) {
    columns.push({ key: nextColumnKey(columns), title: columnLetter(i) });
  }
  const normalized = cells.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? ''));
  return { ...sheet, columns, cells: normalized };
}

/**
 * Serializes a sheet as CSV (RFC 4180: quoting for comma/quote/line break),
 * first row = column titles. With `display` (calculated display matrix, ADR 0049) formula
 * cells export their result — as with the element value (ADR 0051).
 */
export function sheetToCsv(sheet: SheetState, display?: string[][]): string {
  // Formula protection before quoting (ADR 0173): without a calculated display a formula cell travels raw
  // (`=SUMME(…)`), and every cell can be typed third-party text — the spreadsheet that opens the
  // file is supposed to read it, not execute it.
  const quote = (raw: string): string => {
    const v = neutralizeCsvFormula(raw);
    return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const lines = [sheet.columns.map((c) => quote(c.title)).join(',')];
  sheet.cells.forEach((row, ri) => {
    const effective = display?.[ri] ?? row;
    lines.push(sheet.columns.map((_, ci) => quote(effective[ci] ?? '')).join(','));
  });
  return lines.join('\n');
}

/** Creates a column key that collides with no existing one (`colN`). */
function nextColumnKey(columns: SpreadsheetColumn[]): string {
  const used = new Set(columns.map((c) => c.key));
  let i = columns.length + 1;
  let key = `col${i}`;
  while (used.has(key)) {
    i++;
    key = `col${i}`;
  }
  return key;
}

/**
 * Converts a sheet back into record rows (`column.key → coerce(cell)`), for the
 * element value and the save action. Completely empty rows are left out. With `display`
 * (the calculated display matrix of the formula engine, ADR 0049) formula cells are output as their
 * **result** — consumers (save action, SQL, tokens) get values, never `=…`.
 */
export function sheetToRows(sheet: SheetState, display?: string[][]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  sheet.cells.forEach((row, ri) => {
    const effective = display?.[ri] ?? row;
    if (effective.every((c) => (c ?? '').trim() === '')) return;
    const obj: Record<string, unknown> = {};
    sheet.columns.forEach((col, ci) => {
      obj[col.key] = coerceCell(effective[ci] ?? '');
    });
    out.push(obj);
  });
  return out;
}

/** Sets the width of a column in pixels (immutable; < 40 px is clamped to 40, ADR 0052). */
export function setColumnWidth(sheet: SheetState, colIndex: number, width: number): SheetState {
  const clamped = Math.max(40, Math.round(width));
  return {
    ...sheet,
    columns: sheet.columns.map((c, i) => (i === colIndex ? { ...c, width: clamped } : c)),
  };
}

/**
 * Finds the next occurrence (case-insensitive, substring) from the position AFTER `from` —
 * row by row, wrapping to the start (find & replace, ADR 0052). `null` if nothing matches.
 */
export function findCell(
  cells: string[][],
  term: string,
  from?: { row: number; col: number }
): { row: number; col: number } | null {
  const needle = term.trim().toLowerCase();
  if (!needle) return null;
  const total = cells.length;
  const width = cells.reduce((m, r) => Math.max(m, r.length), 0);
  const startIndex = from ? from.row * width + from.col + 1 : 0;
  for (let i = 0; i < total * width; i++) {
    const flat = (startIndex + i) % (total * width);
    const row = Math.floor(flat / width);
    const col = flat % width;
    if ((cells[row]?.[col] ?? '').toLowerCase().includes(needle)) return { row, col };
  }
  return null;
}

/** Replaces all occurrences (case-insensitive) in all cells; returns sheet + hit count. */
export function replaceAllCells(
  sheet: SheetState,
  term: string,
  replacement: string
): { sheet: SheetState; count: number } {
  const needle = term.trim();
  if (!needle) return { sheet, count: 0 };
  const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  let count = 0;
  const cells = sheet.cells.map((row) =>
    row.map((cell) => {
      const matches = cell.match(re);
      if (!matches) return cell;
      count += matches.length;
      return cell.replace(re, replacement);
    })
  );
  return { sheet: { ...sheet, cells }, count };
}

/** Cell comment (ADR 0053): text + author + timestamp, sparse like the style matrix. */
export interface CellComment {
  text: string;
  author: string;
  at: string;
}

/** Sets/removes (empty text) a cell comment (immutable, key `row:col`). */
export function setComment(
  sheet: SheetState,
  row: number,
  col: number,
  text: string,
  author: string
): SheetState {
  const key = `${row}:${col}`;
  const comments = { ...sheet.comments };
  if (text.trim() === '') delete comments[key];
  else comments[key] = { text: text.trim(), author, at: new Date().toISOString() };
  if (Object.keys(comments).length === 0) {
    const next = { ...sheet };
    delete next.comments;
    return next;
  }
  return { ...sheet, comments };
}
