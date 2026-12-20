// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { clampPageIndex } from '../page-index.js';

/** The table stays on its page after a reload — but never beyond the end. */
describe('clampPageIndex', () => {
  it('lässt eine gültige Seite stehen', () => {
    expect(clampPageIndex(2, 3)).toBe(2);
  });

  it('rückt auf die letzte vorhandene Seite, wenn der Bestand schrumpft', () => {
    expect(clampPageIndex(2, 2)).toBe(1);
  });

  it('kommt mit leeren und unsinnigen Werten zurecht', () => {
    expect(clampPageIndex(5, 0)).toBe(0);
    expect(clampPageIndex(-1, 3)).toBe(0);
  });
});
