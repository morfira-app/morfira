/**
 * Range/cursor math for the `spreadsheet` element (pure). Separates the selection and
 * keyboard navigation logic from the renderer so that it stays testable in isolation (coding rule 31).
 */

export interface CellPos {
  row: number;
  col: number;
}

export interface CellRange {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** Clamps `n` to the interval [min, max]. */
export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** Brings a range into normal form (r1 ≤ r2, c1 ≤ c2). */
export function normalizeRange(range: CellRange): CellRange {
  return {
    r1: Math.min(range.r1, range.r2),
    c1: Math.min(range.c1, range.c2),
    r2: Math.max(range.r1, range.r2),
    c2: Math.max(range.c1, range.c2),
  };
}

/** Range spanned by the two corner points (anchor + current position). */
export function rangeFromPositions(anchor: CellPos, focus: CellPos): CellRange {
  return normalizeRange({ r1: anchor.row, c1: anchor.col, r2: focus.row, c2: focus.col });
}

/** Range that covers only a single cell. */
export function singleCellRange(pos: CellPos): CellRange {
  return { r1: pos.row, c1: pos.col, r2: pos.row, c2: pos.col };
}

/** Is (row,col) inside the (not necessarily normalized) range? */
export function isInRange(range: CellRange, row: number, col: number): boolean {
  const n = normalizeRange(range);
  return row >= n.r1 && row <= n.r2 && col >= n.c1 && col <= n.c2;
}

/** Number of rows / columns of a range. */
export function rangeRowCount(range: CellRange): number {
  const n = normalizeRange(range);
  return n.r2 - n.r1 + 1;
}
export function rangeColCount(range: CellRange): number {
  const n = normalizeRange(range);
  return n.c2 - n.c1 + 1;
}

/** All cell positions of a range (normalized, row by row). */
export function cellsInRange(range: CellRange): CellPos[] {
  const n = normalizeRange(range);
  const out: CellPos[] = [];
  for (let row = n.r1; row <= n.r2; row++) {
    for (let col = n.c1; col <= n.c2; col++) {
      out.push({ row, col });
    }
  }
  return out;
}

export type NavKey =
  | 'ArrowUp'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'Tab'
  | 'ShiftTab'
  | 'Enter'
  | 'ShiftEnter';

/**
 * Moves the cursor by one cell. Tab jumps to the next row at the end of a row (column 0),
 * Enter analogously column by column — as in a spreadsheet. Stays within the bounds.
 */
export function moveCursor(pos: CellPos, key: NavKey, maxRow: number, maxCol: number): CellPos {
  let { row, col } = pos;
  switch (key) {
    case 'ArrowUp':
      row -= 1;
      break;
    case 'ArrowDown':
    case 'Enter':
      row += 1;
      break;
    case 'ArrowLeft':
      col -= 1;
      break;
    case 'ArrowRight':
      col += 1;
      break;
    case 'Tab':
      col += 1;
      if (col > maxCol) {
        col = 0;
        row = Math.min(row + 1, maxRow);
      }
      break;
    case 'ShiftTab':
      col -= 1;
      if (col < 0) {
        col = maxCol;
        row = Math.max(row - 1, 0);
      }
      break;
    case 'ShiftEnter':
      row -= 1;
      break;
  }
  return { row: clamp(row, 0, maxRow), col: clamp(col, 0, maxCol) };
}
