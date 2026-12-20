import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Header and footer bar of the table (ADR 0201): Every bar action sits where its position says,
 * the export at the bottom right — checked on the rendered table, not on the split function,
 * because the promise concerns the spot in the picture.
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

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { splitByPlacement, actionPlacement } =
  await import('../features/elements/table/table-actions.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

function table(options: Record<string, unknown>): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'liste',
    config: { columns: [{ field: 'name', title: 'Name' }], options },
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
});

function render(options: Record<string, unknown>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      createElement(PageContextProvider, {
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
            element: table(options),
            initialData: [{ name: 'a' }],
            appId: 1,
            pageId: 1,
          }),
        }),
      })
    )
  );
}

/** Which bar end carries the button with this text? `null`: is in no bar. */
function endOf(text: string): string | null {
  const knopf = [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!knopf) return null;
  const bar = knopf.closest('[data-table-bar]')?.getAttribute('data-table-bar');
  const end = knopf.closest('[data-bar-end]')?.getAttribute('data-bar-end');
  return bar && end ? `${bar}-${end}` : null;
}

const act4 = (label: string, placement?: string) => ({
  type: 'navigate',
  label,
  url: '/x',
  ...(placement ? { placement } : {}),
});

describe('Tabellen-Leisten: Lage je Aktion', () => {
  it('stellt jede Aktion an ihr Ende — ohne Angabe Kopf rechts wie bisher', () => {
    render({
      pagination: false,
      headerActions: [
        act4('Ohne'),
        act4('KopfLinks', 'top-left'),
        act4('FussLinks', 'bottom-left'),
        act4('FussRechts', 'bottom-right'),
      ],
    });
    expect(endOf('Ohne')).toBe('top-end');
    expect(endOf('KopfLinks')).toBe('top-start');
    expect(endOf('FussLinks')).toBe('bottom-start');
    expect(endOf('FussRechts')).toBe('bottom-end');
  });

  it('der Export steht unten rechts — auch ohne Paginierung', () => {
    render({ pagination: false, exportCsv: true, exportJson: true });
    expect(endOf('table.csvExport')).toBe('bottom-end');
    expect(endOf('table.jsonExport')).toBe('bottom-end');
    expect(container.querySelector('[data-table-bar="top"]')).toBeNull();
  });

  it('mit Paginierung teilen Fuß-Aktionen und Blättern dieselbe Zeile', () => {
    render({ pageSize: 10, exportXlsx: true, headerActions: [act4('Neu', 'bottom-left')] });
    const fuss = container.querySelectorAll('[data-table-bar="bottom"]');
    expect(fuss).toHaveLength(1);
    expect(endOf('table.xlsxExport')).toBe('bottom-end');
    expect(endOf('Neu')).toBe('bottom-start');
    expect(endOf('›')).toBe('bottom-end');
  });

  it('ohne Fuß-Inhalt und ohne Paginierung gibt es keine Fuß-Leiste', () => {
    render({ pagination: false, headerActions: [act4('Oben')] });
    expect(container.querySelector('[data-table-bar="bottom"]')).toBeNull();
  });
});

describe('splitByPlacement', () => {
  it('erhält die Reihenfolge je Ende und fängt Unbekanntes als Vorgabe auf', () => {
    const out = splitByPlacement([
      { placement: 'bottom-left', n: 1 },
      { n: 2 },
      { placement: 'quer', n: 3 },
      { placement: 'bottom-left', n: 4 },
    ]);
    expect(out['bottom-left'].map((a) => a.n)).toEqual([1, 4]);
    expect(out['top-right'].map((a) => a.n)).toEqual([2, 3]);
    expect(actionPlacement({ placement: 'quer' })).toBe('top-right');
  });
});
