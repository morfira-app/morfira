/**
 * Excel-compatible clipboard and fill-handle behavior for the `spreadsheet` element (pure).
 * The clipboard format is TSV (tab between columns, line break between rows) — exactly
 * what Excel/LibreOffice/Google Sheets produce on copy and expect on paste.
 */

import { normalizeRange, type CellPos, type CellRange } from './selection.js';

/** Serializes a cell range as TSV (for the clipboard). */
export function serializeRange(cells: string[][], range: CellRange): string {
  const n = normalizeRange(range);
  const lines: string[] = [];
  for (let r = n.r1; r <= n.r2; r++) {
    const row = cells[r] ?? [];
    const cols: string[] = [];
    for (let c = n.c1; c <= n.c2; c++) {
      cols.push(row[c] ?? '');
    }
    lines.push(cols.join('\t'));
  }
  return lines.join('\n');
}

/**
 * Parses clipboard text (TSV) into a cell matrix. Tolerates CRLF/CR and a single
 * trailing line break (common with spreadsheet copy). Plain text without tabs/
 * line breaks becomes a 1×1 matrix.
 */
export function parseClipboard(text: string): string[][] {
  const normalized = text.replace(/\r\n?/g, '\n');
  const trimmed = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  if (trimmed === '') return [['']];
  return trimmed.split('\n').map((line) => line.split('\t'));
}

/** Makes sure the matrix is at least `rows` × `cols` in size (filling with empty cells). */
function grow(cells: string[][], rows: number, cols: number): string[][] {
  const width = Math.max(
    cols,
    cells.reduce((m, r) => Math.max(m, r.length), 0)
  );
  const height = Math.max(rows, cells.length);
  const out: string[][] = [];
  for (let r = 0; r < height; r++) {
    const existing = cells[r] ?? [];
    out.push(Array.from({ length: width }, (_, c) => existing[c] ?? ''));
  }
  return out;
}

/**
 * Inserts a parsed matrix from the anchor on and returns a new cell matrix; the grid grows
 * downward/rightward as needed. Does not modify the input.
 */
export function applyPaste(cells: string[][], anchor: CellPos, pasted: string[][]): string[][] {
  const needRows = anchor.row + pasted.length;
  const needCols = anchor.col + pasted.reduce((m, r) => Math.max(m, r.length), 0);
  const out = grow(cells, needRows, needCols).map((r) => [...r]);
  pasted.forEach((row, dr) => {
    row.forEach((value, dc) => {
      const targetRow = out[anchor.row + dr];
      if (targetRow) targetRow[anchor.col + dc] = value;
    });
  });
  return out;
}

/**
 * Fill handle: tiles the source block over the (larger) target range — Excel-style filling
 * by modulo, so that the source block itself stays unchanged and is continued
 * in both directions. Returns a new matrix.
 */
export function fillRange(cells: string[][], source: CellRange, target: CellRange): string[][] {
  const s = normalizeRange(source);
  const t = normalizeRange(target);
  const srcRows = s.r2 - s.r1 + 1;
  const srcCols = s.c2 - s.c1 + 1;
  const out = grow(cells, t.r2 + 1, t.c2 + 1).map((r) => [...r]);
  // Anchor the modulo at the source origin (normalized to positive), so that the source block is continued identically when dragging in
  // any direction — also upward/leftward — and itself stays unchanged.
  for (let r = t.r1; r <= t.r2; r++) {
    for (let c = t.c1; c <= t.c2; c++) {
      const sr = s.r1 + ((((r - s.r1) % srcRows) + srcRows) % srcRows);
      const sc = s.c1 + ((((c - s.c1) % srcCols) + srcCols) % srcCols);
      const value = cells[sr]?.[sc] ?? '';
      const targetRow = out[r];
      if (targetRow) targetRow[c] = value;
    }
  }
  return out;
}
