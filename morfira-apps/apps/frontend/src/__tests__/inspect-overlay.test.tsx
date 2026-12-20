import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageLayout, LayoutItem, PageElement } from '@morfira/types';
import { planGridRows } from '@morfira/builder-shared';
import { LayoutGrid } from '../features/page-viewer/LayoutGrid.js';
import { useInspectStore } from '../stores/inspect-store.js';
import { useAuthStore } from '../stores/auth-store.js';
import { blickEintrag } from '../features/page-viewer/inspect-eintrag.js';

/**
 * An element **without a header row** carries the inspection gear above itself, not in its upper
 * right corner — there it covered what the element itself puts there (key figure value,
 * chart legend). With a header row it stands there at the far right (ADR 0337,
 * `zahnrad-in-der-kopfzeile.test.tsx`).
 *
 * This works only through the interplay of two places: `ElementWrapper` puts the gear
 * outside the element surface, and `LayoutGrid` must release the clipping of its grid cell for that.
 * If one of the two regressed, the error would be silent — the gear would simply disappear,
 * and in inspection mode it would only be noticed when someone uses it. This test secures
 * exactly this coupling.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

const LAYOUT: PageLayout = {
  version: 3,
  gridCols: 12,
  rowHeight: 40,
  gap: 12,
  items: [
    { elementId: 1, x: 0, y: 0, w: 6, h: 2 },
    { elementId: 2, x: 6, y: 0, w: 6, h: 2 },
  ],
};

function mountGrid() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(LayoutGrid, {
        layout: LAYOUT,
        rowPlan: planGridRows(LAYOUT),
        children: (item: LayoutItem) =>
          createElement('div', { key: item.elementId }, `E${item.elementId}`),
      })
    )
  );
}

/** The grid cells — the children of the grid container. */
const cells = () => [...(container.firstElementChild?.children ?? [])];

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useInspectStore.setState({ enabled: false });
  useAuthStore.setState({ user: null });
});

describe('Inspektions-Zahnrad — Platz über dem Element', () => {
  it('clippt die Rasterzelle im Normalbetrieb — sie hält den Element-Inhalt in Form', () => {
    mountGrid();
    expect(cells()).toHaveLength(2);
    for (const cell of cells()) expect(cell.className).toContain('overflow-hidden');
  });

  it('gibt das Clipping im Inspektionsmodus frei — sonst schnitte die Zelle das Zahnrad ab', () => {
    useAuthStore.setState({ user: { username: 'admin', isAdmin: true } as never });
    useInspectStore.setState({ enabled: true });
    mountGrid();

    for (const cell of cells()) {
      expect(cell.className).toContain('overflow-visible');
      expect(cell.className).not.toContain('overflow-hidden');
    }
    // The top row additionally needs room above, otherwise its gear would push into the
    // page heading — but only if a gear stands above an element there (ADR 0337).
    expect(container.firstElementChild?.className).toContain(
      '[&:has(>[data-top-row]_[data-gear-fallback])]:pt-6'
    );
    expect(container.firstElementChild?.className).not.toMatch(/(^|\s)pt-6(\s|$)/);
  });

  it('markiert die Zellen der obersten Reihe — nur sie bekommen den Freiraum', () => {
    useAuthStore.setState({ user: { username: 'admin', isAdmin: true } as never });
    useInspectStore.setState({ enabled: true });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const layout: PageLayout = {
      ...LAYOUT,
      items: [
        { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
        { elementId: 2, x: 0, y: 2, w: 12, h: 2 },
      ],
    };
    act(() =>
      root.render(
        createElement(LayoutGrid, {
          layout,
          rowPlan: planGridRows(layout),
          children: (item: LayoutItem) => createElement('div', null, `E${item.elementId}`),
        })
      )
    );
    expect(cells().map((c) => c.hasAttribute('data-top-row'))).toEqual([true, false]);
  });

  it('bleibt für Nicht-Admins beim Clipping — sie sehen gar kein Zahnrad', () => {
    useAuthStore.setState({ user: { username: 'anna', isAdmin: false } as never });
    useInspectStore.setState({ enabled: true });
    mountGrid();

    for (const cell of cells()) expect(cell.className).toContain('overflow-hidden');
  });

  it('setzt das Zahnrad außerhalb der Elementfläche ab (bottom-full statt top)', () => {
    // Source text check: the position is in a Tailwind class, not in a value that a
    // test could read — the ElementWrapper needs a router, page and reload context for a real render.
    // So the one statement on which the release above hangs is checked.
    const source = readFileSync(
      resolve(process.cwd(), 'src/features/page-viewer/ElementWrapper.tsx'),
      'utf8'
    );
    const gear = source.slice(source.indexOf('function InspectGear'));
    expect(gear).toContain('bottom-full');
    expect(gear).not.toMatch(/className="absolute[^"]*\btop-\d/);
  });

  it('trägt die Lupe wie der Schalter in der Kopfzeile, kein Zahnrad (ADR 0142, Nachtrag)', () => {
    // A gear promises “adjust”; but the button only opens the element view — and on a
    // built-in part of Morfira (AI & Knowledge) nothing can be changed anyway.
    const source = readFileSync(
      resolve(process.cwd(), 'src/features/page-viewer/ElementWrapper.tsx'),
      'utf8'
    );
    const gear = source.slice(source.indexOf('function InspectGear'));
    expect(gear).toContain('<ScanSearch');
    expect(gear).not.toMatch(/<Settings\d?\b/);
  });
});

/**
 * The gear reacts to the **first** click. The store remembered the open ref across
 * page changes, builder jumps and switching off/on, the anchor lived in the component and
 * was empty afterwards: the gear stood there as “open”, without a view, and the first click closed something
 * invisible.
 */
describe('Inspektions-Zahnrad — der erste Klick öffnet', () => {
  it('„offen" verlangt den Anker dieses Zahnrads, nicht nur den gemerkten Ref', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/features/page-viewer/ElementWrapper.tsx'),
      'utf8'
    );
    const gear = source.slice(source.indexOf('function InspectGear'));
    expect(gear).toMatch(/const offen = openRef === schluessel && anker !== null/);
  });

  it('Aus- und Einschalten vergisst den offenen Blick', () => {
    useInspectStore.setState({ enabled: true, openElementRef: 'tabelle' });
    useInspectStore.getState().toggle();
    expect(useInspectStore.getState().openElementRef).toBeNull();
    useInspectStore.setState({ openElementRef: 'tabelle' });
    useInspectStore.getState().setEnabled(true);
    expect(useInspectStore.getState().openElementRef).toBeNull();
  });

  it('zeigt auch ein Element, das die Seite nicht selbst meldet (Fragment)', () => {
    const seite = { appId: 1, pageId: 2, pageSlug: 's', params: {}, rules: [], elements: [] };
    const element = {
      id: 77,
      ref_name: 'liste',
      element_type: 'table',
      data_source: { type: 'sql', query: 'select * from t where id = ${params.id}' },
    } as unknown as PageElement;
    const eintrag = blickEintrag(seite, element);
    expect(eintrag).toMatchObject({ id: 77, ref: 'liste', type: 'table', sourceType: 'sql' });
    expect(eintrag.sourceParams).toEqual(['id']);
  });

  it('nimmt den Eintrag der Seite, wenn es ihn gibt', () => {
    const gemeldet = {
      id: 5,
      ref: 'k',
      type: 'kpi',
      sourceType: null,
      rowCount: 3,
      sourceParams: [],
      dependsOn: [],
      dependents: ['x'],
      reloading: false,
      deferred: false,
    };
    const seite = {
      appId: 1,
      pageId: 2,
      pageSlug: 's',
      params: {},
      rules: [],
      elements: [gemeldet],
    };
    expect(blickEintrag(seite, { id: 5 } as PageElement)).toBe(gemeldet);
  });
});
