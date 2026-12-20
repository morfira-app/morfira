import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DataTableColumn, DataTableProps } from '../features/elements/table/DataTable.js';

/**
 * The table header with filters (ADR 0260).
 *
 * Four promises: Headings and filters each sit on **one** line (own filter row), all
 * filter fields carry the **same** background, the multi-select is a dropdown field with checkmarks,
 * and dependent filters only offer what still occurs under the other filters — without its
 * own, and without losing what is chosen.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'count' in opts ? `${key}:${String(opts['count'])}` : key,
    i18n: { language: 'de' },
  }),
}));

const { default: DataTable } = await import('../features/elements/table/DataTable.js');
const { narrowFilterOptions } = await import('../features/elements/table/table-filters.js');

type Film = { titel: string; disk: string; kategorie: string; gekauft: string };

const FILME: Film[] = [
  { titel: 'Monster Uni', disk: 'BluRay', kategorie: 'Kinder', gekauft: '' },
  { titel: 'Kings of Leon', disk: 'BluRay', kategorie: 'Musik', gekauft: '' },
  { titel: 'Rage against the machine', disk: 'BluRay', kategorie: 'Musik', gekauft: '2018-02-13' },
  { titel: 'Pink Floyd – Pulse', disk: 'DVD', kategorie: 'Musik', gekauft: '' },
  { titel: 'Findet Nemo', disk: 'DVD', kategorie: 'Kinder', gekauft: '' },
  { titel: 'Der Pate', disk: 'VHS', kategorie: 'Drama', gekauft: '' },
];

const spalte = (
  id: keyof Film,
  filter?: DataTableColumn<Film>['filter']
): DataTableColumn<Film> => ({
  id,
  header: id,
  cell: (r) => r[id],
  accessor: (r) => r[id],
  ...(filter ? { filter } : {}),
});

const COLUMNS: DataTableColumn<Film>[] = [
  spalte('titel', { type: 'text' }),
  spalte('disk', { type: 'multiselect' }),
  spalte('kategorie', { type: 'select' }),
  spalte('gekauft'),
];

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  document.body.innerHTML = '';
});

function mount(props: Partial<DataTableProps<Film>> = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      createElement(DataTable<Film>, { data: FILME, columns: COLUMNS, pagination: false, ...props })
    )
  );
}

const kopfZeilen = () => [...container!.querySelectorAll('thead > tr')] as HTMLTableRowElement[];
const filterZeile = () => container!.querySelector('tr[data-header-filters]') as HTMLElement;
const filterZelle = (i: number) => filterZeile().querySelectorAll('th')[i] as HTMLElement;
const sichtbareTitel = () =>
  [...container!.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')?.textContent);
/** The values that the category's select filter offers (without “Alle” (all)). */
const kategorieWerte = () =>
  [...filterZelle(2).querySelectorAll('option')].map((o) => o.value).filter((v) => v !== '');

function kategorieWaehlen(wert: string) {
  const select = filterZelle(2).querySelector('select') as HTMLSelectElement;
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(select, wert);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function diskAufklappen() {
  act(() => (filterZelle(1).querySelector('button') as HTMLButtonElement).click());
  return document.querySelector('[data-multiselect-panel]') as HTMLElement;
}

const diskWerte = (panel: HTMLElement) =>
  [...panel.querySelectorAll('label')].map((l) => l.textContent);

function diskHaken(panel: HTMLElement, wert: string) {
  const label = [...panel.querySelectorAll('label')].find((l) => l.textContent === wert)!;
  act(() => (label.querySelector('input') as HTMLInputElement).click());
}

describe('Kopf: Überschriften und Filter auf je einer Linie', () => {
  it('die Filter stehen in einer eigenen Zeile, die Überschriften-Zeile trägt keinen', () => {
    mount();
    const [titel, filter] = kopfZeilen();
    expect(titel!.querySelectorAll('input, select, button')).toHaveLength(0);
    expect(filter!.hasAttribute('data-header-filters')).toBe(true);
    // One cell per column — the column without a filter also holds its place.
    expect(filter!.querySelectorAll('th')).toHaveLength(4);
    expect(filterZelle(3).childElementCount).toBe(0);
  });

  it('ohne filternde Spalte gibt es keine Filterzeile, und die Linie bleibt unter den Überschriften', () => {
    mount({ columns: [spalte('titel'), spalte('disk')] });
    expect(filterZeile()).toBeNull();
    expect(kopfZeilen()[0]!.querySelector('th')!.className).toContain('border-b');
  });

  it('Reihenfolge mit Spaltengruppen: Gruppen, Überschriften, Filter', () => {
    mount({
      columnGroups: [
        {
          id: 'Medium',
          title: 'Medium',
          columns: ['disk', 'kategorie'],
          keep: ['disk'],
          collapsed: false,
        },
      ],
    });
    const zeilen = kopfZeilen();
    expect(zeilen).toHaveLength(3);
    expect(zeilen[0]!.hasAttribute('data-column-groups')).toBe(true);
    expect(zeilen[1]!.textContent).toContain('titel');
    expect(zeilen[2]!.hasAttribute('data-header-filters')).toBe(true);
  });

  it('alle Filterfelder tragen denselben Grund — Text, Auswahl und Mehrfachauswahl', () => {
    mount();
    const grund = (el: Element | null) =>
      (el as HTMLElement).className.split(' ').filter((c) => c.startsWith('bg-'));
    const text = grund(filterZelle(0).querySelector('input'));
    expect(text).toEqual(['bg-[var(--table-filter-bg,var(--surface))]']);
    expect(grund(filterZelle(1).querySelector('button'))).toEqual(text);
    expect(grund(filterZelle(2).querySelector('select'))).toEqual(text);
  });
});

describe('Mehrfachauswahl als Aufklappfeld', () => {
  it('zu: eine Zeile mit „Alle"; auf: ein Häkchen je Wert, mehrere in einem Zug', () => {
    mount();
    const knopf = filterZelle(1).querySelector('button') as HTMLButtonElement;
    expect(knopf.textContent).toContain('table.filterAll');
    expect(filterZelle(1).querySelector('select[multiple]')).toBeNull();

    const panel = diskAufklappen();
    expect(diskWerte(panel)).toEqual(['BluRay', 'DVD', 'VHS']);
    diskHaken(panel, 'DVD');
    diskHaken(panel, 'VHS');
    // The list stays open when ticking.
    expect(document.querySelector('[data-multiselect-panel]')).not.toBeNull();
    expect(sichtbareTitel()).toEqual(['Pink Floyd – Pulse', 'Findet Nemo', 'Der Pate']);
    expect(knopf.textContent).toContain('table.filterSelected:2');
  });

  it('„Auswahl aufheben" und Escape', () => {
    mount();
    let panel = diskAufklappen();
    diskHaken(panel, 'VHS');
    expect(filterZelle(1).querySelector('button')!.textContent).toContain('VHS');
    const aufheben = [...panel.querySelectorAll('button')].find(
      (b) => b.textContent === 'table.filterClear'
    )!;
    act(() => aufheben.click());
    expect(sichtbareTitel()).toHaveLength(6);

    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(document.querySelector('[data-multiselect-panel]')).toBeNull();
    panel = diskAufklappen();
    expect(panel).not.toBeNull();
  });
});

describe('Abhängige Filter', () => {
  it('ohne Schalter bietet jeder Filter alle Werte an', () => {
    mount();
    kategorieWaehlen('Drama');
    expect(diskWerte(diskAufklappen())).toEqual(['BluRay', 'DVD', 'VHS']);
  });

  it('mit Schalter nur die Werte, die es unter den übrigen Filtern gibt', () => {
    mount({ dependentFilters: true });
    kategorieWaehlen('Musik');
    expect(diskWerte(diskAufklappen())).toEqual(['BluRay', 'DVD']);
  });

  it('der eigene Filter zählt nicht mit — die Wahl lässt sich lockern', () => {
    mount({ dependentFilters: true });
    const panel = diskAufklappen();
    diskHaken(panel, 'BluRay');
    diskHaken(panel, 'DVD');
    kategorieWaehlen('Musik');
    // Narrowed only by “Disk”: Kinder stays selectable even though “Musik” is set; Drama (VHS only)
    // drops out. If the own filter counted too, only “Musik” would remain here.
    expect(kategorieWerte()).toEqual(['Kinder', 'Musik']);
  });

  it('Gewähltes bleibt in der Liste, auch wenn ein anderer Filter es ausschließt', () => {
    mount({ dependentFilters: true });
    const panel = diskAufklappen();
    diskHaken(panel, 'VHS');
    expect(kategorieWerte()).toEqual(['Drama']);
    kategorieWaehlen('Drama');
    // The text filter excludes “Der Pate”: No value matches anymore — the chosen ones stay.
    const text = filterZelle(0).querySelector('input') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(text, 'Nemo');
      text.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(diskWerte(document.querySelector('[data-multiselect-panel]') as HTMLElement)).toEqual([
      'VHS',
    ]);
    expect(kategorieWerte()).toEqual(['Drama']);
  });
});

describe('narrowFilterOptions', () => {
  const opts = ['a', 'b', 'c'].map((v) => ({ value: v, label: v.toUpperCase() }));

  it('behält Vorhandenes und Gewähltes, in der Reihenfolge der Liste', () => {
    expect(narrowFilterOptions(opts, new Set(['c']), ['a']).map((o) => o.value)).toEqual([
      'a',
      'c',
    ]);
  });

  it('ohne Treffer und ohne Wahl bleibt nichts', () => {
    expect(narrowFilterOptions(opts, new Set(), [])).toEqual([]);
  });
});
