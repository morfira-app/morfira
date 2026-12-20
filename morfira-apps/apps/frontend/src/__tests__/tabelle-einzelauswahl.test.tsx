import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * **Single selection switches the row** (ADR 0502, I2 — care of the GaLaBau app 557).
 *
 * On `/gruenwerk/rechnungen` (table with `selectable: "single"`, whose selection the line items and
 * a button read), a click on a **different** row did not select it: Both rows carried the
 * highlight, the value stayed with the first — only deselecting helped. Cause: `DataTable` called
 * `row.toggleSelected()` in single mode, but TanStack Table allows several selected rows without `enableMultiRowSelection:
 * false`; `value` is the first. That has been so since the building block's first version
 * (`bc99680e`) — A8 (ADR 0494) did not introduce the bug, only carried it to more tables (every one
 * without `selectable` whose selection is read).
 *
 * In addition: A selected row at an odd position carried the zebra class next to the accent surface, which comes later in the
 * stylesheet and won (with `zebra: off` as `transparent`) — every second selected row
 * was unmarked. Measured on the disposable copy of 557: `rgba(0, 0, 0, 0)` instead of the accent surface.
 *
 * Checked for each way in which the table selects singly: `single`, `true`, `highlight`, without a setting with a
 * reader (A8), with its own row click — and that `multi` keeps collecting (via the checkboxes).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => Promise.resolve() }));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

type Ctx = ReturnType<typeof usePageContext>;

const rows = [
  { record_key: 'r1', nummer: 'R-1', status: 'Gestellt' },
  { record_key: 'r2', nummer: 'R-2', status: 'Entwurf' },
  { record_key: 'r3', nummer: 'R-3', status: 'Entwurf' },
];

function tableElement(options: Record<string, unknown>): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'rechnungen',
    config: {
      columns: [
        { field: 'nummer', title: 'Nummer' },
        { field: 'status', title: 'Status' },
      ],
      options: { pagination: false, ...options },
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
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

let container: HTMLDivElement;
let root: Root;
let ctx: Ctx | null = null;

function Sonde(): null {
  ctx = usePageContext();
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  ctx = null;
});

function render(options: Record<string, unknown>, gelesen = false): HTMLDivElement {
  const reloadValue = {
    liveData: {},
    reloadingIds: new Set<number>(),
    elementErrors: {},
    triggerReload: vi.fn(),
    triggerReloadMany: vi.fn(),
    reloadAll: vi.fn(),
    // Liest ein anderes Element `${page.elements.rechnungen.value…}` (A8, ADR 0494)?
    ...(gelesen ? { auswahlGelesen: new Set(['rechnungen']) } : {}),
  };
  const tree: ReactElement = createElement(PageContextProvider, {
    initialContext: emptyContext,
    children: createElement(ReloadContext.Provider, {
      value: reloadValue,
      children: [
        createElement(Sonde, { key: 's' }),
        createElement(TableElement, {
          key: 't',
          element: tableElement(options),
          initialData: rows,
          appId: 1,
          pageId: 1,
        }),
      ],
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

const zeilen = (el: HTMLElement) => [...el.querySelectorAll<HTMLTableRowElement>('tbody tr')];

function klick(el: HTMLElement, index: number): void {
  act(() => {
    zeilen(el)[index]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** A row is marked if it carries the class of the selected row (accent, ADR 0475). */
const markiert = (el: HTMLElement) =>
  zeilen(el)
    .map((tr, i) => (/(^|\s)bg-blue-50(\s|$)/.test(tr.className) ? i : -1))
    .filter((i) => i >= 0);

const gewaehlt = () => {
  const wert = ctx!.getTree().page.elements['rechnungen'] as
    | { value?: { record_key?: string } | null; selectedRows?: Array<{ record_key: string }> }
    | undefined;
  return {
    value: wert?.value?.record_key ?? null,
    keys: (wert?.selectedRows ?? []).map((r) => r.record_key),
  };
};

describe('Einzelauswahl: ein Klick auf eine andere Zeile wechselt die Auswahl', () => {
  const faelle: Array<[string, Record<string, unknown>, boolean]> = [
    ['selectable: "single"', { selectable: 'single' }, false],
    ['selectable: true', { selectable: true }, false],
    ['selectable: "highlight"', { selectable: 'highlight' }, false],
    ['ohne selectable, Auswahl gelesen (A8)', {}, true],
  ];

  for (const [name, options, gelesen] of faelle) {
    it(name, () => {
      const el = render(options, gelesen);
      klick(el, 0);
      expect(gewaehlt()).toEqual({ value: 'r1', keys: ['r1'] });
      expect(markiert(el)).toEqual([0]);

      klick(el, 1);
      expect(gewaehlt()).toEqual({ value: 'r2', keys: ['r2'] });
      expect(markiert(el)).toEqual([1]);
      // The second row carries the zebra — when selected it yields, otherwise it would cover the highlight.
      expect(zeilen(el)[1]!.className).not.toContain('table-zebra');

      klick(el, 2);
      expect(gewaehlt()).toEqual({ value: 'r3', keys: ['r3'] });
      expect(markiert(el)).toEqual([2]);

      // The same click once more deselects — as before.
      klick(el, 2);
      expect(gewaehlt()).toEqual({ value: null, keys: [] });
      expect(markiert(el)).toEqual([]);
    });
  }

  it('mit eigenem Zeilen-Klick: Auswahl wechselt, und der Klick läuft je Zeile', () => {
    const el = render({
      selectable: 'single',
      onRowClick: { type: 'emit_event', eventName: 'rechnung_gewaehlt' },
    });
    const bus: string[] = [];
    ctx!.bus.on('custom', (e) => bus.push(e.name));
    klick(el, 0);
    klick(el, 1);
    expect(gewaehlt()).toEqual({ value: 'r2', keys: ['r2'] });
    expect(markiert(el)).toEqual([1]);
    expect(bus).toEqual(['rechnung_gewaehlt', 'rechnung_gewaehlt']);
  });

  it('ohne selectable und ohne Leser wählt ein Klick nichts', () => {
    const el = render({});
    klick(el, 0);
    expect(markiert(el)).toEqual([]);
  });

  it('multi sammelt weiter — über die Kästchen, nicht über den Zeilen-Klick', () => {
    const el = render({ selectable: 'multi' });
    const kaestchen = () => [
      ...el.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]'),
    ];
    act(() => kaestchen()[0]!.click());
    act(() => kaestchen()[1]!.click());
    expect(gewaehlt().keys.sort()).toEqual(['r1', 'r2']);
    // The row click itself does not change the multi-selection.
    klick(el, 2);
    expect(gewaehlt().keys.sort()).toEqual(['r1', 'r2']);
  });
});
