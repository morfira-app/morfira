import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

const put = vi.fn().mockResolvedValue(undefined);
const del = vi.fn().mockResolvedValue(undefined);
vi.mock('../lib/api-client.js', () => ({ api: { put, delete: del } }));

const { clearTableLayout, saveTableLayout } =
  await import('../features/elements/table/table-layout.js');

/**
 * The promise of ADR 0075: The personal layout lies server-side, no longer in the browser.
 *
 * Two things are decisive here and therefore checked: Writing is **debounced** (dragging a
 * column width would otherwise fire a request per mouse movement) and **complete** — a
 * partial patch on the server would make resetting individual settings impossible, because a deleted
 * filter could not be told apart from “unchanged”.
 *
 * Nothing is read here: The state travels with the page load, so that the table has it on the
 * first render and does not visibly jump.
 */

const target = { appId: 1, pageId: 2, elementId: 7 };
const url = '/api/apps/1/pages/2/elements/7/layout';

beforeEach(() => {
  vi.useFakeTimers();
  put.mockClear();
  del.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('saveTableLayout', () => {
  it('schreibt entprellt — nicht bei jeder Mausbewegung', () => {
    saveTableLayout(target, { columnWidths: { a: 100 } });
    saveTableLayout(target, { columnWidths: { a: 140 } });
    saveTableLayout(target, { columnWidths: { a: 180 } });
    expect(put).not.toHaveBeenCalled();

    vi.advanceTimersByTime(700);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith(url, { state: { columnWidths: { a: 180 } } });
  });

  // Own element id per case: The module's cache holds the state **per element** across
  // the test run — that is exactly its purpose, but here a source of mix-ups.
  it('schickt den vollständigen Zustand, nicht nur den Patch', () => {
    const own = { ...target, elementId: 8 };
    saveTableLayout(own, { sorting: [{ id: 'name', desc: false }] });
    saveTableLayout(own, { hiddenFields: ['notiz'] });
    saveTableLayout(own, { filters: { status: 'offen' } });
    vi.advanceTimersByTime(700);

    expect(put).toHaveBeenCalledWith('/api/apps/1/pages/2/elements/8/layout', {
      state: {
        sorting: [{ id: 'name', desc: false }],
        hiddenFields: ['notiz'],
        filters: { status: 'offen' },
      },
    });
  });

  it('baut auf dem gespeicherten Stand auf, statt ihn zu verlieren', () => {
    const stored = { columnOrder: ['b', 'a'], hiddenFields: ['x'] };
    saveTableLayout({ ...target, elementId: 11 }, { sorting: [{ id: 'a', desc: true }] }, stored);
    vi.advanceTimersByTime(700);

    expect(put).toHaveBeenCalledWith('/api/apps/1/pages/2/elements/11/layout', {
      state: { columnOrder: ['b', 'a'], hiddenFields: ['x'], sorting: [{ id: 'a', desc: true }] },
    });
  });

  it('hält die Elemente auseinander', () => {
    saveTableLayout({ ...target, elementId: 20 }, { hiddenFields: ['a'] });
    saveTableLayout({ ...target, elementId: 21 }, { hiddenFields: ['b'] });
    vi.advanceTimersByTime(700);

    expect(put).toHaveBeenCalledTimes(2);
    expect(put).toHaveBeenCalledWith('/api/apps/1/pages/2/elements/20/layout', {
      state: { hiddenFields: ['a'] },
    });
    expect(put).toHaveBeenCalledWith('/api/apps/1/pages/2/elements/21/layout', {
      state: { hiddenFields: ['b'] },
    });
  });
});

describe('clearTableLayout', () => {
  it('löscht serverseitig und verwirft ein noch wartendes Schreiben', () => {
    saveTableLayout({ ...target, elementId: 30 }, { hiddenFields: ['a'] });
    clearTableLayout({ ...target, elementId: 30 });
    vi.advanceTimersByTime(700);

    expect(del).toHaveBeenCalledWith('/api/apps/1/pages/2/elements/30/layout');
    // The debounced write must not restore the view that was just reset.
    expect(put).not.toHaveBeenCalled();
  });
});
