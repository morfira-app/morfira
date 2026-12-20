import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import type { DataTableProps } from '../features/elements/table/DataTable.js';

/**
 * Table defaults from appearance generation 2 (ADR 0476).
 *
 * The promise has two halves: **Without a generation and with generation 1 every default takes the old
 * path** (E2 — without a choice not a pixel changes), with generation 2 the new one, and every new default
 * yields to an explicit setting on the element. Checked on the rendered `TableElement`: what it passes
 * on to `DataTable`, and what of it arrives in the DOM (filter button, paging bar).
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
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const SPALTEN = [
  { field: 'name', title: 'Name', filter: { type: 'text' } },
  { field: 'betrag', title: 'Betrag', align: 'right', formatter: { type: 'money' } },
  { field: 'datum', title: 'Datum', formatter: { type: 'datetime' } },
];
/** A delete action as a pure icon button — the actions column from spike V1, G6. */
const ICON_AKTION = {
  type: 'navigate',
  label: 'Löschen',
  icon: 'boxicons:bx-trash',
  iconOnly: true,
  url: '/x',
};

function table(options: Record<string, unknown>): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'liste',
    config: { columns: SPALTEN, options },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  zuletzt = null;
});

/** `generation: null` — without a provider, like administration and every app before ADR 0474. */
function render(generation: number | null, options: Record<string, unknown> = {}) {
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
      },
      children: createElement(TableElement, {
        element: table({ pageSize: 25, rowActions: [ICON_AKTION], ...options }),
        initialData: [{ name: 'Anna', betrag: 12, datum: '2026-11-19' }],
        appId: 1,
        pageId: 1,
      }),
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

const spalte = (props: DataTableProps<Record<string, unknown>>, id: string) =>
  props.columns.find((c) => c.id === id);

describe('Tabellen-Vorgaben: alter Pfad ohne Generation und mit Generation 1', () => {
  for (const generation of [null, 1]) {
    const name = generation === null ? 'ohne Generation' : 'Generation 1';
    it(`${name}: kein Modus, keine Leer-Regel, Blätterleiste und Filterzeile wie bisher`, () => {
      const props = render(generation);
      expect(props.layoutMode).toBeUndefined();
      expect(props.emptyFillsWidth).toBeUndefined();
      expect(props.pagerOnlyWhenNeeded).toBeUndefined();
      expect(props.filterRow).toBeUndefined();
      // No column hint, actions column computed from the buttons as before (68 px).
      expect(props.columns.some((c) => 'grow' in c)).toBe(false);
      expect(spalte(props, '__actions')?.width).toBe(68);
      // In the DOM: filter row open, no button, paging bar even with one page.
      expect(container.querySelector('tr[data-header-filters]')).not.toBeNull();
      expect(container.querySelector('[data-testid="table-filter-toggle"]')).toBeNull();
      expect(container.querySelector('[data-testid="table-page-next"]')).not.toBeNull();
    });
  }

  it('Generation 1 lässt ausdrückliche Angaben wirken wie bisher', () => {
    const props = render(1, { layoutMode: 'fill' });
    expect(props.layoutMode).toBe('fill');
    expect(props.emptyFillsWidth).toBeUndefined();
  });
});

describe('Tabellen-Vorgaben ab Generation 2', () => {
  it('füllt die Breite, hält leere Tabellen im Element, blättert nur bei Bedarf, klappt Filter weg', () => {
    const props = render(2);
    expect(props.layoutMode).toBe('fill');
    expect(props.emptyFillsWidth).toBe(true);
    expect(props.pagerOnlyWhenNeeded).toBe(true);
    expect(props.filterRow).toBe('collapsed');
    expect(container.querySelector('[data-testid="table-page-next"]')).toBeNull();
    expect(container.querySelector('tr[data-header-filters]')).toBeNull();
  });

  it('gibt die Zusatzbreite an Textspalten, nicht an Geld und Datum', () => {
    const props = render(2);
    expect(spalte(props, 'name')?.grow).toBeUndefined();
    expect(spalte(props, 'betrag')?.grow).toBe(false);
    expect(spalte(props, 'datum')?.grow).toBe(false);
  });

  it('macht die Aktionsspalte mindestens so breit wie ihre Überschrift (G6)', () => {
    const props = render(2);
    // “table.actions” (i18n key in the test, 13 characters) → estimate like any heading.
    expect(spalte(props, '__actions')?.width).toBeGreaterThan(68);
  });

  it('öffnet die Filterzeile über den Knopf und zählt gesetzte Filter', () => {
    render(2);
    const knopf = container.querySelector(
      '[data-testid="table-filter-toggle"]'
    ) as HTMLButtonElement;
    expect(knopf).not.toBeNull();
    expect(knopf.getAttribute('aria-expanded')).toBe('false');
    act(() => knopf.click());
    expect(container.querySelector('tr[data-header-filters]')).not.toBeNull();
    expect(knopf.getAttribute('aria-expanded')).toBe('true');
    const feld = container.querySelector('tr[data-header-filters] input') as HTMLInputElement;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(feld, 'An');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => knopf.click());
    // When collapsed the filter keeps working — the button shows that one is set.
    expect(container.querySelector('tr[data-header-filters]')).toBeNull();
    expect(container.querySelector('[data-testid="table-filter-count"]')?.textContent).toBe('1');
    expect(knopf.getAttribute('aria-label')).toBe('table.filterToggleActive');
  });

  it('weicht jeder ausdrücklichen Angabe am Element', () => {
    const props = render(2, { layoutMode: 'fitData', filterRow: 'open', pagerAlways: true });
    expect(props.layoutMode).toBe('fitData');
    expect(props.filterRow).toBe('open');
    expect(props.pagerOnlyWhenNeeded).toBe(false);
    expect(container.querySelector('tr[data-header-filters]')).not.toBeNull();
    expect(container.querySelector('[data-testid="table-filter-toggle"]')).toBeNull();
    expect(container.querySelector('[data-testid="table-page-next"]')).not.toBeNull();
  });
});
