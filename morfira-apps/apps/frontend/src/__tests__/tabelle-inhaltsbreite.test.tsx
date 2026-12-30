import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataTableColumn, DataTableProps } from '../features/elements/table/DataTable.js';

/**
 * “Aus dem Inhalt (konstant)” (from the content, constant) and the second look of the column groups (ADR 0263).
 *
 * The promises: A column is measured by what it **shows**, and never again afterwards — not
 * even when a column group expands or collapses. The table is as wide as its columns:
 * With `w-full` the browser distributed the rest onto the remaining columns as soon as a group closed.
 * With “Spalten ziehbar” (columns draggable), every column so far got TanStack's default of 150 px.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const { default: DataTable, tableLayoutClass } =
  await import('../features/elements/table/DataTable.js');
const { needsMeasure } = await import('../features/elements/table/use-content-widths.js');
const { columnGroupLook } = await import('../features/elements/table/column-groups.js');

type Zeile = { name: string; strasse: string; ort: string };
const ZEILEN: Zeile[] = [{ name: 'Anna', strasse: 'Hauptstraße 1', ort: 'Köln' }];

/** What the browser would determine as the natural width per column in the measuring pass. */
const NATUERLICH: Record<string, number> = { name: 90, strasse: 180, ort: 70 };

const spalte = (id: keyof Zeile): DataTableColumn<Zeile> => ({
  id,
  header: id,
  cell: (r) => r[id],
  accessor: (r) => r[id],
});
const COLUMNS = [spalte('name'), spalte('strasse'), spalte('ort')];
const GRUPPE = {
  id: 'Anschrift',
  title: 'Anschrift',
  columns: ['strasse', 'ort'],
  keep: ['strasse'],
  collapsed: false,
};

let gemessen = 0;
let tabellenBreite = 500;
/** Width of the slot (the table's scroll frame) — 0 means: unknown, as in jsdom without layout. */
let fachBreite = 0;
const originalRect = HTMLElement.prototype.getBoundingClientRect;
const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom does no layout — the header cell reports the width the browser would have.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const id = this.getAttribute('data-col-measure');
    if (id !== null) gemessen++;
    // The table itself has area — unless a test hides it (tab, dialog).
    const width =
      id !== null ? (NATUERLICH[id] ?? 0) : this.tagName === 'TABLE' ? tabellenBreite : 0;
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0 } as DOMRect;
  };
  // The scroll frame reports the element's width; `useElementWidth` reads it without ResizeObserver.
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.className.includes('overflow-auto') ? fachBreite : 0;
    },
  });
});
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = originalRect;
  if (originalClientWidth)
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  gemessen = 0;
  tabellenBreite = 500;
  fachBreite = 0;
});

function mount(props: Partial<DataTableProps<Zeile>> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  rerender(props);
}

/** The same table with new props — like a reload of the source. */
function rerender(props: Partial<DataTableProps<Zeile>> = {}) {
  act(() =>
    root!.render(
      createElement(DataTable<Zeile>, {
        data: ZEILEN,
        columns: COLUMNS,
        pagination: false,
        ...props,
      })
    )
  );
}

const px = (wert: string | undefined) => Number.parseFloat(wert ?? '');

const table = () => container!.querySelector('table') as HTMLTableElement;
const breite = (id: string) =>
  (container!.querySelector(`th[data-col-measure="${id}"]`) as HTMLElement | null)?.style.width;

describe('Spaltenbreite „Aus dem Inhalt"', () => {
  it('misst jede Spalte am Gezeigten und legt die Tabelle auf die Summe fest', () => {
    mount();
    expect(breite('name')).toBe('90px');
    expect(breite('strasse')).toBe('180px');
    expect(breite('ort')).toBe('70px');
    expect(table().className).toContain('table-fixed');
    expect(table().className).not.toContain('w-full');
    expect(table().style.width).toBe('340px');
  });

  it('bleibt beim Zu- und Aufklappen einer Spaltengruppe konstant', () => {
    mount({ columnGroups: [GRUPPE] });
    const vorher = gemessen;
    const knopf = container!.querySelector<HTMLButtonElement>('[data-column-group] button')!;

    act(() => knopf.click());
    expect(breite('ort')).toBeUndefined(); // collapsed, not drawn
    expect(breite('name')).toBe('90px');
    expect(breite('strasse')).toBe('180px');
    // The table shrinks by the hidden column, instead of distributing the rest onto the others.
    expect(table().style.width).toBe('270px');

    act(() => knopf.click());
    expect(breite('ort')).toBe('70px');
    expect(table().style.width).toBe('340px');
    // Nothing was measured anew — the widths are held.
    expect(gemessen).toBe(vorher);
  });

  it('misst eine anfangs zugeklappte Spalte erst beim Aufklappen — ohne die übrigen anzufassen', () => {
    mount({ columnGroups: [{ ...GRUPPE, collapsed: true }] });
    expect(breite('ort')).toBeUndefined();
    expect(table().style.width).toBe('270px');

    act(() => container!.querySelector<HTMLButtonElement>('[data-column-group] button')!.click());
    expect(breite('ort')).toBe('70px');
    expect(breite('strasse')).toBe('180px');
    expect(table().style.width).toBe('340px');
  });

  it('misst nicht, solange die Tabelle unsichtbar ist — 0 px würden sonst festgehalten', () => {
    tabellenBreite = 0;
    mount();
    expect(gemessen).toBe(0);
    expect(breite('strasse')).toBe('');
    expect(table().className).toContain('table-auto');
  });

  it('gibt einer sortierbaren Spalte Platz für den Sortierpfeil', () => {
    mount({ columns: [{ ...spalte('name'), sortable: true }, spalte('strasse'), spalte('ort')] });
    expect(breite('name')).toBe('104px');
  });

  it('nimmt mit „Spalten ziehbar" die gemessene Breite statt pauschal 150 px', () => {
    mount({ resizable: true });
    expect(breite('strasse')).toBe('180px');
  });

  it('lässt eine konfigurierte Breite stehen und misst sie nicht', () => {
    mount({ columns: [{ ...spalte('name'), width: 222 }, spalte('strasse'), spalte('ort')] });
    expect(breite('name')).toBe('222px');
    expect(table().style.width).toBe('472px');
  });

  it('ohne Spalte — Spalten aus den Daten, aber keine Zeile — bleibt die Tabelle voll breit', () => {
    // Electrical start page (EL7): “Termine heute” (appointments today) without appointments was 0 px wide, the empty message
    // stood word by word one under the other and made the list 538 px tall in content height.
    mount({ data: [], columns: [], emptyText: 'Keine Einträge' });
    expect(table().className).toContain('w-full');
    expect(table().className).not.toContain('table-fixed');
    expect(table().style.width).toBe('');
    expect(container!.textContent).toContain('Keine Einträge');
  });

  it('„Auf Elementbreite einpassen" und „Browser entscheidet" bleiben auf voller Breite', () => {
    mount({ layoutMode: 'fitColumns' });
    expect(table().className).toContain('w-full');
    act(() => root!.unmount());
    container!.remove();
    mount({ layoutMode: 'auto' });
    expect(table().className).toContain('w-full');
    expect(table().className).not.toContain('table-fixed');
  });
});

describe('Leere Tabelle „Aus dem Inhalt“ (ADR 0457, P2)', () => {
  it('ohne Zeilen voll breit, mit den ersten Zeilen die Summe, auf null gefiltert bleibt sie', () => {
    // Before: only as wide as its headers — “Keine Einträge” (no entries) stood in a hand's breadth.
    mount({ data: [], emptyText: 'Keine Einträge' });
    expect(table().className).toContain('w-full');
    expect(table().className).not.toContain('table-fixed');
    expect(table().style.width).toBe('');

    rerender({ data: ZEILEN });
    expect(table().className).toContain('table-fixed');
    expect(table().style.width).toBe('340px');

    // A server filter that finds nothing: The measurement already carries rows and stays.
    rerender({ data: [], emptyText: 'Keine Einträge' });
    expect(table().className).toContain('table-fixed');
    expect(table().style.width).toBe('340px');
  });
});

describe('„Volle Breite füllen, nie stauchen“ (ADR 0457, P1)', () => {
  it('Platz übrig: streckt auf die Elementbreite, keine Spalte unter ihrer Messung', () => {
    fachBreite = 500;
    mount({ layoutMode: 'fill' });
    expect(table().className).toContain('table-fixed');
    expect(table().style.width).toBe('500px');
    let summe = 0;
    for (const id of ['name', 'strasse', 'ort']) {
      expect(px(breite(id))).toBeGreaterThanOrEqual(NATUERLICH[id]!);
      summe += px(breite(id));
    }
    expect(summe).toBe(500);
  });

  it('zu wenig Platz: jede Spalte bleibt bei ihrer Messung, die Tabelle wird breiter als das Fach', () => {
    fachBreite = 200;
    mount({ layoutMode: 'fill' });
    expect(table().style.width).toBe('340px');
    expect(breite('name')).toBe('90px');
    expect(breite('strasse')).toBe('180px');
    expect(breite('ort')).toBe('70px');
    // Sideways the frame scrolls, not the page.
    expect(table().parentElement?.className ?? '').toContain('overflow-auto');
  });

  it('Gegenprobe „Auf Elementbreite einpassen“: staucht unter die Inhaltsbreite', () => {
    fachBreite = 200;
    mount({ layoutMode: 'fitColumns' });
    expect(table().className).toContain('w-full');
    expect(px(breite('strasse'))).toBeLessThan(NATUERLICH['strasse']!);
  });

  it('eine konfigurierte Breite bleibt, gestreckt werden nur die gemessenen', () => {
    fachBreite = 600;
    mount({
      layoutMode: 'fill',
      columns: [{ ...spalte('name'), width: 222 }, spalte('strasse'), spalte('ort')],
    });
    expect(breite('name')).toBe('222px');
    expect(px(breite('strasse')) + px(breite('ort'))).toBe(378);
    expect(table().style.width).toBe('600px');
  });

  it('nur feste Breiten (nichts zu strecken): trotzdem so breit wie das Fach', () => {
    // Finding in the browser: an empty list with only the actions column was 96 px wide.
    fachBreite = 600;
    mount({
      layoutMode: 'fill',
      columns: [
        { ...spalte('name'), width: 100 },
        { ...spalte('strasse'), width: 100 },
        { ...spalte('ort'), width: 100 },
      ],
    });
    expect(table().style.width).toBe('600px');
  });

  it('ohne bekannte Elementbreite wie „Aus dem Inhalt“', () => {
    mount({ layoutMode: 'fill' });
    expect(table().style.width).toBe('340px');
  });
});

describe('Leere Tabelle „Volle Breite füllen“ ab Optik-Generation 2 (ADR 0476)', () => {
  it('leere Tabelle mit `fill` ist so breit wie ihr Element, nicht wie ihre Köpfe', () => {
    // Spike V4: `/physio/start` on the tablet — “Heute stehen keine Termine an.” (no appointments today) in a table that
    // scrolled 47 px sideways because the sum of the headers was wider than the slot.
    fachBreite = 200;
    mount({ layoutMode: 'fill', emptyFillsWidth: true, data: [], emptyText: 'Keine Einträge' });
    expect(table().style.width).toBe('');
    expect(table().className).toContain('w-full');
    expect(table().className).not.toContain('table-fixed');

    // With the first rows, “never squash” applies again: sum of the measurement, sideways in the frame.
    rerender({ layoutMode: 'fill', emptyFillsWidth: true, data: ZEILEN });
    expect(table().style.width).toBe('340px');
  });

  it('Gegenprobe ohne die Regel (Generation 1): die leere Tabelle nimmt die Summe der Köpfe', () => {
    fachBreite = 200;
    mount({ layoutMode: 'fill', data: [], emptyText: 'Keine Einträge' });
    expect(table().style.width).toBe('340px');
  });

  it('passen die Köpfe ins Fach, füllt die leere Tabelle wie bisher', () => {
    fachBreite = 500;
    mount({ layoutMode: 'fill', emptyFillsWidth: true, data: [] });
    expect(table().style.width).toBe('500px');
  });
});

describe('Zusatzbreite an Textspalten (ADR 0476)', () => {
  it('Spalten mit `grow: false` behalten ihre Messung, die übrigen nehmen den Überschuss', () => {
    fachBreite = 500;
    mount({
      layoutMode: 'fill',
      columns: [spalte('name'), { ...spalte('strasse'), grow: false }, spalte('ort')],
    });
    expect(table().style.width).toBe('500px');
    expect(breite('strasse')).toBe('180px');
    expect(px(breite('name')) + px(breite('ort'))).toBe(320);
    expect(px(breite('name'))).toBeGreaterThan(90);
    expect(px(breite('ort'))).toBeGreaterThan(70);
  });
});

describe('Spalte ziehen bei „Volle Breite füllen“ (ADR 0459, Nachtrag zu ADR 0457)', () => {
  /** Drags the column's handle from x = 100 to x = 100 + dx and lets go. */
  function ziehe(id: string, dx: number) {
    const griff = container!.querySelector(
      `th[data-col-measure="${id}"] [aria-label="table.resizeColumn"]`
    ) as HTMLElement;
    expect(griff, `Griff an ${id}`).not.toBeNull();
    act(() => {
      griff.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 100 }));
    });
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100 + dx }));
    });
    act(() => {
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 100 + dx }));
    });
  }

  it('das Ziehen beginnt bei der gestreckten Breite, nicht bei der Messung', () => {
    fachBreite = 500;
    mount({ layoutMode: 'fill', resizable: true });
    const gestreckt = px(breite('strasse'));
    // Stretched means: wider than measured — otherwise the case would check nothing.
    expect(gestreckt).toBeGreaterThan(NATUERLICH['strasse']!);
    ziehe('strasse', 10);
    // Before, the column jumped back to 180 + 10 px on the first grab.
    expect(px(breite('strasse'))).toBe(gestreckt + 10);
  });

  it('auch „Auf Elementbreite einpassen“ beginnt bei der angezeigten Breite, nicht bei 150 px', () => {
    fachBreite = 500;
    mount({ layoutMode: 'fitColumns', resizable: true });
    const angezeigt = px(breite('strasse'));
    expect(angezeigt).not.toBe(150);
    ziehe('strasse', -10);
    expect(px(breite('strasse'))).toBe(angezeigt - 10);
  });
});

describe('Spaltenbreite: die reinen Teile', () => {
  it('der Messdurchgang lässt den Browser rechnen und blendet Filter- und Entwurfszeile aus', () => {
    const cls = tableLayoutClass('fitData', true, undefined);
    expect(cls).toContain('table-auto');
    expect(cls).toContain('w-max');
    expect(cls).toContain('[&_tr[data-header-filters]]:hidden');
    expect(cls).toContain('[&_tr[data-draft-row]]:hidden');
    expect(tableLayoutClass('fitData', false, 300)).toBe('table-fixed');
    // If a width is missing, better the automatic layout than a wrongly fixed table.
    expect(tableLayoutClass('fitData', false, undefined)).toBe('w-full');
  });

  it('misst nur Neues, Geändertes und — einmal — was ohne Zeilen gemessen wurde', () => {
    const store = new Map([
      ['a', { key: 'A', px: 80, provisional: false }],
      ['b', { key: 'B', px: 60, provisional: true }],
    ]);
    const spalten = [
      { id: 'a', key: 'A', sortable: false },
      { id: 'b', key: 'B', sortable: false },
      { id: 'c', key: 'C', sortable: false },
    ];
    expect(needsMeasure(store, spalten, false).map((c) => c.id)).toEqual(['c']);
    expect(needsMeasure(store, spalten, true).map((c) => c.id)).toEqual(['b', 'c']);
    expect(
      needsMeasure(store, [{ id: 'a', key: 'A neu', sortable: false }], true).map((c) => c.id)
    ).toEqual(['a']);
  });
});

describe('Optik der Spaltengruppen', () => {
  it('liest die Optik tolerant — Unbekanntes ist die Vorgabe', () => {
    expect(columnGroupLook('centered')).toBe('centered');
    expect(columnGroupLook('compact')).toBe('compact');
    expect(columnGroupLook(undefined)).toBe('compact');
    expect(columnGroupLook('fett')).toBe('compact');
  });

  it('„Zentriert": Titel mittig in Kopfgröße, Plus/Minus klappt auf und zu', () => {
    mount({ columnGroups: [GRUPPE], columnGroupLook: 'centered' });
    const zelle = container!.querySelector('[data-column-group="Anschrift"]') as HTMLElement;
    expect(zelle.className).toContain('text-center');
    expect(zelle.className).toContain('text-[length:var(--table-header-size,inherit)]');
    expect(zelle.className).not.toContain('text-xs');
    expect(zelle.textContent).toContain('Anschrift');
    expect(zelle.textContent).not.toContain('▾');

    const knopf = zelle.querySelector('button') as HTMLButtonElement;
    expect(knopf.getAttribute('aria-label')).toBe('table.groupCollapse');
    act(() => knopf.click());
    expect(breite('ort')).toBeUndefined();
    const zu = container!.querySelector('[data-column-group="Anschrift"] button')!;
    expect(zu.getAttribute('aria-expanded')).toBe('false');
    expect(zu.getAttribute('aria-label')).toBe('table.groupExpand (+1)');
  });

  it('ohne Wahl bleibt die kompakte Gruppenzeile, wie sie war', () => {
    mount({ columnGroups: [GRUPPE] });
    const zelle = container!.querySelector('[data-column-group="Anschrift"]') as HTMLElement;
    expect(zelle.className).toContain('text-left');
    expect(zelle.textContent).toContain('▾');
  });
});

/**
 * The detail row of the columns that gave way (ADR 0639). It appears exactly when space is short — and
 * had two fixed columns: on a tablet next to an open menu about 60 px were left for each value.
 */
describe('Aufgeklappte Zeile bei wenig Platz', () => {
  it('stellt die Angaben untereinander und lässt lange Werte umbrechen', () => {
    fachBreite = 200;
    mount({
      responsive: true,
      columns: [
        { ...spalte('name'), width: 120 },
        { ...spalte('strasse'), width: 180, responsivePriority: 2 },
        { ...spalte('ort'), width: 120, responsivePriority: 1 },
      ],
    });
    expect(container!.querySelector('[data-col-measure="strasse"]')).toBeNull();
    const arrow = container!.querySelector<HTMLButtonElement>('tbody button')!;
    act(() => arrow.click());
    const value = [...container!.querySelectorAll('span')].find(
      (n) => n.textContent === 'Hauptstraße 1'
    )!;
    const classes = (n: Element | null) => n?.className.split(' ') ?? [];
    expect(classes(value)).toEqual(expect.arrayContaining(['min-w-0', 'break-words']));
    // One pair per line; two only where the table itself (not the window) is wide enough.
    const grid = value.parentElement!.parentElement!;
    expect(classes(grid)).toEqual(expect.arrayContaining(['grid-cols-1', '@2xl:grid-cols-2']));
    expect(classes(grid)).not.toContain('grid-cols-2');
    expect(classes(grid.parentElement)).toContain('@container');
  });

  // Measured on the example apps: side by side “from” and “to” had 41–63 px, a date needs 100.
  it('„von“ und „bis“ im Tabellenkopf stehen untereinander, wenn der Filter hinter dem Knopf steckt', () => {
    const columns = [
      { ...spalte('name'), filter: { type: 'date' } } as DataTableColumn<Zeile>,
      spalte('strasse'),
    ];
    const pair = () =>
      container!.querySelector('thead input[type="date"]')!.parentElement!.className.split(' ');
    // A row that is always there stays flat — it would make every header taller for good.
    mount({ columns });
    expect(pair()).not.toContain('flex-wrap');
    rerender({ columns, filterRow: 'collapsed' });
    act(() =>
      container!.querySelector<HTMLButtonElement>('[data-testid="table-filter-toggle"]')!.click()
    );
    expect(pair()).toContain('flex-wrap');
    const field = container!.querySelector('thead input[type="date"]')!;
    expect(field.className.split(' ')).toEqual(
      expect.arrayContaining(['flex-1', 'min-w-[min(100%,7.5rem)]'])
    );
  });
});
