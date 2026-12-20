import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import type { DataTableProps } from '../features/elements/table/DataTable.js';
import type { PageContextState } from '../features/page-context/page-context-state.js';

/**
 * Table and runtime follow-up (ADR 0494).
 *
 * One promise per item on the rendered `TableElement` or `DataTable`; the presentation changes
 * (A1, A9) only from appearance generation 2, the bug fixes (A2, A3, A6, A7, A8) in every generation.
 * A4/A5 are grid computation and live in `builder-shared/…/layout-fill.test.ts`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

/** Was `TableElement` zuletzt an `DataTable` gab — der Baustein selbst rendert unverändert. */
let zuletzt: DataTableProps<Record<string, unknown>> | null = null;
vi.mock('../features/elements/table/DataTable.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../features/elements/table/DataTable.js')>();
  const { createElement: ce } = await import('react');
  return {
    ...original,
    default: (props: DataTableProps<Record<string, unknown>>) => {
      zuletzt = props;
      return ce(original.default<Record<string, unknown>>, props);
    },
  };
});

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { default: DataTable } = await import('../features/elements/table/DataTable.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');
const { collectSelectionReaders } = await import('../features/page-viewer/collect-token-refs.js');
const { vorgabeRangfolge } = await import('../features/elements/table/responsive-columns.js');
const { ereignisVorbelegung } = await import('../features/elements/table/table-edit.js');

const context = {
  params: { status: 'offen' },
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const SPALTEN = [
  { field: 'name', title: 'Name' },
  { field: 'betrag', title: 'Betrag', align: 'right', formatter: { type: 'money' } },
  { field: 'status', title: 'Status', formatter: { type: 'badge' } },
  { field: 'datum', title: 'Datum', formatter: { type: 'datetime' } },
];
const ZEILEN = [
  { name: 'Anna', betrag: 12, status: 'offen', datum: '2026-11-19', gruppe: 'Nord' },
  { name: 'Bert', betrag: 7, status: 'fertig', datum: '2026-11-18', gruppe: 'Süd' },
  { name: 'Cleo', betrag: 3, status: 'offen', datum: '2026-11-17', gruppe: 'Nord' },
];

function table(config: Record<string, unknown>): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'liste',
    config: { columns: SPALTEN, ...config },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
}

let container: HTMLDivElement;
let root: Root;
let seite: PageContextState | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  zuletzt = null;
  seite = null;
});

/** Holds on to the page context so that a test can put events on the bus. */
function Abgreifer() {
  seite = usePageContext();
  return null;
}

function render(
  generation: number | null,
  config: Record<string, unknown> = {},
  {
    auswahlGelesen,
    zeilen = ZEILEN,
  }: { auswahlGelesen?: ReadonlySet<string>; zeilen?: Record<string, unknown>[] } = {}
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const tabelle = createElement(PageContextProvider, {
    initialContext: context,
    children: createElement(ReloadContext.Provider, {
      value: {
        liveData: {},
        reloadingIds: new Set<number>(),
        elementErrors: {},
        triggerReload: vi.fn(),
        triggerReloadMany: vi.fn(),
        reloadAll: vi.fn(),
        ...(auswahlGelesen ? { auswahlGelesen } : {}),
      },
      children: [
        createElement(Abgreifer, { key: 'a' }),
        createElement(TableElement, {
          key: 't',
          element: table(config),
          initialData: zeilen,
          appId: 1,
          pageId: 1,
        }),
      ],
    }),
  });
  act(() =>
    root.render(
      generation === null
        ? tabelle
        : createElement(OptikGenerationBereich, { generation, children: tabelle })
    )
  );
  return zuletzt!;
}

/** A column's header box (the `div` in the header cell). */
function kopfKasten(titel: string): HTMLElement {
  const th = [...container.querySelectorAll('thead th')].find(
    (x) => x.textContent?.startsWith(titel) ?? false
  );
  return th!.querySelector('div')!;
}

describe('A1 — Kopf einer rechtsbündigen, sortierbaren Spalte', () => {
  it('Generation 2: der Kopf-Kasten folgt der Ausrichtung (justify-end)', () => {
    const props = render(2);
    expect(props.alignSortableHeaders).toBe(true);
    expect(kopfKasten('Betrag').className).toContain('justify-end');
    expect(kopfKasten('Name').className).not.toContain('justify-end');
  });

  for (const generation of [null, 1]) {
    it(`${generation === null ? 'ohne Generation' : 'Generation 1'}: wie bisher (E2)`, () => {
      const props = render(generation);
      expect(props.alignSortableHeaders).toBeUndefined();
      expect(kopfKasten('Betrag').className).not.toContain('justify-');
    });
  }
});

describe('A2 — groupBy auf eine ausgeblendete Spalte', () => {
  const ohneGruppenspalte = {
    columns: [...SPALTEN, { field: 'gruppe', title: 'Gruppe', visible: false }],
    options: { groupBy: 'gruppe' },
  };

  for (const generation of [null, 2]) {
    it(`gruppiert trotzdem — Beschriftung in der ersten Spalte (Generation ${generation ?? '–'})`, () => {
      const props = render(generation, ohneGruppenspalte);
      expect(props.groupAccessor).toBeTypeOf('function');
      const text = container.querySelector('tbody')!.textContent ?? '';
      expect(text).toContain('Nord(2)');
      expect(text).toContain('Süd(1)');
      // The label sits in the first visible column, not in an invisible one.
      const gruppenzeile = [...container.querySelectorAll('tbody tr')].find((tr) =>
        tr.textContent?.includes('Nord')
      )!;
      expect(gruppenzeile.querySelector('td')!.textContent).toContain('Nord');
    });
  }

  it('eine gezeigte Gruppenspalte nimmt ihren eigenen Wert (kein Zusatz-Weg)', () => {
    const props = render(null, {
      columns: [...SPALTEN, { field: 'gruppe', title: 'Gruppe' }],
      options: { groupBy: 'gruppe' },
    });
    expect(props.groupAccessor).toBeUndefined();
    expect(container.querySelector('tbody')!.textContent).toContain('Nord(2)');
  });
});

describe('A3 — Platzhalter in der Überschrift der Tabelle', () => {
  for (const generation of [null, 2]) {
    it(`setzt \${params.status} ein (Generation ${generation ?? '–'})`, () => {
      render(generation, { title: 'Aufträge: ${params.status}' });
      expect(container.textContent).toContain('Aufträge: offen');
      expect(container.textContent).not.toContain('${params.status}');
    });
  }

  it('ein unbekannter Platzhalter bleibt stehen, der Rückfallwert greift', () => {
    render(null, { title: '${params.fehlt|Alle} Aufträge' });
    expect(container.textContent).toContain('Alle Aufträge');
  });
});

describe('A6 — Leertext einer leeren, überbreiten Tabelle', () => {
  function mitBreiten(scroll: number, client: number, fn: () => void) {
    const sw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains('overflow-auto') ? scroll : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains('overflow-auto') ? client : 0;
      },
    });
    try {
      fn();
    } finally {
      if (sw) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', sw);
      if (cw) Object.defineProperty(HTMLElement.prototype, 'clientWidth', cw);
    }
  }

  function leer() {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(DataTable<Record<string, unknown>>, {
          data: [],
          columns: [{ id: 'a', header: 'A', accessor: (r) => r['a'], cell: (r) => String(r['a']) }],
          emptyText: 'Nichts gefunden',
        })
      )
    );
  }

  it('überbreit: der Text hält sich an die Breite des Ausschnitts und klebt links', () => {
    mitBreiten(1536, 548, leer);
    const huelle = container.querySelector<HTMLElement>('[data-leer-sicht]');
    expect(huelle).not.toBeNull();
    expect(huelle!.style.width).toBe('548px');
    expect(huelle!.className).toContain('sticky');
    expect(huelle!.textContent).toBe('Nichts gefunden');
  });

  it('passt die Tabelle, bleibt der DOM wie bisher (keine Hülle)', () => {
    mitBreiten(548, 548, leer);
    expect(container.querySelector('[data-leer-sicht]')).toBeNull();
    expect(container.querySelector('tbody td')!.textContent).toBe('Nichts gefunden');
  });
});

describe('A7 — Fernbedienung der Erfassung über den Bus', () => {
  const ANLEGEN = {
    columns: [
      { field: 'name', title: 'Name', edit: { editable: true } },
      { field: 'betrag', title: 'Betrag', edit: { editable: true, inputType: 'number' } },
    ],
  };
  const mitAnlage = (addRow: Record<string, unknown>) => ({
    ...ANLEGEN,
    options: { editing: { addRow: { mode: 'dialog', actionId: 5, ...addRow } } },
  });

  it('openEvent öffnet die Erfassung wie der eigene Knopf, die Nutzlast belegt vor', () => {
    render(null, mitAnlage({ openEvent: 'neuer-eintrag', title: 'Neuer Eintrag' }));
    expect(container.textContent).not.toContain('Neuer Eintrag');
    act(() => seite!.bus.emit('custom', { name: 'neuer-eintrag', payload: { name: 'Dora' } }));
    expect(container.textContent).toContain('Neuer Eintrag');
    const eingaben = [...container.querySelectorAll('input')] as HTMLInputElement[];
    expect(eingaben.some((i) => i.value === 'Dora')).toBe(true);
  });

  it('ein fremdes Ereignis öffnet nichts', () => {
    render(null, mitAnlage({ openEvent: 'neuer-eintrag', title: 'Neuer Eintrag' }));
    act(() => seite!.bus.emit('custom', { name: 'anderes' }));
    expect(container.textContent).not.toContain('Neuer Eintrag');
  });

  it('showButton: false nimmt den Knopf aus der Leiste — die Fernbedienung bleibt', () => {
    render(2, mitAnlage({ openEvent: 'neu', showButton: false, title: 'Neuer Eintrag' }));
    expect(container.querySelector('[data-testid="table-add-row"]')).toBeNull();
    act(() => seite!.bus.emit('custom', { name: 'neu' }));
    expect(container.textContent).toContain('Neuer Eintrag');
  });

  it('ohne Angabe steht der Knopf wie bisher', () => {
    render(null, mitAnlage({}));
    expect(container.querySelector('[data-testid="table-add-row"]')).not.toBeNull();
  });

  it('Vorbelegung: nur bekannte Felder, leere Werte nicht, kein Objekt kein Ergebnis', () => {
    const felder = [{ field: 'name' }, { field: 'betrag' }];
    expect(ereignisVorbelegung({ name: 'Dora', betrag: 3, fremd: 'x' }, felder)).toEqual({
      name: 'Dora',
      betrag: '3',
    });
    expect(ereignisVorbelegung({ name: '', betrag: null }, felder)).toEqual({});
    expect(ereignisVorbelegung('text', felder)).toEqual({});
    expect(ereignisVorbelegung(undefined, felder)).toEqual({});
  });
});

describe('A8 — Zeilenklick, wenn ein anderes Element die Auswahl liest', () => {
  const gelesen = new Set(['liste']);

  for (const generation of [null, 2]) {
    it(`wählt eine Zeile, ohne dass selectable gesetzt ist (Generation ${generation ?? '–'})`, () => {
      const props = render(generation, {}, { auswahlGelesen: gelesen });
      expect(props.selectable).toBe(true);
      const zeile = container.querySelector('tbody tr') as HTMLElement;
      act(() => zeile.click());
      expect(seite!.getTree().page.elements['liste']).toMatchObject({
        value: { name: 'Anna' },
      });
    });
  }

  it('liest niemand die Auswahl, bleibt es beim Bisherigen (nicht auswählbar)', () => {
    expect(render(null).selectable).toBe(false);
  });

  it('eine ausdrückliche Angabe und ein eigener Zeilenklick gewinnen', () => {
    expect(
      render(null, { options: { selectable: false } }, { auswahlGelesen: gelesen }).selectable
    ).toBe(false);
    act(() => root.unmount());
    container.remove();
    expect(
      render(
        null,
        { options: { onRowClick: { type: 'navigate', url: '/x' } } },
        { auswahlGelesen: gelesen }
      ).selectable
    ).toBe(false);
  });

  it('collectSelectionReaders: Platzhalter, Regeln, nicht die eigene Konfiguration, nicht row_count', () => {
    const lesen = collectSelectionReaders(
      [
        { ref_name: 'liste', config: { title: '${page.elements.liste.value.name}' } },
        { ref_name: 'form', config: { recordKey: '${page.elements.liste.value.record_key}' } },
        {
          ref_name: 'zweite',
          config: {},
          data_source: { query: '${page.elements.wahl.selectedRows}' },
        },
        { ref_name: 'dritte', config: { text: '${page.elements.zaehler.rows}' } },
      ],
      [
        { trigger: { type: 'value_change', sourceRef: 'regelquelle' }, conditions: [] },
        {
          trigger: { type: 'page_load' },
          conditions: [{ sourceRef: 'zeilen', operator: 'row_count' }],
        },
        { trigger: { type: 'page_load' }, conditions: [{ sourceRef: 'bedingt', operator: '==' }] },
      ]
    );
    expect([...lesen].sort()).toEqual(['bedingt', 'liste', 'regelquelle', 'wahl']);
  });
});

describe('A9 — Spalten weichen am schmalen Bildschirm (Vorgabe aus dem Spaltentyp)', () => {
  it('Generation 2: responsiv, Rang aus dem Format, die erste Spalte bleibt', () => {
    const props = render(2);
    expect(props.responsive).toBe(true);
    const rang = Object.fromEntries(props.columns.map((c) => [c.id, c.responsivePriority]));
    expect(rang['name']).toBeUndefined();
    // Status (badge) stays longest, then the amount, the date yields first.
    expect(rang['status']! < rang['betrag']!).toBe(true);
    expect(rang['betrag']! < rang['datum']!).toBe(true);
  });

  for (const generation of [null, 1]) {
    it(`${generation === null ? 'ohne Generation' : 'Generation 1'}: nichts davon (E2)`, () => {
      const props = render(generation);
      expect(props.responsive).toBeUndefined();
      expect(props.columns.every((c) => c.responsivePriority === undefined)).toBe(true);
    });
  }

  it('eigene Ränge und `responsive: false` gewinnen', () => {
    const eigene = render(2, {
      columns: [SPALTEN[0], { ...SPALTEN[1], responsivePriority: 1 }, SPALTEN[2], SPALTEN[3]],
    });
    expect(eigene.responsive).toBe(true);
    // The own rank stays; since GL11 (ADR 0501) the others yield only after it — never before.
    const raenge = eigene.columns.map((c) => c.responsivePriority);
    expect(raenge[0]).toBeUndefined();
    expect(raenge[1]).toBe(1);
    expect(raenge.slice(2).every((r) => typeof r === 'number' && r < 1)).toBe(true);
    act(() => root.unmount());
    container.remove();
    const aus = render(2, { options: { responsive: false } });
    expect(aus.responsive).toBeUndefined();
    expect(aus.columns.every((c) => c.responsivePriority === undefined)).toBe(true);
  });

  it('vorgabeRangfolge: bei gleichem Rang weicht die rechte zuerst; feste Spalten bleiben', () => {
    const rang = vorgabeRangfolge([
      { field: 'a' },
      { field: 'b' },
      { field: 'c' },
      { field: 'd', frozen: 'left' },
      { field: 'e', formatter: { type: 'badge' } },
    ]);
    // `b` is the naming column (first text column after the first) and, since GL8 (ADR 0501), stays
    // as long as the status.
    expect(rang).toEqual({ b: 101, c: 302, e: 104 });
    expect(vorgabeRangfolge([{ field: 'nur' }])).toEqual({});
  });
});
