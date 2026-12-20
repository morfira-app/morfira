import { describe, expect, it } from 'vitest';
import { BOXICON_NAMES, findIcons, isKnownIcon } from '../icon-names.js';

describe('Icon-Namen (ADR 0286)', () => {
  it('kennt Werte im Format <set>:<name>, sonst nichts', () => {
    expect(isKnownIcon('boxicons:bx-home')).toBe(true);
    expect(isKnownIcon('bx-home')).toBe(false);
    expect(isKnownIcon('boxicons:edit')).toBe(false);
    expect(isKnownIcon('material:home')).toBe(false);
  });

  it('schlägt zuerst den passenden Namen vor, Teilstrings zuletzt', () => {
    const edit = findIcons('edit', 5);
    expect(edit[0]).toBe('boxicons:bx-edit');
    expect(edit.indexOf('boxicons:bx-credit-card')).toBe(-1);
    expect(findIcons('boxicons:bxs-home', 3)[0]).toBe('boxicons:bx-home');
  });

  it('liefert nur Namen aus der Liste', () => {
    for (const v of findIcons('user', 20)) {
      expect(BOXICON_NAMES).toContain(v.replace('boxicons:', ''));
    }
    expect(findIcons('', 5)).toEqual([]);
  });
});
