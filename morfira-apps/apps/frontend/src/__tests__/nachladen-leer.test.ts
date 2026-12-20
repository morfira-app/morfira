import { describe, it, expect } from 'vitest';
import { mergeReloaded } from '../features/page-viewer/merge-reloaded.js';

/**
 * Reloading without rows means “empty”, not “as before” (ADR 0197).
 *
 * Browser acceptance 2026-10-02: After deleting a note, `note_id` dropped out of the address, the
 * server could no longer form the editor's source and returned nothing — the page kept
 * the old rows, the editor kept showing the deleted note along with its buttons.
 */
describe('mergeReloaded', () => {
  const prev = { 1: [{ id: 'alt' }], 2: [{ id: 'bleibt' }], 3: [{ id: 'fremd' }] };

  it('setzt ein angefragtes Element ohne Rückgabe auf leer', () => {
    const next = mergeReloaded(prev, [1], {});
    expect(next[1]).toEqual([]);
    expect(next[3]).toEqual([{ id: 'fremd' }]);
  });

  it('übernimmt gelieferte Zeilen', () => {
    expect(mergeReloaded(prev, [1], { 1: [{ id: 'neu' }] })[1]).toEqual([{ id: 'neu' }]);
  });

  it('lässt bei einem Fehler die alten Zeilen stehen', () => {
    expect(mergeReloaded(prev, [2], {}, { 2: { message: 'kaputt' } })[2]).toEqual([
      { id: 'bleibt' },
    ]);
  });
});
