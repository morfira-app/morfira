// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { cellValueView, formatCellFull, cellSortValue } from '../features/sql/cell-value.js';

describe('cellValueView', () => {
  it('renders objects as expandable single-line JSON preview', () => {
    const v = cellValueView({ a: 1, b: 'x' });
    expect(v.expandable).toBe(true);
    expect(v.preview).toBe('{"a":1,"b":"x"}');
  });

  it('renders arrays as expandable JSON preview', () => {
    const v = cellValueView([1, 2, 3]);
    expect(v.expandable).toBe(true);
    expect(v.preview).toBe('[1,2,3]');
  });

  it('truncates a long object preview', () => {
    const v = cellValueView({ text: 'y'.repeat(200) });
    expect(v.expandable).toBe(true);
    expect(v.preview.endsWith('…')).toBe(true);
    expect(v.preview.length).toBeLessThanOrEqual(81);
  });

  it('keeps short scalars inline (not expandable)', () => {
    expect(cellValueView(42)).toEqual({ preview: '42', expandable: false });
    expect(cellValueView(true)).toEqual({ preview: 'true', expandable: false });
    expect(cellValueView('2026-06-25T00:00:00.000Z')).toEqual({
      preview: '2026-06-25T00:00:00.000Z',
      expandable: false,
    });
  });

  it('treats null/undefined as empty, not expandable', () => {
    expect(cellValueView(null)).toEqual({ preview: '', expandable: false });
    expect(cellValueView(undefined)).toEqual({ preview: '', expandable: false });
  });

  it('makes long or multiline text expandable with a first-line preview', () => {
    expect(cellValueView('a'.repeat(200)).expandable).toBe(true);
    const multi = cellValueView('first line\nsecond line');
    expect(multi.expandable).toBe(true);
    expect(multi.preview).toBe('first line…');
  });
});

describe('formatCellFull', () => {
  it('pretty-prints objects with indentation', () => {
    expect(formatCellFull({ a: 1 })).toBe('{\n  "a": 1\n}');
  });
  it('returns raw text for strings and empty for null', () => {
    expect(formatCellFull('hello')).toBe('hello');
    expect(formatCellFull(null)).toBe('');
  });
});

describe('cellSortValue', () => {
  it('stringifies objects to one-line JSON for filtering', () => {
    expect(cellSortValue({ a: 1 })).toBe('{"a":1}');
  });
  it('keeps primitives raw so numbers sort numerically (not lexicographically)', () => {
    expect(cellSortValue(7)).toBe(7);
    expect(cellSortValue(122)).toBe(122);
    expect(cellSortValue(true)).toBe(true);
    expect(cellSortValue(null)).toBe(null);
    expect(cellSortValue('2026-06-25')).toBe('2026-06-25');
  });
});
