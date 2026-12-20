import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * The promise of S6: A `select` filter takes its selection values from another element —
 * the same structure that an input field has long had for its selection values (`edit.optionsSource`).
 *
 * Before, there were only two ways: a list typed into the editor (outdated at the next new value)
 * or the derivation from the loaded rows — which in server-side operation only knows the values of the
 * current page and therefore offers exactly the selection one already sees.
 * What is checked is therefore that the list comes from the **source** and not from the rows.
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
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

/** The loaded rows only know “offen” (open) — the source knows all three states. */
const rows = [{ status: 'offen' }];

function tableElement(filter: Record<string, unknown>): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'liste',
    config: {
      columns: [{ field: 'status', title: 'Status', filter }],
      options: { pagination: false },
    },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
}

function contextWith(statusRows: unknown): ContextTree {
  return {
    params: {},
    page: {
      PAGE_ID: 1,
      PAGE_NAME: 'Test',
      PAGE_SLUG: 'test',
      elements: { stati: { value: statusRows, _type: 'table' } },
    },
    user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
    app: { APP_ID: 1, APP_NAME: 'Test' },
    sys: {},
    flow: {},
  } as unknown as ContextTree;
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(filter: Record<string, unknown>, context: ContextTree): HTMLDivElement {
  const tree: ReactElement = createElement(PageContextProvider, {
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
        element: tableElement(filter),
        initialData: rows,
        appId: 1,
        pageId: 1,
      }),
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(tree));
  return container;
}

/** Labels of the filter selection without the “alle” (all) entry. */
const filterOptionLabels = (el: HTMLElement) =>
  [...el.querySelectorAll('thead select option')]
    .map((o) => o.textContent ?? '')
    .filter((label) => label !== 'table.filterAll');

const filterOptionValues = (el: HTMLElement) =>
  [...el.querySelectorAll('thead select option')]
    .map((o) => (o as HTMLOptionElement).value)
    .filter(Boolean);

describe('Filter-Auswahlwerte aus einem anderen Element', () => {
  it('nimmt die Werte der Quelle statt der geladenen Zeilen', () => {
    const el = render(
      { type: 'select', optionsSource: { ref: 'stati', valueField: 'key' } },
      contextWith([{ key: 'offen' }, { key: 'geprüft' }, { key: 'erledigt' }])
    );
    expect(filterOptionValues(el)).toEqual(['offen', 'geprüft', 'erledigt']);
  });

  it('zeigt das Anzeige-Feld und filtert auf das Wert-Feld', () => {
    const el = render(
      { type: 'select', optionsSource: { ref: 'stati', valueField: 'key', labelField: 'name' } },
      contextWith([
        { key: 'offen', name: 'In Bearbeitung' },
        { key: 'erledigt', name: 'Abgeschlossen' },
      ])
    );
    expect(filterOptionLabels(el)).toEqual(['In Bearbeitung', 'Abgeschlossen']);
    expect(filterOptionValues(el)).toEqual(['offen', 'erledigt']);
  });

  it('bleibt ohne Quelle bei den Werten aus den Daten', () => {
    const el = render({ type: 'select' }, contextWith([{ key: 'ignoriert' }]));
    expect(filterOptionValues(el)).toEqual(['offen']);
  });
});
