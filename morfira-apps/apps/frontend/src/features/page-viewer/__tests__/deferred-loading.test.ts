import { describe, it, expect } from 'vitest';

import { paramReloadIds, pendingDeferredIds } from '../deferred-loading.js';

/**
 * Wait condition of the deferred elements (ADR 0097): skeleton only while the
 * reload attempt is running AND no data is there yet. After completion (also after a
 * network error) the skeleton gives way — an element with empty rows is the more honest
 * degradation than a loading surface that never ends.
 */
describe('pendingDeferredIds', () => {
  it('ohne aufgeschobene Elemente: leer', () => {
    expect(pendingDeferredIds(undefined, {}, false).size).toBe(0);
    expect(pendingDeferredIds([], {}, false).size).toBe(0);
  });

  it('wartet, solange liveData keinen Eintrag hat', () => {
    const pending = pendingDeferredIds([43, 44], { 44: [{ a: 1 }] }, false);
    expect([...pending]).toEqual([43]);
  });

  it('leere Zeilen zählen als Antwort (Quellenfehler degradiert zu leerem Element)', () => {
    const pending = pendingDeferredIds([43], { 43: [] }, false);
    expect(pending.size).toBe(0);
  });

  it('nach Abschluss des Nachlade-Versuchs wartet nichts mehr — auch ohne Daten (Netzfehler)', () => {
    expect(pendingDeferredIds([43], {}, true).size).toBe(0);
  });
});

/**
 * Parameter effect (ADR 0135) without double loading: if a new page response comes
 * anyway because of the change, its reload fetches the deferred sources.
 */
describe('paramReloadIds', () => {
  const quelleNennt = (ds: Record<string, unknown>) => (ds['p'] as string[] | undefined) ?? [];
  const elemente = [
    { id: 1, data_source: { p: ['note_id'] } }, // api, deferred
    { id: 2, data_source: { p: ['note_id'] } }, // sql, on page load
    { id: 3, data_source: { p: ['filter'] } },
    { id: 4, data_source: null },
  ];

  it('neue Seiten-Antwort unterwegs: aufgeschobene Quellen bleiben ihr überlassen', () => {
    expect(paramReloadIds(elemente, new Set(['note_id']), [1], true, quelleNennt)).toEqual([2]);
  });

  it('Seiten-Anfrage unverändert (nur leer gegen fehlend): alle betroffenen laden hier', () => {
    expect(paramReloadIds(elemente, new Set(['note_id']), [1], false, quelleNennt)).toEqual([1, 2]);
  });

  it('nur Quellen, die einen geänderten Parameter nennen', () => {
    expect(paramReloadIds(elemente, new Set(['filter']), [1], true, quelleNennt)).toEqual([3]);
    expect(paramReloadIds(elemente, new Set(['anderes']), [1], true, quelleNennt)).toEqual([]);
  });
});
