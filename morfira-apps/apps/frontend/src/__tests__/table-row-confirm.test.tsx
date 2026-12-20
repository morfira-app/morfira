import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * The follow-up question of a row action — checked on the **click**, not on the helper function.
 *
 * On 2026-09-17 “Löschen” (delete) in the Core Console made the whole table crash (“Element konnte
 * nicht dargestellt werden” — element could not be displayed): The action carried `confirm: true`, the table read `confirm.title` and
 * called `.replace` on `undefined`. The helper function alone would not have shown that — the bug
 * lay in the place that calls it. That is why this test renders the table and clicks.
 */

const navigate = vi.fn(() => Promise.resolve());
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'label' in opts ? `${key}:${String(opts['label'])}` : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const rows = [{ id: 1, name: 'gpt-4o-mini' }];

function tableWith(confirm: unknown): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'modelle',
    config: {
      columns: [{ field: 'name', title: 'Name' }],
      options: {
        pagination: false,
        rowActions: [
          { type: 'navigate', label: 'Löschen', url: '/weg/${row.id}', variant: 'danger', confirm },
        ],
      },
    },
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
}

const context = {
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
  navigate.mockClear();
});

function renderAndClick(confirm: unknown): HTMLDivElement {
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
        element: tableWith(confirm),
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
  const knopf = [...container.querySelectorAll('button')].find((b) => b.title === 'Löschen');
  expect(knopf, 'Zeilenaktion „Löschen"').toBeTruthy();
  act(() => {
    knopf!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  return container;
}

const dialog = () => document.body.querySelector('[role="dialog"]');

describe('Zeilenaktion mit Rückfrage', () => {
  it('fragt bei der Kurzform `true` mit dem Standardtext nach, statt abzustürzen', () => {
    renderAndClick(true);
    expect(dialog()?.getAttribute('aria-label')).toBe('table.confirmDefaultTitle:Löschen');
    expect(dialog()?.textContent).toContain('table.confirmDefaultText');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('zeigt eigene Texte und setzt die Zeile ein', () => {
    renderAndClick({ title: 'Modell ${row.name} löschen?', text: 'Endgültig.' });
    expect(dialog()?.getAttribute('aria-label')).toBe('Modell gpt-4o-mini löschen?');
    expect(dialog()?.textContent).toContain('Endgültig.');
  });

  it('füllt leere Texte aus dem Editor mit dem Standard', () => {
    renderAndClick({ title: '', text: '' });
    expect(dialog()?.getAttribute('aria-label')).toBe('table.confirmDefaultTitle:Löschen');
  });

  it('führt ohne Rückfrage direkt aus', () => {
    renderAndClick(false);
    expect(dialog()).toBeNull();
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
