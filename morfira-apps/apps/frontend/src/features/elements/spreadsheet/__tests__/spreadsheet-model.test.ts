// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  columnLetter,
  toCellString,
  coerceCell,
  defaultColumns,
  buildSheet,
  setCell,
  addRow,
  addColumn,
  removeRow,
  removeColumn,
  ensureSize,
  withCells,
  sheetToRows,
} from '../spreadsheet-model.js';

describe('columnLetter', () => {
  it('maps indices to spreadsheet column letters', () => {
    expect(columnLetter(0)).toBe('A');
    expect(columnLetter(25)).toBe('Z');
    expect(columnLetter(26)).toBe('AA');
    expect(columnLetter(27)).toBe('AB');
    expect(columnLetter(51)).toBe('AZ');
    expect(columnLetter(52)).toBe('BA');
  });
});

describe('toCellString / coerceCell', () => {
  it('stringifies values for cells', () => {
    expect(toCellString(null)).toBe('');
    expect(toCellString(undefined)).toBe('');
    expect(toCellString(42)).toBe('42');
    expect(toCellString({ a: 1 })).toBe('{"a":1}');
  });

  it('coerces cells back: empty→null, numeric→number, else string', () => {
    expect(coerceCell('')).toBeNull();
    expect(coerceCell('  ')).toBeNull();
    expect(coerceCell('42')).toBe(42);
    expect(coerceCell('-3.5')).toBe(-3.5);
    expect(coerceCell('007')).toBe(7);
    expect(coerceCell('1a')).toBe('1a');
    expect(coerceCell('hello')).toBe('hello');
  });
});

describe('buildSheet', () => {
  it('infers columns and cells from data rows', () => {
    const sheet = buildSheet({
      name: 'S1',
      rows: [
        { id: 1, name: 'Anna' },
        { id: 2, name: 'Bob', extra: 'x' },
      ],
    });
    expect(sheet.columns.map((c) => c.key)).toEqual(['id', 'name', 'extra']);
    expect(sheet.cells[0]).toEqual(['1', 'Anna', '']);
    expect(sheet.cells[1]).toEqual(['2', 'Bob', 'x']);
  });

  it('uses explicit columns when provided', () => {
    const sheet = buildSheet({
      name: 'S1',
      columns: [
        { key: 'a', title: 'A' },
        { key: 'b', title: 'B' },
      ],
      rows: [{ a: 'x', b: 'y', c: 'ignored' }],
    });
    expect(sheet.columns.map((c) => c.key)).toEqual(['a', 'b']);
    expect(sheet.cells[0]).toEqual(['x', 'y']);
  });

  it('builds a blank grid when no data', () => {
    const sheet = buildSheet({ name: 'Blank', blankRows: 3, blankCols: 4 });
    expect(sheet.columns).toHaveLength(4);
    expect(sheet.cells).toHaveLength(3);
    expect(sheet.cells[0]).toEqual(['', '', '', '']);
    expect(defaultColumns(2).map((c) => c.title)).toEqual(['A', 'B']);
  });
});

describe('cell + structural mutations (immutable)', () => {
  const base = buildSheet({ name: 'S', blankRows: 2, blankCols: 2 });

  it('setCell updates one cell without mutating the source', () => {
    const next = setCell(base, 0, 1, 'hi');
    expect(next.cells[0]).toEqual(['', 'hi']);
    expect(base.cells[0]).toEqual(['', '']); // unchanged
  });

  it('setCell grows the grid to reach an out-of-bounds cell', () => {
    const next = setCell(base, 4, 3, 'z');
    expect(next.cells).toHaveLength(5);
    expect(next.columns).toHaveLength(4);
    expect(next.cells[4]?.[3]).toBe('z');
  });

  it('addRow / addColumn extend the grid', () => {
    const r = addRow(base);
    expect(r.cells).toHaveLength(3);
    const c = addColumn(base);
    expect(c.columns).toHaveLength(3);
    expect(c.cells[0]).toHaveLength(3);
  });

  it('removeRow / removeColumn keep at least one', () => {
    const oneRow = buildSheet({ name: 'S', blankRows: 1, blankCols: 1 });
    expect(removeRow(oneRow, 0).cells).toHaveLength(1);
    expect(removeColumn(oneRow, 0).columns).toHaveLength(1);
    const twoCol = removeColumn(base, 0);
    expect(twoCol.columns).toHaveLength(1);
    expect(twoCol.cells[0]).toHaveLength(1);
  });

  it('addColumn generates a non-colliding key', () => {
    const c = addColumn(base);
    const keys = c.columns.map((col) => col.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('ensureSize / withCells', () => {
  it('ensureSize pads rows and columns', () => {
    const sheet = buildSheet({ name: 'S', blankRows: 1, blankCols: 1 });
    const grown = ensureSize(sheet, 3, 3);
    expect(grown.cells).toHaveLength(3);
    expect(grown.columns).toHaveLength(3);
    expect(grown.cells[2]).toEqual(['', '', '']);
  });

  it('withCells adds columns to match a wider matrix', () => {
    const sheet = buildSheet({ name: 'S', blankRows: 1, blankCols: 2 });
    const next = withCells(sheet, [
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
    ]);
    expect(next.columns).toHaveLength(3);
    expect(next.cells[1]).toEqual(['d', 'e', 'f']);
  });
});

describe('sheetToRows', () => {
  it('maps cells back to records keyed by column, coercing values', () => {
    const sheet = buildSheet({
      name: 'S',
      columns: [
        { key: 'id', title: 'id' },
        { key: 'name', title: 'name' },
      ],
      rows: [
        { id: 1, name: 'Anna' },
        { id: 2, name: 'Bob' },
      ],
    });
    expect(sheetToRows(sheet)).toEqual([
      { id: 1, name: 'Anna' },
      { id: 2, name: 'Bob' },
    ]);
  });

  it('skips fully-empty rows', () => {
    const sheet = buildSheet({ name: 'S', blankRows: 3, blankCols: 2 });
    const filled = setCell(sheet, 1, 0, 'x');
    expect(sheetToRows(filled)).toEqual([{ col1: 'x', col2: null }]);
  });
});

describe('sheetToCsv (ADR 0051)', () => {
  it('quotes per RFC 4180 and prefers the computed display matrix', async () => {
    const { sheetToCsv, buildSheet } = await import('../spreadsheet-model.js');
    const sheet = buildSheet({
      name: 'S',
      rows: [{ name: 'A,B', note: 'sagt "hi"' }],
    });
    expect(sheetToCsv(sheet)).toBe('name,note\n"A,B","sagt ""hi"""');
    expect(sheetToCsv(sheet, [['X', 'Y']])).toBe('name,note\nX,Y');
  });
});

describe('comfort helpers (ADR 0052)', () => {
  it('setColumnWidth clamps and stays immutable', async () => {
    const { setColumnWidth, buildSheet } = await import('../spreadsheet-model.js');
    const sheet = buildSheet({ name: 'S', blankRows: 1, blankCols: 2 });
    const resized = setColumnWidth(sheet, 0, 220.4);
    expect(resized.columns[0]?.width).toBe(220);
    expect(setColumnWidth(sheet, 0, 5).columns[0]?.width).toBe(40);
    expect(sheet.columns[0]?.width).toBeUndefined();
  });

  it('findCell wraps around and matches case-insensitively', async () => {
    const { findCell } = await import('../spreadsheet-model.js');
    const cells = [
      ['Alpha', 'beta'],
      ['gamma', 'ALPHABET'],
    ];
    expect(findCell(cells, 'alpha')).toEqual({ row: 0, col: 0 });
    expect(findCell(cells, 'alpha', { row: 0, col: 0 })).toEqual({ row: 1, col: 1 });
    expect(findCell(cells, 'alpha', { row: 1, col: 1 })).toEqual({ row: 0, col: 0 });
    expect(findCell(cells, 'zzz')).toBeNull();
    expect(findCell(cells, '  ')).toBeNull();
  });

  it('replaceAllCells counts all occurrences and escapes regex chars', async () => {
    const { replaceAllCells, buildSheet } = await import('../spreadsheet-model.js');
    const sheet = buildSheet({ name: 'S', rows: [{ a: 'x.y x.y', b: 'X.Y' }] });
    const { sheet: out, count } = replaceAllCells(sheet, 'x.y', 'Z');
    expect(count).toBe(3);
    expect(out.cells[0]).toEqual(['Z Z', 'Z']);
    expect(replaceAllCells(sheet, '', 'Z').count).toBe(0);
  });
});
