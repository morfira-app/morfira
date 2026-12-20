import { describe, it, expect, vi } from 'vitest';
import { applyAction } from '../features/page-viewer/UiRulesEngine.js';

/**
 * ADR 0114 — the UI rule `reload_data` meant “load this element” but did “load what depends
 * on it”. A rule with `targetRef: treffer` therefore did nothing as long as nothing depended on
 * `treffer`; one had to name the **search field** instead — the wrong way round relative to the field name.
 *
 * The difference to `set_value` is the core: There “only the dependents” is right, because the
 * element has just received a new value itself.
 */
function umgebung() {
  const triggerReload = vi.fn();
  const triggerReloadMany = vi.fn();
  const ctx = { setOverride: vi.fn(), register: vi.fn(), setFlow: vi.fn() };
  const lauf = (action: Record<string, unknown>, matched = true) =>
    applyAction(
      action as never,
      matched,
      ctx as never,
      triggerReload,
      triggerReloadMany,
      vi.fn() as never,
      {},
      vi.fn(),
      'Regel A'
    );
  return { triggerReload, triggerReloadMany, lauf };
}

describe('UI-Regel reload_data', () => {
  it('lädt das genannte Element mit — nicht nur seine Abhängigen', () => {
    const { triggerReload, triggerReloadMany, lauf } = umgebung();
    lauf({ type: 'reload_data', targetRef: 'treffer' });
    // The reason travels along (ADR 0141): The trace should say “Regel A” (rule A), not “something”.
    expect(triggerReloadMany).toHaveBeenCalledWith(['treffer'], {}, {
      kind: 'rule',
      detail: 'Regel A',
    });
    expect(triggerReload).not.toHaveBeenCalled();
  });

  it('greift nur, wenn die Regel zutrifft', () => {
    const { triggerReloadMany, lauf } = umgebung();
    lauf({ type: 'reload_data', targetRef: 'treffer' }, false);
    expect(triggerReloadMany).not.toHaveBeenCalled();
  });

  it('set_value bleibt bei „nur die Abhängigen" — dort ist es richtig', () => {
    const { triggerReload, triggerReloadMany, lauf } = umgebung();
    lauf({ type: 'set_value', targetRef: 'suchfeld', params: { value: 'Matrix' } });
    expect(triggerReload).toHaveBeenCalledWith('suchfeld', {}, {
      kind: 'rule',
      detail: 'Regel A',
    });
    expect(triggerReloadMany).not.toHaveBeenCalled();
  });
});
