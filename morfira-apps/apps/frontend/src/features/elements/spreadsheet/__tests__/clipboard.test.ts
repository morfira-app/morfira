// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { serializeRange, parseClipboard, applyPaste, fillRange } from '../clipboard.js';

const grid = () => [
  ['a', 'b', 'c'],
  ['d', 'e', 'f'],
  ['g', 'h', 'i'],
];

describe('serializeRange', () => {
  it('produces TSV for a sub-range', () => {
    expect(serializeRange(grid(), { r1: 0, c1: 0, r2: 1, c2: 1 })).toBe('a\tb\nd\te');
  });

  it('normalizes inverted ranges', () => {
    expect(serializeRange(grid(), { r1: 1, c1: 1, r2: 0, c2: 0 })).toBe('a\tb\nd\te');
  });
});

describe('parseClipboard', () => {
  it('parses TSV rows/cols', () => {
    expect(parseClipboard('a\tb\nc\td')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('tolerates CRLF and a trailing newline', () => {
    expect(parseClipboard('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('treats plain text as a single cell', () => {
    expect(parseClipboard('hello')).toEqual([['hello']]);
    expect(parseClipboard('')).toEqual([['']]);
  });
});

describe('applyPaste', () => {
  it('pastes at the anchor without mutating the source', () => {
    const g = grid();
    const out = applyPaste(g, { row: 0, col: 0 }, [
      ['X', 'Y'],
      ['Z', 'W'],
    ]);
    expect(out[0]).toEqual(['X', 'Y', 'c']);
    expect(out[1]).toEqual(['Z', 'W', 'f']);
    expect(g[0]).toEqual(['a', 'b', 'c']); // unchanged
  });

  it('grows the grid when pasting past the edges', () => {
    const out = applyPaste(grid(), { row: 2, col: 2 }, [
      ['1', '2'],
      ['3', '4'],
    ]);
    expect(out).toHaveLength(4);
    expect(out[0]).toHaveLength(4);
    expect(out[2]?.[2]).toBe('1');
    expect(out[3]?.[3]).toBe('4');
  });
});

describe('fillRange', () => {
  it('tiles the source block downward, leaving the source intact', () => {
    const cells = [
      ['1', '2'],
      ['3', '4'],
      ['', ''],
      ['', ''],
    ];
    const out = fillRange(cells, { r1: 0, c1: 0, r2: 1, c2: 1 }, { r1: 0, c1: 0, r2: 3, c2: 1 });
    expect(out[2]).toEqual(['1', '2']);
    expect(out[3]).toEqual(['3', '4']);
    expect(out[0]).toEqual(['1', '2']); // source unchanged
  });

  it('fills a single source value across a column (Excel drag-down)', () => {
    const cells = [['5'], [''], ['']];
    const out = fillRange(cells, { r1: 0, c1: 0, r2: 0, c2: 0 }, { r1: 0, c1: 0, r2: 2, c2: 0 });
    expect(out.map((r) => r[0])).toEqual(['5', '5', '5']);
  });
});
