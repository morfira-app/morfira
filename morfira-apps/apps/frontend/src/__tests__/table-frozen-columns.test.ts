// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  computeFrozenOffsets,
  CHECKBOX_COL_WIDTH,
  FROZEN_FALLBACK_WIDTH,
  hatFesteSpalte,
} from '../features/elements/table/frozen-columns.js';

describe('frozen column offsets', () => {
  it('returns no offsets when nothing is frozen', () => {
    const r = computeFrozenOffsets([{ id: 'a' }, { id: 'b' }], false);
    expect(r).toEqual({ left: {}, right: {}, checkbox: false });
  });

  it('stacks left-frozen columns by their widths', () => {
    const r = computeFrozenOffsets(
      [
        { id: 'a', frozen: 'left', width: 80 },
        { id: 'b', frozen: 'left', width: 120 },
        { id: 'c' },
      ],
      false
    );
    expect(r.left).toEqual({ a: 0, b: 80 });
    expect(r.checkbox).toBe(false);
  });

  it('offsets left-frozen columns past the checkbox column in multi-select', () => {
    const r = computeFrozenOffsets([{ id: 'a', frozen: 'left', width: 100 }], true);
    expect(r.checkbox).toBe(true);
    expect(r.left).toEqual({ a: CHECKBOX_COL_WIDTH });
  });

  it('does not freeze the checkbox column without a left-frozen column', () => {
    const r = computeFrozenOffsets([{ id: 'a', frozen: 'right', width: 60 }], true);
    expect(r.checkbox).toBe(false);
    expect(r.right).toEqual({ a: 0 });
  });

  it('stacks right-frozen columns from the right edge inward', () => {
    const r = computeFrozenOffsets(
      [
        { id: 'a' },
        { id: 'b', frozen: 'right', width: 90 },
        { id: 'c', frozen: 'right', width: 40 },
      ],
      false
    );
    // c is the right-most → offset 0; b sits to its left by c's width.
    expect(r.right).toEqual({ c: 0, b: 40 });
  });

  it('falls back to the default width when a frozen column has none', () => {
    const r = computeFrozenOffsets(
      [
        { id: 'a', frozen: 'left' },
        { id: 'b', frozen: 'left', width: 50 },
      ],
      false
    );
    expect(r.left).toEqual({ a: 0, b: FROZEN_FALLBACK_WIDTH });
  });
});

describe('hatFesteSpalte', () => {
  it('meldet eine feste Spalte — dann bekommt die Tabelle einen deckenden Grund (ADR 0197)', () => {
    expect(hatFesteSpalte({ left: {}, right: {} })).toBe(false);
    expect(hatFesteSpalte({ left: {}, right: { aktionen: 0 } })).toBe(true);
    expect(hatFesteSpalte({ left: { titel: 0 }, right: {} })).toBe(true);
  });
});
