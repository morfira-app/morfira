import { describe, it, expect, vi } from 'vitest';
import { createPageContextState } from '../features/page-context/page-context-state.js';

const baum = (params: Record<string, string> = {}) =>
  ({
    params,
    page: { PAGE_ID: 1, elements: {} },
    app: {},
    user: {},
    sys: {},
    flow: {},
  }) as never;

/**
 * ADR 0134 — the case from the production instance. A row button set `?film=42` on the
 * current page (ADR 0132), and **nothing happened**: the page context arose once on
 * mount and never picked up the new parameters. `${params.film}` stayed empty, the dialog with
 * `openIfParam` never opened.
 *
 * Until then this only held because a row action navigated to a **full path** — the page
 * rebuilt, and everything read the right values on mount.
 */
describe('Der Seiten-Kontext nimmt neue Parameter auf', () => {
  it('setzt Parameter und meldet die Änderung', () => {
    const ctx = createPageContextState(baum({}));
    const gemeldet = vi.fn();
    ctx.subscribeAny(gemeldet);

    ctx.setParams({ film: '2d3bba98' });

    expect(ctx.getTree().params).toEqual({ film: '2d3bba98' });
    expect(gemeldet).toHaveBeenCalledTimes(1);
  });

  it('löst Tokens danach gegen den neuen Wert auf', () => {
    const ctx = createPageContextState(baum({}));
    expect(ctx.resolve('${params.film}')).toBe('${params.film}'); // unresolved, as intended
    ctx.setParams({ film: 'abc' });
    expect(ctx.resolve('${params.film}')).toBe('abc');
  });

  it('meldet nichts, wenn sich nichts geändert hat', () => {
    // The caller rebuilds the object on every render — without this comparison a
    // report loop would run through the whole page.
    const ctx = createPageContextState(baum({ film: 'abc' }));
    const gemeldet = vi.fn();
    ctx.subscribeAny(gemeldet);
    ctx.setParams({ film: 'abc' });
    expect(gemeldet).not.toHaveBeenCalled();
  });

  it('bemerkt einen entfernten Parameter', () => {
    const ctx = createPageContextState(baum({ film: 'abc' }));
    const gemeldet = vi.fn();
    ctx.subscribeAny(gemeldet);
    ctx.setParams({});
    expect(ctx.getTree().params).toEqual({});
    expect(gemeldet).toHaveBeenCalledTimes(1);
  });

  it('lässt registrierte Element-Werte unberührt', () => {
    // That is the reason why only the parameters are replaced and not the whole tree: the
    // elements registered their values at runtime, and a URL change must not
    // throw them away.
    const ctx = createPageContextState(baum({}));
    ctx.register('sammlung', { value: { titel: 'Monster Uni' }, _type: 'data', rows: [] } as never);
    ctx.setParams({ film: 'abc' });
    expect(ctx.getTree().page.elements['sammlung']).toBeDefined();
    expect(ctx.resolve('${page.elements.sammlung.value.titel}')).toBe('Monster Uni');
  });
});
