import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DataTableColumn, DataTableProps } from '../features/elements/table/DataTable.js';

/**
 * Demo finding EL14: with `options.responsive` narrow tables fold columns into a detail row.
 * Its arrow measured 13 × 20 px on the tablet although `touch` was set — like the paging arrows before EL11.
 * With `touch` it is now 44 px, and the lead column reserves 48 instead of 32 px for it.
 *
 * Without `touch` it stayed 15 × 20 px (finding BA44): 13–21 % of its column reacted, a tap beside it did
 * nothing — and it is the only way to the folded columns. The button now covers the cell. It ends at the
 * row: a fixed 44 px target would open the neighbor in a compact table.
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

function pfeil(touch: boolean, extra: Partial<DataTableProps<Zeile>> = {}) {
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
        ...extra,
      })
    )
  );
  return container.querySelector('[data-testid="table-row-toggle"]') as HTMLButtonElement | null;
}

/** The visible arrow: it stands beside the button, which only is the target. */
const zeichen = (knopf: HTMLElement) => knopf.nextElementSibling as HTMLElement;

describe('Aufklapp-Pfeil der Detailzeile mit options.touch (EL14)', () => {
  it('ist mit touch fingergroß — und bleibt ohne touch klein', () => {
    const gross = pfeil(true);
    expect(gross).not.toBeNull();
    // The glyph reserves the row height; the button lies over the whole cell.
    expect(zeichen(gross!).className).toContain('min-h-11');
    expect(zeichen(gross!).className).toContain('min-w-11');
    act(() => root!.unmount());
    container!.remove();
    const klein = pfeil(false);
    expect(klein).not.toBeNull();
    expect(zeichen(klein!).className).not.toContain('min-h-11');
  });

  it('BA44: der Knopf füllt seine Zelle und endet an der Zeile', () => {
    for (const touch of [false, true]) {
      const knopf = pfeil(touch)!;
      const klassen = knopf.className.split(' ');
      // Top and bottom of the cell are the row — no fixed height that would reach into the neighbor.
      expect(klassen).toEqual(
        expect.arrayContaining(['absolute', 'inset-y-0', 'left-0', 'w-full'])
      );
      expect(knopf.className).not.toMatch(/(^|[\s:])(min-)?h-/);
      expect(knopf.closest('td')!.className.split(' ')).toContain('relative');
      act(() => root!.unmount());
      container!.remove();
    }
  });

  it('BA44: am Tablet reicht er über den freien Rand der nächsten Zelle — nicht über ein Kästchen', () => {
    const rand = 'w-[calc(100%+var(--table-cell-px,0.75rem))]';
    const allein = pfeil(false)!.className.split(' ');
    expect(allein).toEqual(expect.arrayContaining([`max-lg:${rand}`, `pointer-coarse:${rand}`]));
    act(() => root!.unmount());
    container!.remove();
    expect(pfeil(false, { selectable: 'multi' })!.className).not.toContain('calc(');
  });

  it('BA44: ein Tipp klappt auf und zu, sagt den Zustand an und wählt die Zeile nicht', () => {
    const zeileGewaehlt = vi.fn();
    const knopf = pfeil(false, { onRowClick: zeileGewaehlt })!;
    expect(knopf.getAttribute('aria-expanded')).toBe('false');
    expect(container!.textContent).not.toContain('Mehmet Yildiz');
    act(() => knopf.click());
    expect(knopf.getAttribute('aria-expanded')).toBe('true');
    expect(container!.textContent).toContain('Mehmet Yildiz');
    act(() => knopf.click());
    expect(knopf.getAttribute('aria-expanded')).toBe('false');
    expect(zeileGewaehlt).not.toHaveBeenCalled();
  });

  it('BA44: Es gibt genau einen Aufklapp-Pfeil — auch die Detailfelder nutzen ihn', () => {
    // `detailFields` drew its own copy, which knew neither `touch` nor the larger target.
    const ordner = resolve(process.cwd(), 'src/features/elements/table');
    const mitPfeil = readdirSync(ordner).filter(
      (f) =>
        f.endsWith('.tsx') &&
        readFileSync(resolve(ordner, f), 'utf8').includes('table.toggleDetail')
    );
    expect(mitPfeil).toEqual(['RowToggle.tsx']);
    expect(readFileSync(resolve(ordner, 'TableElement.tsx'), 'utf8')).toContain('<RowToggle');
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
