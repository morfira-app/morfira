import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Table as cards (demo finding U16, ADR 0392): At the counter and on the construction site there were tables with
 * small buttons. The cards are not a data world of their own — what is checked is that they show the same cells,
 * conditions and actions of the table, that the buttons have finger size and that a click on the
 * card selects like a click on the row.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: { count?: number }) =>
      o?.count !== undefined ? `${key}:${o.count}` : key,
    i18n: { language: 'de' },
  }),
}));
const navigate = vi.fn(() => Promise.resolve());
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useParams: () => ({}),
}));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { cardSlots, sortRows } = await import('../features/elements/table/CardList.js');

const rows = [
  { record_key: 'a', kunde: 'Meier', status: 'offen', abholung: '2026-11-05', artikel: 'Brot' },
  { record_key: 'b', kunde: 'Schulz', status: 'bereit', abholung: '2026-11-04', artikel: 'Eier' },
];

const SPALTEN = [
  { field: 'kunde', title: 'Kunde' },
  {
    field: 'status',
    title: 'Status',
    formatter: { type: 'badge', params: { colors: { bereit: 'green' } } },
  },
  { field: 'abholung', title: 'Abholung' },
  { field: 'artikel', title: 'Artikel' },
];

function element(options: Record<string, unknown>, columns: unknown[] = SPALTEN): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'theke',
    config: {
      columns,
      options: { cards: true, pagination: false, ...options },
    },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
}

const emptyContext = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test', APP_SLUG: 'laden' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement | undefined;
let root: Root | undefined;
let kontext: ReturnType<typeof usePageContext> | undefined;

function Spion(): null {
  kontext = usePageContext();
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  navigate.mockClear();
});

function render(
  options: Record<string, unknown>,
  data: unknown[] = rows,
  columns: unknown[] = SPALTEN
): HTMLDivElement {
  const tree: ReactElement = createElement(PageContextProvider, {
    initialContext: emptyContext,
    children: [
      createElement(Spion, { key: 's' }),
      createElement(ReloadContext.Provider, {
        key: 't',
        value: {
          liveData: {},
          reloadingIds: new Set<number>(),
          elementErrors: {},
          triggerReload: vi.fn(),
          triggerReloadMany: vi.fn(),
          reloadAll: vi.fn(),
        },
        children: createElement(TableElement, {
          element: element(options, columns),
          initialData: data,
          appId: 1,
          pageId: 1,
        }),
      }),
    ],
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(tree));
  return container;
}

const karten = (el: HTMLElement) => [...el.querySelectorAll('[data-testid="table-card"]')];

describe('Tabelle als Karten', () => {
  it('zeigt jede Zeile als Karte statt einer Tabelle — Titel, Plakette, Felder', () => {
    const el = render({ cardTitle: 'kunde', cardBadges: ['status'], cardFields: ['abholung'] });
    expect(el.querySelector('table')).toBeNull();
    const [erste] = karten(el);
    expect(karten(el)).toHaveLength(2);
    expect(erste?.textContent).toContain('Meier');
    expect(erste?.textContent).toContain('offen');
    expect(erste?.querySelector('dt')?.textContent).toBe('Abholung');
    expect(erste?.querySelector('dd')?.textContent).toBe('2026-11-05');
    // Only the chosen fields — “Artikel” (item) is not on the card.
    expect(erste?.textContent).not.toContain('Brot');
  });

  it('eine Plakette ohne Wert fällt weg, statt als leere Pille zu stehen', () => {
    // Defect list live: `lage` is only set for due defects.
    const el = render({ cardTitle: 'kunde', cardBadges: ['status', 'artikel'] }, [
      { record_key: 'a', kunde: 'Meier', status: 'offen', artikel: '' },
      { record_key: 'b', kunde: 'Schulz', status: '', artikel: null },
    ]);
    const [meier, schulz] = karten(el);
    const pillen = (k: Element | undefined) =>
      k?.firstElementChild?.children[1]?.children.length ?? 0;
    expect(pillen(meier)).toBe(1);
    expect(meier?.textContent).toContain('offen');
    // With no badge at all, its space drops out too.
    expect(schulz?.firstElementChild?.children).toHaveLength(1);
  });

  it('Zeilen-Aktionen erscheinen nach ihrer Bedingung und in Fingergröße', () => {
    const el = render({
      rowActions: [
        {
          type: 'navigate',
          label: 'Abgeholt',
          variant: 'primary',
          url: '/laden/abholung?key=${row.record_key}',
          visibleIf: [{ field: 'status', op: '==', value: 'bereit' }],
        },
      ],
    });
    const [meier, schulz] = karten(el);
    expect(meier?.querySelector('button')).toBeNull();
    const knopf = schulz?.querySelector('button');
    expect(knopf?.textContent).toBe('Abgeholt');
    expect(knopf?.className).toContain('min-h-11');
    // `primary` is the next step: filled instead of gray (before, the value silently fell back to `default`).
    expect(knopf?.className).toContain('bg-[var(--app-accent,#2563eb)]');
    act(() => knopf?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(navigate.mock.calls[0])).toContain('key=b');
  });

  it('ein Klick auf die Karte wählt aus und meldet die Zeile an die Seite', () => {
    const el = render({ selectable: 'single' });
    const [, schulz] = karten(el);
    act(() => schulz?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(schulz?.getAttribute('aria-pressed')).toBe('true');
    const theke = kontext?.getTree().page.elements['theke'] as { value?: { kunde?: string } };
    expect(theke?.value?.kunde).toBe('Schulz');
  });

  it('zeigt mit Paginierung erst eine Seite und dann auf Wunsch mehr', () => {
    const viele = Array.from({ length: 5 }, (_, i) => ({ record_key: `k${i}`, kunde: `K${i}` }));
    const el = render({ pagination: true, pageSize: 2 }, viele);
    expect(karten(el)).toHaveLength(2);
    const mehr = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('cardsMore')
    );
    expect(mehr?.textContent).toBe('table.cardsMore:3');
    // 38 px on the desktop, a 44 px target on the tablet (BA13).
    expect(mehr?.className.split(' ')).toEqual(
      expect.arrayContaining(['py-2', 'max-lg:min-h-11', 'pointer-coarse:min-h-11'])
    );
    act(() => mehr?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(karten(el)).toHaveLength(4);
  });
});

describe('Filter über den Karten (ADR 0397)', () => {
  // Defect list live: With cards the five column filters disappeared (project, trade, company …).
  const gefiltert = [
    { field: 'kunde', title: 'Kunde', filter: { type: 'text' } },
    { field: 'status', title: 'Status', filter: { type: 'select' } },
    { field: 'abholung', title: 'Abholung', filter: { type: 'date' } },
    { field: 'artikel', title: 'Artikel' },
  ];
  const drei = [
    ...rows,
    { record_key: 'c', kunde: 'Bauer', status: 'offen', abholung: '2026-11-09' },
  ];
  const leiste = (el: HTMLElement) => el.querySelector('[data-testid="table-card-filters"]');
  const waehle = (sel: HTMLSelectElement, wert: string) =>
    act(() => {
      sel.value = wert;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });

  it('stellt die Spaltenfilter der Tabelle über die Karten — in Fingergröße', () => {
    const el = render({}, drei, gefiltert);
    const l = leiste(el);
    expect(l?.textContent).toContain('Kunde');
    expect(l?.textContent).toContain('Status');
    // Columns without a filter do not get one.
    expect(l?.textContent).not.toContain('Artikel');
    const sel = l?.querySelector('select');
    expect(sel?.className).toContain('min-h-11');
    // The stock of values comes from the data, as in the table.
    expect([...(sel?.options ?? [])].map((o) => o.value)).toEqual(['', 'bereit', 'offen']);
  });

  it('filtert mit denselben Prädikaten wie die Tabelle und setzt zurück', () => {
    const el = render({}, drei, gefiltert);
    waehle(leiste(el)!.querySelector('select')!, 'offen');
    expect(karten(el).map((k) => k.textContent)).toEqual([
      expect.stringContaining('Meier'),
      expect.stringContaining('Bauer'),
    ]);
    // Date range from 6.11. — the same day comparison as in the table header.
    const [von] = [...leiste(el)!.querySelectorAll('input[type="date"]')] as HTMLInputElement[];
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(von, '2026-11-06');
      von!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(karten(el)).toHaveLength(1);
    expect(karten(el)[0]?.textContent).toContain('Bauer');
    const zurueck = [...el.querySelectorAll('button')].find(
      (b) => b.textContent === 'table.filterReset'
    );
    act(() => zurueck?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(karten(el)).toHaveLength(3);
  });

  it('nichts passt: ein eigener Hinweis statt „keine Daten“', () => {
    const el = render({}, drei, gefiltert);
    const text = leiste(el)!.querySelector('input:not([type])') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(text, 'gibtsnicht');
      text.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(karten(el)).toHaveLength(0);
    expect(el.textContent).toContain('table.cardsNoMatch');
  });

  // Two date fields shared one 11rem column: 83 px each, the date was cut off after the month (ADR 0639).
  it('Datum von … bis bekommt zwei Spalten und bricht um, statt das Datum abzuschneiden', () => {
    const el = render({}, drei, [
      ...gefiltert,
      { field: 'menge', title: 'Menge', filter: { type: 'number' } },
    ]);
    const field = (type: string) =>
      leiste(el)!.querySelector<HTMLInputElement>(`input[type="${type}"]`)!;
    const classes = (n: Element | null) => n?.className.split(' ') ?? [];
    const dateField = field('date');
    // The label is measured against the filter bar, not the window — hence a container around the grid.
    expect(classes(leiste(el)!.parentElement)).toContain('@container');
    expect(classes(dateField.closest('label'))).toContain('@min-[22.5rem]:col-span-2');
    expect(classes(dateField.parentElement)).toContain('flex-wrap');
    expect(classes(dateField)).toEqual(
      expect.arrayContaining(['flex-1', 'min-w-[min(100%,7.5rem)]'])
    );
    // A number is short: one column suffices, the fields still wrap instead of shrinking to nothing.
    const numberField = field('number');
    expect(classes(numberField.closest('label'))).not.toContain('@min-[22.5rem]:col-span-2');
    expect(classes(numberField)).toEqual(
      expect.arrayContaining(['flex-1', 'min-w-[min(100%,5rem)]'])
    );
  });

  it('serverseitige Tabellen bekommen keine Leiste — die Karten zeigen nur eine Seite', () => {
    const el = render({ serverMode: true }, drei, gefiltert);
    expect(leiste(el)).toBeNull();
  });
});

describe('cardSlots und sortRows', () => {
  it('ohne Angabe: erste Spalte Titel, alle übrigen Felder', () => {
    expect(cardSlots(['a', 'b', 'c'], {})).toEqual({ title: 'a', badges: [], fields: ['b', 'c'] });
    expect(cardSlots(['a', 'b', 'c'], { cardBadges: ['c'] })).toEqual({
      title: 'a',
      badges: ['c'],
      fields: ['b'],
    });
    // Unknown or hidden columns silently drop out.
    expect(cardSlots(['a', 'b'], { cardTitle: 'x', cardFields: ['b', 'y'] })).toEqual({
      title: 'a',
      badges: [],
      fields: ['b'],
    });
  });

  it('sortiert Zahlen als Zahlen, Text nach Sprache, Leeres hinten', () => {
    const r = [{ v: 10 }, { v: 9 }, { v: null }, { v: 2 }];
    expect(sortRows(r, (x) => x.v, false, 'de').map((x) => x.v)).toEqual([2, 9, 10, null]);
    expect(sortRows(r, (x) => x.v, true, 'de').map((x) => x.v)).toEqual([10, 9, 2, null]);
    const t = [{ v: 'Ähre' }, { v: 'Zebra' }, { v: 'Apfel' }];
    expect(sortRows(t, (x) => x.v, false, 'de').map((x) => x.v)).toEqual([
      'Ähre',
      'Apfel',
      'Zebra',
    ]);
  });
});

describe('Knöpfe über der Tabelle mit options.touch', () => {
  // “Blick” in demo run 910: “+ Neue Zeile” (new row) measured 86 × 26 px although `touch` was set — the option
  // only enlarged the row buttons.
  const neueZeile = (touch: boolean) =>
    render({
      cards: false,
      touch,
      editing: { addRow: { mode: 'page', url: '/x/neu' } },
    }).querySelector('[data-testid="table-add-row"]') as HTMLButtonElement;

  it('„+ Neue Zeile“ wächst mit — und bleibt ohne touch klein', () => {
    expect(neueZeile(true).className).toContain('min-h-11');
    act(() => root!.unmount());
    container?.remove();
    expect(neueZeile(false).className).not.toContain('min-h-11');
  });

  it('die Pfeile zum Blättern wachsen mit — und tragen eine Beschriftung (EL11)', () => {
    // Acceptance check after care run 927: on the tablet 22 × 26 px although `touch` was set.
    const viele = Array.from({ length: 6 }, (_, i) => ({ record_key: `k${i}`, kunde: `K${i}` }));
    const pfeile = (touch: boolean) => {
      const el = render({ cards: false, touch, pagination: true, pageSize: 2 }, viele);
      return ['table-page-prev', 'table-page-next'].map(
        (id) => el.querySelector(`[data-testid="${id}"]`) as HTMLButtonElement
      );
    };
    for (const b of pfeile(true)) {
      expect(b.className).toContain('min-h-11');
      expect(b.className).toContain('min-w-11');
      expect(b.getAttribute('aria-label')).toBeTruthy();
    }
    act(() => root!.unmount());
    container?.remove();
    for (const b of pfeile(false)) expect(b.className).not.toContain('min-h-11');
  });

  it('„Spalten ▾“ und die Zeilen seines Menüs wachsen mit (Physio-Demo, Nachtrag ADR 0410)', () => {
    // Care run 956: on the tablet 26 px high although `touch` was set.
    const menue = (touch: boolean) => {
      const el = render({ cards: false, touch, layoutPersist: true });
      const knopf = el.querySelector('[data-testid="table-columns-menu"]') as HTMLButtonElement;
      act(() => knopf.click());
      return { knopf, zeilen: Array.from(el.querySelectorAll('label')) };
    };
    const gross = menue(true);
    expect(gross.knopf.className).toContain('min-h-11');
    expect(gross.zeilen.length).toBeGreaterThan(0);
    for (const z of gross.zeilen) expect(z.className).toContain('min-h-11');
    act(() => root!.unmount());
    container?.remove();
    const klein = menue(false);
    expect(klein.knopf.className).not.toContain('min-h-11');
    for (const z of klein.zeilen) expect(z.className).not.toContain('min-h-11');
  });
});
