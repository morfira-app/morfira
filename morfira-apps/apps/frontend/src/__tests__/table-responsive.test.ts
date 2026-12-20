// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  pickHiddenColumns,
  RESPONSIVE_TOGGLE_WIDTH,
} from '../features/elements/table/responsive-columns.js';

describe('responsive column collapse', () => {
  const cols = [
    { id: 'name', width: 200 }, // no priority → never collapses
    { id: 'email', width: 200, responsivePriority: 1 },
    { id: 'phone', width: 150, responsivePriority: 3 },
    { id: 'note', width: 150, responsivePriority: 2 },
  ];

  it('hides nothing before the width is measured', () => {
    expect(pickHiddenColumns(0, cols, false).size).toBe(0);
  });

  it('hides nothing when everything fits', () => {
    expect(pickHiddenColumns(2000, cols, false).size).toBe(0);
  });

  it('collapses the highest priority first', () => {
    // Total 700; budget below 700 - toggle forces hiding "phone" (priority 3) first.
    const hidden = pickHiddenColumns(700 - RESPONSIVE_TOGGLE_WIDTH, cols, false);
    expect([...hidden]).toEqual(['phone']);
  });

  it('keeps collapsing in priority order until it fits', () => {
    const hidden = pickHiddenColumns(420, cols, false);
    // phone(3) then note(2) collapse; name has no priority and email(1) stays if it fits.
    expect(hidden.has('phone')).toBe(true);
    expect(hidden.has('note')).toBe(true);
    expect(hidden.has('name')).toBe(false);
  });

  it('never collapses columns without a priority', () => {
    const hidden = pickHiddenColumns(50, cols, false);
    expect(hidden.has('name')).toBe(false);
  });

  it('accounts for the checkbox column in multi-select', () => {
    const wide = pickHiddenColumns(700, cols, false).size;
    const narrowWithCheckbox = pickHiddenColumns(700, cols, true).size;
    expect(narrowWithCheckbox).toBeGreaterThanOrEqual(wide);
  });
});
