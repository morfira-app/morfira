import { describe, it, expect, vi } from 'vitest';
import { executeElementAction, splitRefs } from '../features/elements/element-action.js';
import { readReloadRefs } from '../features/page-viewer/PageEventBridge.js';
import type { PageContextState } from '../features/page-context/page-context-state.js';

/**
 * ADR 0114 — “Daten neu laden” (reload data) hits the named elements.
 *
 * Before there was only “everything”: a button on a page with four sources triggered four fetches, and
 * whoever wanted to refresh a single list needed the detour via an event and a UI rule.
 */
describe('splitRefs — die Komma-Liste', () => {
  it('zerlegt und putzt', () => {
    expect(splitRefs('treffer, details')).toEqual(['treffer', 'details']);
    expect(splitRefs(' treffer ')).toEqual(['treffer']);
  });

  it('leere Angaben sind keine Refs', () => {
    expect(splitRefs(undefined)).toEqual([]);
    expect(splitRefs('')).toEqual([]);
    expect(splitRefs(' , , ')).toEqual([]);
  });
});

describe('readReloadRefs — was die Brücke der Nutzlast glaubt', () => {
  it('liest eine Ref-Liste', () => {
    expect(readReloadRefs({ refs: ['treffer'] })).toEqual(['treffer']);
  });

  it('ohne Liste bleibt es beim „alles neu laden"', () => {
    expect(readReloadRefs(undefined)).toBeNull();
    expect(readReloadRefs({})).toBeNull();
    expect(readReloadRefs({ refs: [] })).toBeNull();
  });

  it('eine Nutzlast vom Server ist kein Freibrief — nur saubere Zeichenketten zählen', () => {
    // Broadcast events (ADR 0057) come in via SSE; the payload is nothing you
    // rely on blindly.
    expect(readReloadRefs({ refs: 'treffer' })).toBeNull();
    expect(readReloadRefs({ refs: [1, null, { a: 1 }] })).toBeNull();
    expect(readReloadRefs({ refs: ['treffer', 42, '  '] })).toEqual(['treffer']);
  });
});

describe('reload_data am Element', () => {
  function busSpion() {
    const emit = vi.fn();
    const ctx = { bus: { emit }, resolve: (s: string) => s } as unknown as PageContextState;
    return { emit, ctx };
  }

  it('ohne Ref-Liste bleibt das Ereignis, was es war (Bestandsverhalten)', async () => {
    const { emit, ctx } = busSpion();
    await executeElementAction({ type: 'reload_data' }, { ctx, navigate: vi.fn() });
    expect(emit).toHaveBeenCalledWith('custom', { name: 'reload' });
  });

  it('mit Ref-Liste reist sie als Nutzlast mit', async () => {
    const { emit, ctx } = busSpion();
    await executeElementAction(
      { type: 'reload_data', targetRefs: 'treffer, details' },
      { ctx, navigate: vi.fn(), source: 'knopf' }
    );
    expect(emit).toHaveBeenCalledWith('custom', {
      name: 'reload',
      payload: { refs: ['treffer', 'details'] },
      source: 'knopf',
    });
  });

  it('eine Liste aus lauter Leerzeichen zählt als „keine Liste"', async () => {
    const { emit, ctx } = busSpion();
    await executeElementAction(
      { type: 'reload_data', targetRefs: ' , ' },
      { ctx, navigate: vi.fn() }
    );
    expect(emit).toHaveBeenCalledWith('custom', { name: 'reload' });
  });
});
