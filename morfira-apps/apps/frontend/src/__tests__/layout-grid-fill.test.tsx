import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageLayout, LayoutItem } from '@morfira/types';
import { planGridRows } from '@morfira/builder-shared';
import { LayoutGrid } from '../features/page-viewer/LayoutGrid.js';

/**
 * Filling elements in the viewer (ADR 0187). What jsdom cannot do is layout — the geometry was
 * measured by spike V1/V2 in a real Chromium. What is secured here is what the renderer must **set**
 * for it: the row tracks, the containment of the cells and the column up to the last grid line.
 * If `contain: size` were dropped, a long table would inflate its cell instead of scrolling inside —
 * and no unit test except this one would show it.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement;
let root: Root;

const base = (items: LayoutItem[], fit?: 'viewport'): PageLayout => ({
  version: 3,
  gridCols: 12,
  rowHeight: 60,
  gap: 8,
  items,
  ...(fit ? { fit } : {}),
});

function mount(
  layout: PageLayout,
  bisAnzeige?: (item: LayoutItem) => boolean,
  ohneScrollkante?: (item: LayoutItem) => boolean
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(LayoutGrid, {
        layout,
        rowPlan: planGridRows(layout),
        children: (item: LayoutItem) => createElement('div', null, `E${item.elementId}`),
        ...(bisAnzeige ? { bisAnzeige } : {}),
        ...(ohneScrollkante ? { ohneScrollkante } : {}),
      })
    )
  );
  const grid = container.firstElementChild as HTMLElement;
  return { grid, cells: [...grid.children] as HTMLElement[] };
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('LayoutGrid mit füllenden Elementen', () => {
  it('rendert eine Seite ohne Füllen wie bisher — keine Spuren, kein Containment', () => {
    const { grid, cells } = mount(base([{ elementId: 1, x: 0, y: 0, w: 12, h: 4 }]));
    expect(grid.style.gridTemplateRows).toBe('');
    expect(grid.className).not.toContain('flex-1');
    expect(cells[0]!.className).not.toContain('[contain:size]');
    expect(cells[0]!.style.gridColumn).toBe('1 / span 12');
  });

  it('streckt die Endzeile, wächst in der Hülle und hält die Zellen aus der Spurbemessung', () => {
    const { grid, cells } = mount(
      base([
        { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
        { elementId: 2, x: 0, y: 2, w: 12, h: 3, fillY: true },
      ])
    );
    expect(grid.style.gridTemplateRows).toBe('60px 60px 60px 60px minmax(60px, 1fr)');
    expect(grid.className).toContain('flex-1');
    for (const cell of cells) expect(cell.className).toContain('[contain:size]');
  });

  it('darf als Arbeitsfläche kleiner werden als sein Inhalt', () => {
    const { grid } = mount(
      base([{ elementId: 1, x: 0, y: 0, w: 12, h: 2, fillY: true }], 'viewport')
    );
    expect(grid.className).toContain('min-h-0');
    // Smaller than its content, yes — but not below `min(h, 3)` rows (ADR 0494, A4): with two
    // rows, both in full.
    expect(grid.style.gridTemplateRows).toBe('minmax(60px, 60px) minmax(60px, 1fr)');
  });

  it('lässt „bis zum Rand" an der letzten Rasterlinie enden', () => {
    const { cells } = mount(base([{ elementId: 1, x: 3, y: 0, w: 9, h: 2, fillX: true }]));
    expect(cells[0]!.style.gridColumn).toBe('4 / -1');
  });
});

describe('LayoutGrid mit Listen nach Inhalt (EL7)', () => {
  // Start page of the electrical app: header and two lists stacked. Measured in a real Chromium
  // (spike on the live DOM): The track `minmax(60px, auto)` grows with the rows, the upper limit on the
  // cell holds a long list in check. Secured here: what the renderer must set for it.
  const seite = base([
    { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
    { elementId: 2, x: 0, y: 2, w: 12, h: 3, fitContent: true },
    { elementId: 3, x: 0, y: 5, w: 12, h: 3, fitContent: true },
  ]);

  it('lässt die Zellen der Listen ohne Containment wachsen, mit Obergrenze', () => {
    const { grid, cells } = mount(seite);
    expect(grid.style.gridTemplateRows).toContain('minmax(60px, auto)');
    // No wrapper: Only filling needs the height of the display area.
    expect(grid.className).not.toContain('flex-1');
    for (const c of cells.slice(1)) {
      expect(c.className).not.toContain('[contain:size]');
      expect(c.style.maxHeight).toBe('640px');
      expect(c.hasAttribute('data-fit-content')).toBe(true);
    }
    // The header stays a fixed cell with containment.
    expect(cells[0]!.className).toContain('[contain:size]');
    expect(cells[0]!.style.maxHeight).toBe('');
  });

  it('wirkt auf einer Arbeitsfläche nicht — dort teilt das Raster die Höhe auf', () => {
    const { cells } = mount({
      ...seite,
      fit: 'viewport',
      items: [...seite.items, { elementId: 4, x: 0, y: 8, w: 12, h: 3, fillY: true }],
    });
    expect(cells[1]!.className).toContain('[contain:size]');
    expect(cells[1]!.style.maxHeight).toBe('');
  });
});

describe('LayoutGrid: Reiter nach Inhalt bis zum Anzeigebereich (ADR 0483)', () => {
  const items: LayoutItem[] = [
    { elementId: 1, x: 0, y: 0, w: 12, h: 3, fitContent: true },
    { elementId: 2, x: 0, y: 3, w: 12, h: 3, fitContent: true },
  ];

  it('die genannte Zelle wächst bis zum Anzeigebereich, die übrigen bis 640 px', () => {
    const { cells } = mount(base(items), (item) => item.elementId === 2);
    expect(cells[0]!.style.maxHeight).toBe('640px');
    // jsdom does not know `max()` as a value — it is only set via `inhaltsGrenzeCss` anyway
    // (checked in `layout-fill.test.ts`); what matters here is that the cell does not end at 640 px.
    expect(cells[1]!.style.maxHeight).not.toBe('640px');
  });

  it('ohne Angabe wie bisher: jede Zelle nach Inhalt bis 640 px', () => {
    const { cells } = mount(base(items));
    expect(cells.map((c) => c.style.maxHeight)).toEqual(['640px', '640px']);
  });
});

describe('LayoutGrid: Zelle des Formulars ohne Scrollkante (ADR 0485)', () => {
  const items: LayoutItem[] = [
    { elementId: 1, x: 0, y: 0, w: 8, h: 6, fitContent: true },
    { elementId: 2, x: 8, y: 0, w: 4, h: 6, fitContent: true },
    { elementId: 3, x: 0, y: 6, w: 12, h: 4 },
  ];

  it('die genannte Zelle schneidet mit clip statt hidden und wächst ohne Obergrenze', () => {
    const { cells } = mount(base(items), undefined, (item) => item.elementId !== 1);
    expect(cells[0]!.className).toContain('overflow-hidden');
    expect(cells[0]!.style.maxHeight).toBe('640px');
    // `hidden` would be a scroller that never scrolls for the sticky save bar.
    expect(cells[1]!.className).toContain('overflow-clip');
    expect(cells[1]!.className).not.toContain('overflow-hidden');
    expect(cells[1]!.style.maxHeight).toBe('');
    // A fixed cell without a scroll edge keeps its containment.
    expect(cells[2]!.className).toContain('overflow-clip');
  });

  it('ohne Angabe wie bisher: jede Zelle overflow-hidden', () => {
    const { cells } = mount(base(items));
    for (const c of cells) expect(c.className).toContain('overflow-hidden');
  });
});
