// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { computeReorderWrites, targetPositions } from '../features/elements/table/row-reorder.js';

/**
 * The promise of ADR 0074: Dragging swaps the **existing** position values instead of
 * renumbering the list — and writes only what really changes.
 *
 * The touchstone is frugality: A move over three places may cost three records,
 * not five hundred. And grown gaps (10, 20, 30 — room for insertions) must survive it,
 * otherwise the first drag destroys a deliberately chosen order.
 */

const rows = (positions: (number | string | null)[]) =>
  positions.map((p, i) => ({ record_key: `k${i}`, pos: p, name: `Zeile ${i}` }));

describe('targetPositions', () => {
  it('behält vorhandene Werte samt ihrer Abstände', () => {
    expect(targetPositions(rows([10, 20, 30]), 'pos')).toEqual([10, 20, 30]);
  });

  it('nummeriert bei Lücken, Dubletten oder Text neu', () => {
    expect(targetPositions(rows([10, null, 30]), 'pos')).toEqual([1, 2, 3]);
    expect(targetPositions(rows([10, 10, 30]), 'pos')).toEqual([1, 2, 3]);
    expect(targetPositions(rows([10, 'abc', 30]), 'pos')).toEqual([1, 2, 3]);
  });

  it('nimmt Zahlen in Textform an — SQL liefert numeric oft als String', () => {
    expect(targetPositions(rows(['10', '20']), 'pos')).toEqual([10, 20]);
  });
});

describe('computeReorderWrites', () => {
  it('schreibt nur die Zeilen zwischen alter und neuer Position', () => {
    // [0,1,2,3,4] · the fourth row to the front at position 1 → three rows are affected.
    const writes = computeReorderWrites(rows([10, 20, 30, 40, 50]), 3, 1, 'pos');
    expect(writes).toEqual([
      { recordKey: 'k3', position: 20 },
      { recordKey: 'k1', position: 30 },
      { recordKey: 'k2', position: 40 },
    ]);
    // The untouched edges stay unwritten.
    expect(writes.map((w) => w.recordKey)).not.toContain('k0');
    expect(writes.map((w) => w.recordKey)).not.toContain('k4');
  });

  it('erhält gewachsene Abstände statt durchzunummerieren', () => {
    // From the very front to the very back every row moves — so all three change here.
    // The promise is not frugality at any price, but: they stay 100/200/300 and
    // do not become 1/2/3.
    const writes = computeReorderWrites(rows([100, 200, 300]), 0, 2, 'pos');
    expect(writes.map((w) => w.position).sort((a, b) => a - b)).toEqual([100, 200, 300]);
  });

  it('bewegt auch nach hinten korrekt', () => {
    expect(computeReorderWrites(rows([1, 2, 3]), 0, 2, 'pos')).toEqual([
      { recordKey: 'k1', position: 1 },
      { recordKey: 'k2', position: 2 },
      { recordKey: 'k0', position: 3 },
    ]);
  });

  it('ist still, wenn sich nichts ändert', () => {
    expect(computeReorderWrites(rows([1, 2, 3]), 1, 1, 'pos')).toEqual([]);
    expect(computeReorderWrites(rows([1, 2, 3]), 0, 9, 'pos')).toEqual([]);
    expect(computeReorderWrites(rows([1, 2, 3]), -1, 0, 'pos')).toEqual([]);
    expect(computeReorderWrites(rows([1, 2, 3]), 0, 1, '')).toEqual([]);
  });

  it('übergeht Zeilen ohne Schlüssel, statt ins Leere zu schreiben', () => {
    const ohneKey = [{ record_key: 'k0', pos: 1 }, { pos: 2 }, { record_key: 'k2', pos: 3 }];
    // After the move: [k2, k0, ohneKey] at positions 1, 2, 3. The keyless row
    // would have to go to 3 — but it cannot be written and therefore silently drops out.
    const writes = computeReorderWrites(ohneKey, 2, 0, 'pos');
    expect(writes).toEqual([
      { recordKey: 'k2', position: 1 },
      { recordKey: 'k0', position: 2 },
    ]);
  });
});
