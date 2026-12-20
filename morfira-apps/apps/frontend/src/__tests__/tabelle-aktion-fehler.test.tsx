import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * A failed row action says why (ADR 0320). Found in the browser: “Datensatz löschen” (delete record)
 * on a locked invoice — the server refused (409, “aufzubewahren bis …” (to be retained until …)), the row
 * stayed, and the table showed nothing. The error only went into the diagnostics trace. The same
 * had already hit deleting a record that is still referenced.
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
// The real error class would pull in i18n — the stand-in carries the same fields, and the error texts
// recognize it by class name (`instanceof` against the same, mocked class).
const { apiDelete, ApiClientError } = vi.hoisted(() => {
  class ApiClientError extends Error {
    readonly code: string;
    readonly details?: unknown;
    readonly status: number;
    constructor(e: { code: string; message: string; details?: unknown }, status = 0) {
      super(e.message);
      this.name = 'ApiClientError';
      this.code = e.code;
      this.details = e.details;
      this.status = status;
    }
  }
  return { apiDelete: vi.fn(), ApiClientError };
});
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: apiDelete },
  ApiClientError,
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const rows = [{ record_key: 'R-1', name: 'Rechnung 1' }];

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
        rowActions: [{ builtin: 'record_delete', label: 'Löschen', variant: 'danger', confirm }],
      },
    },
    data_source: { type: 'record', collection: 'rechnungen' },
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

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const alert = () => container.querySelector('[data-testid="table-action-error"]');

/** Deleting always asks first (default follow-up question of the built-in action) — confirm. */
async function bestaetigen() {
  const dialog = document.body.querySelector('[role="dialog"]');
  expect(dialog, 'Rückfrage').toBeTruthy();
  const knoepfe = [...dialog!.querySelectorAll('button')];
  act(() => {
    knoepfe.at(-1)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await flush();
}

describe('Gescheiterte Zeilen-Aktion', () => {
  it('nennt den Grund über der Tabelle — mit Frist — und lässt sich schließen', async () => {
    apiDelete.mockRejectedValueOnce(
      new ApiClientError(
        {
          code: 'RECORD_PROTECTED',
          message: 'record "R-1" must be kept until 2034-12-31',
          details: {
            record: {
              issues: [
                { code: 'retained', message: 'must be kept until 2034-12-31', bound: '2034-12-31' },
              ],
            },
          },
        },
        409
      )
    );
    renderAndClick(false);
    await bestaetigen();
    expect(apiDelete).toHaveBeenCalledWith('/api/apps/1/records/rechnungen/R-1');
    // The translation is a stand-in here (key instead of text): catalog text and finding are there.
    expect(alert()?.textContent).toContain('errors.code.RECORD_PROTECTED.message');
    expect(alert()?.textContent).toContain('must be kept until 2034-12-31');
    act(() => {
      alert()!
        .querySelector('button')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(alert()).toBeNull();
  });

  it('ein Erfolg zeigt nichts', async () => {
    apiDelete.mockReset().mockResolvedValueOnce({ data: { deleted: 1 } });
    renderAndClick(false);
    await bestaetigen();
    expect(apiDelete).toHaveBeenCalledTimes(1);
    expect(alert()).toBeNull();
  });
});
