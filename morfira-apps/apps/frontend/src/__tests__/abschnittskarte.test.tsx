import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import { ABSCHNITTSKARTE_TYPEN } from '@morfira/builder-shared';

/**
 * The section card (ADR 0479) — on the rendered element.
 *
 * The promise has three parts: **generation 1 and without a provider** everything stays as it was (no
 * `data-abschnitt`, the old surface classes); **from generation 2** every element on the list carries the
 * card; and there is **no card in the card** (tab, dialog, container with a surface) — but one
 * per child in a plain container. Plus spike G1: the card does not overwrite the table header.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => new Promise(() => {})), post: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { default: ChartElement } = await import('../features/elements/chart/ChartElement.js');
const { default: KpiElement } = await import('../features/elements/kpi/KpiElement.js');
const { default: MetricGroupElement } =
  await import('../features/elements/metric-group/MetricGroupElement.js');
const { default: TabsElement } = await import('../features/elements/tabs/TabsElement.js');
const { default: ContainerElement } =
  await import('../features/elements/container/ContainerElement.js');
const { FlaechenBereich, useEigeneKarte } = await import('../features/elements/abschnitt.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');
// The registrations — tabs and containers render their children through the registry.
await import('../features/elements/registry.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

function el(id: number, element_type: string, config: Record<string, unknown>): PageElement {
  return {
    id,
    app_id: 1,
    page_id: 1,
    element_type,
    ref_name: `e${id}`,
    config,
    data_source: null,
    sort_order: id,
    is_active: true,
  } as unknown as PageElement;
}

const SPALTEN = [{ field: 'name', title: 'Name' }];
const tabelle = (options: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  el(7, 'table', { title: 'Projekte', columns: SPALTEN, options, ...extra });
const kpi = (id = 3, extra: Record<string, unknown> = {}) =>
  el(id, 'kpi', { label: 'Offen', valueColumn: 'n', ...extra });

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (window as unknown as Record<string, unknown>)['__appHubPageElements'];
});

/** `generation: null` — without a provider, like Administration and every app before ADR 0474. */
async function render(generation: number | null, node: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const baum = createElement(PageContextProvider, {
    initialContext: context,
    children: createElement(ReloadContext.Provider, {
      value: {
        liveData: {},
        reloadingIds: new Set<number>(),
        elementErrors: {},
        triggerReload: vi.fn(),
        triggerReloadMany: vi.fn(),
        reloadAll: vi.fn(),
      },
      children: node,
    }),
  });
  await act(async () => {
    root.render(
      generation === null
        ? baum
        : createElement(OptikGenerationBereich, { generation, children: baum })
    );
  });
  // Lazily registered children (tabs, containers) load afterwards.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const props = (element: PageElement, initialData: unknown[] = []) => ({
  element,
  initialData,
  appId: 1,
  pageId: 1,
});
const karten = () => [...container.querySelectorAll('[data-abschnitt]')];

describe('Abschnittskarte: Generation 1 und ohne Anbieter bleiben, wie sie waren', () => {
  for (const generation of [null, 1]) {
    const name = generation === null ? 'ohne Generation' : 'Generation 1';
    it(`${name}: keine Karte an Tabelle, Diagramm, Reiter, Kachel, Kennzahlen-Gruppe`, async () => {
      await render(
        generation,
        createElement('div', null, [
          createElement(TableElement, { key: 't', ...props(tabelle(), [{ name: 'A' }]) }),
          createElement(ChartElement, {
            key: 'c',
            ...props(
              el(8, 'chart', {
                title: 'Umsatz',
                chartType: 'bar',
                labelColumn: 'm',
                datasetColumns: [{ field: 'v' }],
              }),
              [{ m: 'Jan', v: 1 }]
            ),
          }),
          createElement(KpiElement, { key: 'k', ...props(kpi(), [{ n: 4 }]) }),
          createElement(MetricGroupElement, {
            key: 'm',
            ...props(el(9, 'metric-group', { metrics: [{ label: 'A', column: 'a' }] }), [{ a: 1 }]),
          }),
        ])
      );
      expect(karten()).toEqual([]);
      // The tile literally carries its old surface, the title is not a heading.
      expect(container.querySelector('.shadow-sm.bg-white')).not.toBeNull();
      expect(container.querySelector('h2')).toBeNull();
    });
  }
});

describe('Abschnittskarte ab Generation 2', () => {
  it('Tabelle, Diagramm, Kachel und Kennzahlen-Gruppe tragen die Karte — mit Titel im Kopf', async () => {
    await render(
      2,
      createElement('div', null, [
        createElement(TableElement, { key: 't', ...props(tabelle(), [{ name: 'A' }]) }),
        createElement(ChartElement, {
          key: 'c',
          ...props(
            el(8, 'chart', {
              title: 'Umsatz',
              chartType: 'bar',
              labelColumn: 'm',
              datasetColumns: [{ field: 'v' }],
            }),
            [{ m: 'Jan', v: 1 }]
          ),
        }),
        createElement(KpiElement, { key: 'k', ...props(kpi(), [{ n: 4 }]) }),
        createElement(MetricGroupElement, {
          key: 'm',
          ...props(el(9, 'metric-group', { metrics: [{ label: 'A', column: 'a' }] }), [{ a: 1 }]),
        }),
      ])
    );
    expect(karten().map((k) => k.getAttribute('data-abschnitt'))).toEqual([
      'table',
      'chart',
      'kpi',
      'metric-group',
    ]);
    for (const k of karten()) {
      expect(k.className).toContain('bg-[var(--abschnitt-flaeche,var(--surface))]');
      // No old surface next to the card.
      expect(k.className).not.toMatch(/\bshadow-sm\b|\bbg-white\b|\brounded-lg\b/);
    }
    // Titles of the table and the chart appear as a heading in the header row.
    expect([...container.querySelectorAll('h2')].map((h) => h.textContent)).toEqual([
      'Projekte',
      'Umsatz',
    ]);
    // The table toolbar is the header row of the card (inner padding instead of margin below).
    const leiste = container.querySelector('[data-table-bar="top"]')!;
    expect(leiste.className).toContain('py-[calc(var(--abschnitt-innenabstand,16px)*0.75)]');
    expect(leiste.className).not.toContain('mb-1.5');
  });

  it('abgewählt (`sectionCard: false`) — keine Karte, keine Fläche', async () => {
    await render(
      2,
      createElement('div', null, [
        createElement(TableElement, {
          key: 't',
          ...props(tabelle({}, { sectionCard: false }), [{ name: 'A' }]),
        }),
        createElement(KpiElement, { key: 'k', ...props(kpi(3, { sectionCard: false }), []) }),
      ])
    );
    expect(karten()).toEqual([]);
    expect(container.querySelector('.shadow-sm')).toBeNull();
    expect(container.querySelector('h2')).toBeNull();
  });

  it('eine Tabelle als Karten-Liste trägt keine Karte', async () => {
    await render(2, createElement(TableElement, props(tabelle({ cards: true }), [{ name: 'A' }])));
    expect(karten()).toEqual([]);
  });

  it('auf einer Fläche (Dialog, Formular-Container) keine Karte in der Karte', async () => {
    await render(
      2,
      createElement(FlaechenBereich, {
        children: createElement(KpiElement, props(kpi(), [{ n: 1 }])),
      })
    );
    expect(karten()).toEqual([]);
  });

  it('Reiter: die Karte trägt der Reiter, sein Inhalt keine eigene — und dessen Titel ist kein Kopf', async () => {
    const kind = tabelle();
    (window as unknown as Record<string, unknown>)['__appHubPageElements'] = [kind];
    await render(
      2,
      createElement(
        TabsElement,
        props(el(5, 'tabs', { tabs: [{ label: 'Liste', children: [kind.id] }] }))
      )
    );
    expect(karten().map((k) => k.getAttribute('data-abschnitt'))).toEqual(['tabs']);
    // The table in the tab is there, its title is the plain row, not a card heading.
    expect(container.querySelector('[data-table-bar="top"]')).not.toBeNull();
    expect(container.querySelector('h2')).toBeNull();
  });

  it('schlichter Container ist durchsichtig: jedes Kind bekommt seine Karte; mit Fläche keines', async () => {
    (window as unknown as Record<string, unknown>)['__appHubPageElements'] = [kpi(3), kpi(4)];
    await render(
      2,
      createElement(
        ContainerElement,
        props(el(6, 'container', { layout: 'row', children: [3, 4] }))
      )
    );
    expect(karten().map((k) => k.getAttribute('data-abschnitt'))).toEqual(['kpi', 'kpi']);
    act(() => root.unmount());
    container.remove();

    (window as unknown as Record<string, unknown>)['__appHubPageElements'] = [kpi(3), kpi(4)];
    await render(
      2,
      createElement(
        ContainerElement,
        props(el(6, 'container', { layout: 'row', children: [3, 4], background: '#ffffff' }))
      )
    );
    expect(karten()).toEqual([]);
  });

  it('Export steht ab Generation 2 in der Kopfzeile, in Generation 1 im Fuß', async () => {
    await render(
      2,
      createElement(TableElement, props(tabelle({ exportCsv: true }), [{ name: 'A' }]))
    );
    const oben = container.querySelector('[data-table-bar="top"]')!;
    expect(oben.querySelector('[data-testid="table-export-oben"]')?.textContent).toContain(
      'table.csvExport'
    );
    expect(container.querySelector('[data-table-bar="bottom"]')?.textContent ?? '').not.toContain(
      'table.csvExport'
    );
    act(() => root.unmount());
    container.remove();

    await render(
      1,
      createElement(TableElement, props(tabelle({ exportCsv: true }), [{ name: 'A' }]))
    );
    expect(container.querySelector('[data-testid="table-export-oben"]')).toBeNull();
    expect(container.querySelector('[data-table-bar="bottom"]')?.textContent).toContain(
      'table.csvExport'
    );
  });
});

describe('Spike G1: die Karte überschreibt den Tabellenkopf nicht', () => {
  /** The root of `DataTable` — it carries look classes and element variables. */
  const tabellenWurzel = () => container.querySelector('[data-table-bar="top"]')!.parentElement!;

  it('in der Karte setzt niemand `--table-header-bg` — der Tabellen-Stil der App wirkt', async () => {
    for (const look of [undefined, 'standard', 'card', 'grid', 'zebra', 'airy']) {
      await render(
        2,
        createElement(TableElement, props(tabelle(look ? { look } : {}), [{ name: 'A' }]))
      );
      const w = tabellenWurzel() as HTMLElement;
      expect(w.style.getPropertyValue('--table-header-bg'), String(look)).toBe('');
      // The `card` look is fulfilled by the card: none of its classes, so no white header either.
      // (`airy` and `minimal` explicitly choose “header without a surface” — that stays their business.)
      if (look === 'card') {
        expect(w.className).not.toContain('[--table-header-bg:var(--surface)]');
        expect(w.className).not.toContain('[--table-radius:0.75rem]');
      }
      // Border, rounding and shadow of a look are dropped — the card is the border.
      expect(w.style.getPropertyValue('--table-frame')).toBe('none');
      expect(w.style.getPropertyValue('--table-shadow')).toBe('none');
      act(() => root.unmount());
      container.remove();
    }
    container = document.createElement('div');
    root = createRoot(container);
  });

  it('Gegenstück Generation 1: die Optik `card` wirkt wie bisher', async () => {
    await render(1, createElement(TableElement, props(tabelle({ look: 'card' }), [{ name: 'A' }])));
    const w = tabellenWurzel() as HTMLElement;
    expect(w.className).toContain('[--table-header-bg:var(--surface)]');
    expect(w.style.getPropertyValue('--table-frame')).toBe('');
  });
});

describe('useEigeneKarte — Elemente mit eigener Karte (Formular, Kalender, Aufgabenliste …)', () => {
  function Sonde({ element }: { element: PageElement }) {
    const k = useEigeneKarte(
      element,
      element.element_type === 'record-form' ? 'formular' : 'karte'
    );
    return createElement(
      'div',
      { 'data-sonde': '', className: k.flaeche, ...k.attribut },
      createElement('h3', { className: k.titel('alt-titel') }, 'T')
    );
  }
  const eigene = Object.entries(ABSCHNITTSKARTE_TYPEN)
    .filter(([, b]) => b === 'eigen')
    .map(([t]) => t);

  it('Generation 1: wörtlich die alte Fläche, alter Titel, keine Markierung', async () => {
    await render(
      1,
      createElement(
        'div',
        null,
        eigene.map((t, i) => createElement(Sonde, { key: t, element: el(i + 1, t, {}) }))
      )
    );
    const sonden = [...container.querySelectorAll('[data-sonde]')];
    expect(sonden).toHaveLength(eigene.length);
    for (const s of sonden) {
      expect(s.hasAttribute('data-abschnitt')).toBe(false);
      expect(s.className).toMatch(/bg-white dark:bg-gray-800/);
      expect(s.querySelector('h3')!.className).toBe('alt-titel');
    }
  });

  it('Generation 2: Tokens, Titel der Karte, Markierung — abgewählt gar keine Fläche', async () => {
    await render(
      2,
      createElement('div', null, [
        ...eigene.map((t, i) => createElement(Sonde, { key: t, element: el(i + 1, t, {}) })),
        createElement(Sonde, {
          key: 'aus',
          element: el(99, 'calendar', { sectionCard: false }),
        }),
      ])
    );
    const sonden = [...container.querySelectorAll('[data-sonde]')];
    expect(sonden.slice(0, -1).map((s) => s.getAttribute('data-abschnitt'))).toEqual(eigene);
    for (const s of sonden.slice(0, -1)) {
      expect(s.className).toContain('rounded-[var(--abschnitt-rundung,6px)]');
      expect(s.querySelector('h3')!.className).toContain('--abschnitt-titel-groesse');
    }
    const aus = sonden.at(-1)!;
    expect(aus.hasAttribute('data-abschnitt')).toBe(false);
    expect(aus.className).toBe('');
    expect(aus.querySelector('h3')!.className).toBe('alt-titel');
  });
});
