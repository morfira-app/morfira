// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { filterOptions } from '../features/elements/table/table-edit.js';

const opts = [
  { value: 'de', label: 'Deutschland' },
  { value: 'at', label: 'Österreich' },
  { value: 'ch', label: 'Schweiz' },
];

describe('searchable select filterOptions', () => {
  it('returns all options for an empty query', () => {
    expect(filterOptions(opts, '')).toHaveLength(3);
    expect(filterOptions(opts, '   ')).toHaveLength(3);
  });

  it('filters by case-insensitive label substring', () => {
    expect(filterOptions(opts, 'weiz').map((o) => o.value)).toEqual(['ch']);
    expect(filterOptions(opts, 'Öster').map((o) => o.value)).toEqual(['at']);
    expect(filterOptions(opts, 'e').map((o) => o.value)).toEqual(['de', 'at', 'ch']);
  });

  it('returns nothing when no label matches', () => {
    expect(filterOptions(opts, 'xyz')).toEqual([]);
  });
});
