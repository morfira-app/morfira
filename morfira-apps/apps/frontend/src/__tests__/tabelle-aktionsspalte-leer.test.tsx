import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * **No “Aktionen” (actions) column above empty cells** (ADR 0502, I4 — care of the GaLaBau app 557).
 *
 * The row action “Erledigt” (done) on `/gruenwerk/pflegetermine` appears only for due appointments
 * (`visibleIf`). If only future ones were in the list, the heading “Aktionen” stood above empty cells —
 * on the tablet a column that took a data column's space. From generation 2 it drops out when
 * no row shows a button.
 * Generation 1 unchanged.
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
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const KUENFTIG = [
  { record_key: 't1', kunde: 'Lindner', heute_faellig: false },
  { record_key: 't2', kunde: 'Kowalski', heute_faellig: false },
];
const EINER_FAELLIG = [...KUENFTIG, { record_key: 't3', kunde: 'Maurer', heute_faellig: true }];

function termine(): PageElement {
  return {
    id: 9,
    app_id: 1,
    page_id: 1,
    element_type: 'table',
    ref_name: 'termine',
    config: {
      columns: [{ field: 'kunde', title: 'Kunde' }],
      options: {
        pagination: false,
        rowActions: [
          {
            type: 'emit_event',
            eventName: 'erledigt',
            label: 'Erledigt',
            visibleIf: [{ field: 'heute_faellig', op: '==', value: true }],
          },
        ],
      },
    },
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

function render(generation: number | null, zeilen: Record<string, unknown>[]): void {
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
        element: termine(),
        initialData: zeilen,
        appId: 1,
        pageId: 1,
      }),
    }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      generation === null
        ? tabelle
        : createElement(OptikGenerationBereich, { generation, children: tabelle })
    )
  );
}

const koepfe = () => [...container.querySelectorAll('thead th')].map((th) => th.textContent ?? '');
const hatAktionen = () => koepfe().some((k) => k.includes('table.actions'));

describe('I4 — Spalte „Aktionen“ nur, wenn eine Zeile einen Knopf zeigt', () => {
  it('Generation 2: keine fällige Zeile → keine Spalte', () => {
    render(2, KUENFTIG);
    expect(hatAktionen()).toBe(false);
    expect(container.querySelectorAll('tbody button')).toHaveLength(0);
  });

  it('Generation 2: eine fällige Zeile → Spalte mit genau einem Knopf', () => {
    render(2, EINER_FAELLIG);
    expect(hatAktionen()).toBe(true);
    expect(
      [...container.querySelectorAll('tbody button')].filter((b) => b.textContent === 'Erledigt')
    ).toHaveLength(1);
  });

  for (const generation of [null, 1]) {
    it(`${generation === null ? 'ohne Generation' : 'Generation 1'}: Spalte bleibt wie bisher (E2)`, () => {
      render(generation, KUENFTIG);
      expect(hatAktionen()).toBe(true);
    });
  }
});
