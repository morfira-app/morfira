import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement, PageLayout } from '@morfira/types';
import { planGridRows } from '@morfira/builder-shared';

/**
 * **From generation 2, a hidden element takes its grid rows with it** (ADR 0502, I3 — care
 * of the GaLaBau app 557). Below the invoice list was a button “Position hinzufügen” (add line item) (one
 * grid row, `config.visibility` only for “Entwurf” (draft)); for every other invoice a 60-px hole
 * (row + gap) remained in its place. The row now collapses — as under a dialog
 * (ADR 0295) —, the cell stays mounted. Generation 1 and the inspection mode (ghost in place)
 * stay as they were.
 */

const { LayoutGrid } = await import('../features/page-viewer/LayoutGrid.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ausgeblendeteElemente } = await import('../features/page-viewer/ausgeblendete-zeilen.js');
const { useInspectStore } = await import('../stores/inspect-store.js');
const { useAuthStore } = await import('../stores/auth-store.js');

type Ctx = ReturnType<typeof usePageContext>;

const el = (id: number, ref: string, config: Record<string, unknown> = {}): PageElement =>
  ({
    id,
    app_id: 1,
    page_id: 1,
    element_type: id === 2 ? 'button' : 'table',
    ref_name: ref,
    config,
    data_source: null,
    sort_order: id,
    is_active: true,
  }) as unknown as PageElement;

/** As on `/gruenwerk/rechnungen`: list, button only for a draft, line items below. */
const ELEMENTE = [
  el(1, 'rechnungen'),
  el(2, 'position_hinzufuegen', {
    visibility: [{ sourceRef: 'rechnungen.status', operator: '==', value: 'Entwurf' }],
  }),
  el(3, 'positionen'),
];
const LAYOUT: PageLayout = {
  version: 3,
  gridCols: 12,
  rowHeight: 60,
  gap: 8,
  items: [
    { elementId: 1, x: 0, y: 0, w: 12, h: 6 },
    { elementId: 2, x: 0, y: 6, w: 3, h: 1 },
    { elementId: 3, x: 0, y: 7, w: 12, h: 6 },
  ],
} as PageLayout;

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
let ctx: Ctx | null = null;

function Sonde(): null {
  ctx = usePageContext();
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  ctx = null;
  useInspectStore.setState({ enabled: false });
  useAuthStore.setState({ user: null } as never);
});

function render(generationZwei: boolean): void {
  const tree: ReactElement = createElement(PageContextProvider, {
    initialContext: context,
    children: [
      createElement(Sonde, { key: 's' }),
      createElement(LayoutGrid, {
        key: 'g',
        layout: LAYOUT,
        rowPlan: planGridRows(LAYOUT),
        ...(generationZwei ? { zeilenFallenMit: ELEMENTE } : {}),
        children: (item) => createElement('span', { 'data-el': item.elementId }),
      }),
    ],
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
}

/** `grid-row` of an element's cell — `null` if the cell occupies no track. */
function zeile(id: number): string | null {
  const zelle = container.querySelector(`[data-el="${id}"]`)!.parentElement!;
  return zelle.style.display === 'none' ? null : zelle.style.gridRow;
}

const waehle = (status: string) =>
  act(() =>
    ctx!.register('rechnungen', { value: { record_key: 'r', status }, _type: 'table' } as never)
  );

describe('I3 — Zeilen ausgeblendeter Elemente fallen ab Generation 2 zusammen', () => {
  it('Generation 2: ohne Entwurf rücken die Positionen eine Zeile hoch, mit Entwurf steht der Knopf', () => {
    render(true);
    // Nothing chosen → button off, its row drops out.
    expect(zeile(2)).toBeNull();
    expect(zeile(3)).toBe('7 / span 6');
    waehle('Entwurf');
    expect(zeile(2)).toBe('7 / span 1');
    expect(zeile(3)).toBe('8 / span 6');
    waehle('Gestellt');
    expect(zeile(2)).toBeNull();
    expect(zeile(3)).toBe('7 / span 6');
    // The same cell the whole time (one node, never doubled).
    expect(container.querySelectorAll('[data-el="2"]')).toHaveLength(1);
  });

  it('Generation 2: eine UI-Regel (`hidden`) blendet ebenso aus', () => {
    render(true);
    waehle('Entwurf');
    expect(zeile(2)).toBe('7 / span 1');
    act(() => ctx!.setOverride('position_hinzufuegen', { hidden: true }));
    expect(zeile(2)).toBeNull();
    expect(zeile(3)).toBe('7 / span 6');
  });

  it('teilt sich die Zeile ein sichtbares Element, bleibt sie stehen', () => {
    const items = [...LAYOUT.items, { elementId: 4, x: 3, y: 6, w: 9, h: 1 }];
    expect(ausgeblendeteElemente([...ELEMENTE, el(4, 'hinweis')], {}, () => undefined)).toEqual([
      2,
    ]);
    const tree: ReactElement = createElement(PageContextProvider, {
      initialContext: context,
      children: createElement(LayoutGrid, {
        layout: { ...LAYOUT, items },
        rowPlan: planGridRows({ ...LAYOUT, items }),
        zeilenFallenMit: [...ELEMENTE, el(4, 'hinweis')],
        children: (item) => createElement('span', { 'data-el': item.elementId }),
      }),
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(tree));
    expect(zeile(2)).toBeNull();
    expect(zeile(4)).toBe('7 / span 1');
    expect(zeile(3)).toBe('8 / span 6');
  });

  it('Generation 1: Raster unverändert — das Loch bleibt (E2)', () => {
    render(false);
    expect(zeile(2)).toBe('7 / span 1');
    expect(zeile(3)).toBe('8 / span 6');
  });

  it('im Inspektionsmodus steht der Geist an seinem Platz', () => {
    useAuthStore.setState({ user: { isAdmin: true } } as never);
    useInspectStore.setState({ enabled: true });
    render(true);
    expect(zeile(2)).toBe('7 / span 1');
    expect(zeile(3)).toBe('8 / span 6');
  });
});
