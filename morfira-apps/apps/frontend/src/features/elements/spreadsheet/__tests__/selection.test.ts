// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  clamp,
  normalizeRange,
  rangeFromPositions,
  singleCellRange,
  isInRange,
  rangeRowCount,
  rangeColCount,
  cellsInRange,
  moveCursor,
} from '../selection.js';

describe('clamp', () => {
  it('bounds a value to [min,max]', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
  });
});

describe('range helpers', () => {
  it('normalizes inverted ranges', () => {
    expect(normalizeRange({ r1: 3, c1: 4, r2: 1, c2: 2 })).toEqual({ r1: 1, c1: 2, r2: 3, c2: 4 });
  });

  it('builds a range from two corners', () => {
    expect(rangeFromPositions({ row: 2, col: 5 }, { row: 0, col: 1 })).toEqual({
      r1: 0,
      c1: 1,
      r2: 2,
      c2: 5,
    });
  });

  it('singleCellRange covers exactly one cell', () => {
    expect(singleCellRange({ row: 2, col: 3 })).toEqual({ r1: 2, c1: 3, r2: 2, c2: 3 });
  });

  it('isInRange respects bounds regardless of orientation', () => {
    const r = { r1: 3, c1: 3, r2: 1, c2: 1 };
    expect(isInRange(r, 2, 2)).toBe(true);
    expect(isInRange(r, 0, 2)).toBe(false);
    expect(isInRange(r, 3, 3)).toBe(true);
  });

  it('counts rows/cols and enumerates cells', () => {
    const r = { r1: 0, c1: 0, r2: 1, c2: 1 };
    expect(rangeRowCount(r)).toBe(2);
    expect(rangeColCount(r)).toBe(2);
    expect(cellsInRange(r)).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 1 },
      { row: 1, col: 0 },
      { row: 1, col: 1 },
    ]);
  });
});

describe('moveCursor', () => {
  const maxRow = 4;
  const maxCol = 3;

  it('moves with arrows and stays in bounds', () => {
    expect(moveCursor({ row: 0, col: 0 }, 'ArrowUp', maxRow, maxCol)).toEqual({ row: 0, col: 0 });
    expect(moveCursor({ row: 0, col: 0 }, 'ArrowDown', maxRow, maxCol)).toEqual({ row: 1, col: 0 });
    expect(moveCursor({ row: 0, col: 3 }, 'ArrowRight', maxRow, maxCol)).toEqual({
      row: 0,
      col: 3,
    });
  });

  it('Enter moves down, ShiftEnter up', () => {
    expect(moveCursor({ row: 1, col: 2 }, 'Enter', maxRow, maxCol)).toEqual({ row: 2, col: 2 });
    expect(moveCursor({ row: 1, col: 2 }, 'ShiftEnter', maxRow, maxCol)).toEqual({
      row: 0,
      col: 2,
    });
  });

  it('Tab wraps to the next row at the right edge', () => {
    expect(moveCursor({ row: 0, col: 3 }, 'Tab', maxRow, maxCol)).toEqual({ row: 1, col: 0 });
    expect(moveCursor({ row: 0, col: 1 }, 'Tab', maxRow, maxCol)).toEqual({ row: 0, col: 2 });
  });

  it('ShiftTab wraps to the previous row at the left edge', () => {
    expect(moveCursor({ row: 1, col: 0 }, 'ShiftTab', maxRow, maxCol)).toEqual({ row: 0, col: 3 });
  });
});
