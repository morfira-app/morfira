import { describe, it, expect, vi, beforeAll, afterEach, type Mock } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';
import type { ReloadContextValue } from '../features/page-viewer/reload-context.js';

/**
 * The promise of S4: The row selection is a **data source like an input field**.
 *
 * Before, the table registered its selection in the page context, but nobody listened — the
 * dependency graph of the page renderer was triggered only by input elements. Master-detail
 * therefore only worked via a UI rule or via `reload_data`, which reloads the whole page.
 *
 * What is checked is therefore exactly the wiring: selection ⇒ `triggerReload` with its own ref name
 * (the rest — which elements this affects — is done by the already tested graph), debounced, and
 * not at all without a ref name (a nameless element cannot have dependents).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => Promise.resolve() }));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
// Server mode is off here; `useServerRows` calls `useQuery` unconditionally anyway (hook rule),
// so the test needs a stand-in instead of a QueryClient provider.
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const rows = [
  { id: 1, kunde: 'Meier' },
  { id: 2, kunde: 'Schulz' },
];

function tableElement(refName: string | null): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: refName,
    config: {
      columns: [{ field: 'kunde', title: 'Kunde' }],
      options: { selectable: 'single', pagination: false },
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

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function render(
  refName: string | null,
  triggerReload: Mock<ReloadContextValue['triggerReload']>
): HTMLDivElement {
  const reloadValue = {
    liveData: {},
    reloadingIds: new Set<number>(),
    elementErrors: {},
    triggerReload,
    triggerReloadMany: vi.fn(),
    reloadAll: vi.fn(),
  };
  // `children` is in the props object instead of as the third argument: The provider declares it as a
  // required prop, and via the child position TypeScript does not see it.
  const tree: ReactElement = createElement(PageContextProvider, {
    initialContext: emptyContext,
    children: createElement(ReloadContext.Provider, {
      value: reloadValue,
      children: createElement(TableElement, {
        element: tableElement(refName),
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

/** Clicks the first data row — with `selectable: 'single'` the row click selects. */
function clickFirstRow(el: HTMLElement): void {
  const row = el.querySelector('tbody tr');
  act(() => {
    row?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('Zeilen-Auswahl löst das Nachladen abhängiger Elemente aus', () => {
  it('meldet den eigenen Ref-Namen an den Abhängigkeitsgraphen', () => {
    vi.useFakeTimers();
    const triggerReload = vi.fn<ReloadContextValue['triggerReload']>();
    const el = render('liste', triggerReload);

    clickFirstRow(el);
    // Debounced: immediately after the click nothing may have been loaded yet.
    expect(triggerReload).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(300));
    expect(triggerReload).toHaveBeenCalledTimes(1);
    expect(triggerReload.mock.calls[0]?.[0]).toBe('liste');
  });

  it('fasst schnell aufeinanderfolgende Klicks zu einem Ladevorgang zusammen', () => {
    vi.useFakeTimers();
    const triggerReload = vi.fn<ReloadContextValue['triggerReload']>();
    const el = render('liste', triggerReload);

    clickFirstRow(el);
    act(() => vi.advanceTimersByTime(100));
    clickFirstRow(el);
    act(() => vi.advanceTimersByTime(100));
    clickFirstRow(el);
    act(() => vi.advanceTimersByTime(300));

    expect(triggerReload).toHaveBeenCalledTimes(1);
  });

  it('lädt ohne Ref-Namen gar nichts nach', () => {
    vi.useFakeTimers();
    const triggerReload = vi.fn<ReloadContextValue['triggerReload']>();
    const el = render(null, triggerReload);

    clickFirstRow(el);
    act(() => vi.advanceTimersByTime(300));

    expect(triggerReload).not.toHaveBeenCalled();
  });
});
