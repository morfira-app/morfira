import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataTableColumn } from '../features/elements/table/DataTable.js';

/**
 * Demo finding EL14: with `options.responsive` narrow tables fold columns into a detail row.
 * Its arrow measured 13 × 20 px on the tablet although `touch` was set — like the paging arrows before EL11.
 * With `touch` it is now 44 px, and the lead column reserves 48 instead of 32 px for it.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { default: DataTable } = await import('../features/elements/table/DataTable.js');
const { pickHiddenColumns, RESPONSIVE_TOGGLE_WIDTH, RESPONSIVE_TOGGLE_WIDTH_TOUCH } =
  await import('../features/elements/table/responsive-columns.js');

type Zeile = { kunde: string; monteur: string; anruf: string };
const spalte = (id: keyof Zeile, extra: Partial<DataTableColumn<Zeile>> = {}) => ({
  id,
  header: id,
  width: 200,
  cell: (r: Zeile) => r[id],
  accessor: (r: Zeile) => r[id],
  ...extra,
});
const COLUMNS: DataTableColumn<Zeile>[] = [
  spalte('kunde'),
  spalte('anruf', { responsivePriority: 2 }),
  spalte('monteur', { responsivePriority: 3 }),
];

const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const originalRect = HTMLElement.prototype.getBoundingClientRect;
beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom computes no layout — the container is 450 px wide, the three columns need 600.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 450,
  });
  // “Aus dem Inhalt” (from the content) measures every header cell at 200 px; the table itself has room.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const width = this.hasAttribute('data-col-measure') ? 200 : this.tagName === 'TABLE' ? 600 : 0;
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0 } as DOMRect;
  };
});
afterAll(() => {
  if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original);
  HTMLElement.prototype.getBoundingClientRect = originalRect;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

function pfeil(touch: boolean) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(DataTable<Zeile>, {
        data: [{ kunde: 'Herr Groth', monteur: 'Mehmet Yildiz', anruf: '04.11.2026' }],
        columns: COLUMNS,
        pagination: false,
        responsive: true,
        layoutMode: 'fitColumns',
        touch,
      })
    )
  );
  return container.querySelector('[data-testid="table-row-toggle"]') as HTMLButtonElement | null;
}

describe('Aufklapp-Pfeil der Detailzeile mit options.touch (EL14)', () => {
  it('ist mit touch fingergroß — und bleibt ohne touch klein', () => {
    const gross = pfeil(true);
    expect(gross).not.toBeNull();
    expect(gross!.className).toContain('min-h-11');
    expect(gross!.className).toContain('min-w-11');
    act(() => root!.unmount());
    container!.remove();
    const klein = pfeil(false);
    expect(klein).not.toBeNull();
    expect(klein!.className).not.toContain('min-h-11');
  });

  it('„Aus dem Inhalt“: klappt nach den gemessenen Breiten ein, nicht nach pauschal 150 px', () => {
    // Due checks on the tablet: 6 × 150 = 900 px “fit” in 908 px, measured they overran by 78 px
    // and nothing folded. Here: 3 × 150 = 450 fits as a flat estimate, measured it is 600.
    const ohneBreite: DataTableColumn<Zeile>[] = COLUMNS.map((c) => {
      const { width, ...rest } = c;
      void width;
      return rest;
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root!.render(
        createElement(DataTable<Zeile>, {
          data: [{ kunde: 'Herr Groth', monteur: 'Mehmet Yildiz', anruf: '04.11.2026' }],
          columns: ohneBreite,
          pagination: false,
          responsive: true,
        })
      )
    );
    expect(container.querySelector('[data-testid="table-row-toggle"]')).not.toBeNull();
    const koepfe = [...container.querySelectorAll('th[data-col-measure]')].map((th) =>
      th.getAttribute('data-col-measure')
    );
    expect(koepfe).not.toContain('monteur');
  });

  it('die Einklapp-Rechnung reserviert den breiteren Pfeil', () => {
    // The wider arrow takes up space: where 32 px suffice, one more column has to give way at 48 px.
    const cols = [
      { id: 'kunde', width: 200 },
      { id: 'anruf', width: 100, responsivePriority: 2 },
      { id: 'monteur', width: 100, responsivePriority: 3 },
    ];
    // 400 px in 390 px: with a 32 px arrow (budget 358) “monteur” falls out (300 ≤ 358).
    expect([...pickHiddenColumns(390, cols, false, RESPONSIVE_TOGGLE_WIDTH)]).toEqual(['monteur']);
    // With 48 px (budget 342) likewise — at 340 px (budget 292) “anruf” has to give way as well.
    expect([...pickHiddenColumns(340, cols, false, RESPONSIVE_TOGGLE_WIDTH)]).toEqual(['monteur']);
    expect([...pickHiddenColumns(340, cols, false, RESPONSIVE_TOGGLE_WIDTH_TOUCH)]).toEqual([
      'monteur',
      'anruf',
    ]);
  });
});
