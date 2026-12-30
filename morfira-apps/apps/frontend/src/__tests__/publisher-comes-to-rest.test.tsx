import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, ElementValue, PageElement } from '@morfira/types';

/**
 * An element that publishes a value **and** listens to page values hears itself (ADR 0639).
 *
 * That only comes to rest if it publishes the same value again on a mere re-render. Two did not: the
 * table in server mode took a **new** empty array for “no page loaded yet” on every render — after a
 * failed query it registered, heard itself and rendered in an endless loop; and the solver input
 * assembled a new object on every change it caused itself.
 *
 * `register` is counted and throws beyond the limit: the loop would otherwise end the test run
 * without a message, by running out of memory.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(() => Promise.resolve()),
  useParams: () => ({}),
}));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));
/** What the server answered — `undefined`: nothing yet, or the query failed. */
let answer: unknown;
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: answer, isFetching: false, isError: answer === undefined }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TableElement } = await import('../features/elements/table/TableElement.js');
const { default: SolverInputElement } =
  await import('../features/elements/solver-input/SolverInputElement.js');
const { default: SpreadsheetElement } =
  await import('../features/elements/spreadsheet/SpreadsheetElement.js');
const { default: DropdownElement } = await import('../features/elements/input/DropdownElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

const RELOAD = {
  liveData: {},
  reloadingIds: new Set<number>(),
  elementErrors: {},
  triggerReload: vi.fn(),
  triggerReloadMany: vi.fn(),
  reloadAll: vi.fn(),
};

type Context = ReturnType<typeof usePageContext>;
interface Case {
  /** Path below `features/elements/`, as in the source scan. */
  file: string;
  component: ComponentType<never>;
  type: string;
  config: Record<string, unknown>;
  dataSource?: Record<string, unknown>;
  answer?: unknown;
}

const TITLE = 'Für ${page.elements.other.value}';
const CASES: Case[] = [
  {
    file: 'table/TableElement.tsx',
    component: TableElement as ComponentType<never>,
    type: 'table',
    config: { columns: [{ field: 'name', title: 'Name' }], options: { serverMode: true } },
    dataSource: { type: 'record', collection: 'kunden' },
  },
  {
    file: 'solver-input/SolverInputElement.tsx',
    component: SolverInputElement as ComponentType<never>,
    type: 'solver-input',
    config: { model: 'schichtplan' },
    answer: { parameters: [{ key: 'stunden', kind: 'number', label: 'Stunden' }] },
  },
  {
    file: 'spreadsheet/SpreadsheetElement.tsx',
    component: SpreadsheetElement as ComponentType<never>,
    type: 'spreadsheet',
    config: { title: TITLE, rows: 2, cols: 2 },
  },
  {
    file: 'input/DropdownElement.tsx',
    component: DropdownElement as ComponentType<never>,
    type: 'dropdown',
    config: { label: TITLE },
    dataSource: { type: 'sql', query: 'SELECT ${page.elements.other.value}' },
  },
];

const CONTEXT = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test', APP_SLUG: 'test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

const LIMIT = 12;
let registrations = 0;
let page: Context | undefined;

/** Sits above the element and counts what it publishes under its own name. */
function Counter() {
  const ctx = usePageContext();
  if (page !== ctx) {
    page = ctx;
    const register = ctx.register;
    ctx.register = (ref: string, value: ElementValue) => {
      if (ref === 'own' && ++registrations > LIMIT) throw new Error('publishes endlessly');
      register(ref, value);
    };
  }
  return null;
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  page = undefined;
  registrations = 0;
});

function mount(c: Case): void {
  answer = c.answer;
  const element = {
    id: 1,
    app_id: 1,
    page_id: 1,
    element_type: c.type,
    ref_name: 'own',
    config: c.config,
    data_source: c.dataSource ?? null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const props = { element, appId: 1, pageId: 1, initialData: [] };
  act(() =>
    root!.render(
      createElement(PageContextProvider, {
        initialContext: CONTEXT,
        children: [
          createElement(Counter, { key: 'c' }),
          createElement(ReloadContext.Provider, {
            key: 'e',
            value: RELOAD,
            children: createElement(c.component, props as never),
          }),
        ],
      })
    )
  );
}

describe('an element that publishes and listens comes to rest', () => {
  it.each(CASES.map((c) => [c.type, c] as const))('%s', (_type, c) => {
    mount(c);
    const afterLoading = registrations;
    expect(afterLoading).toBeGreaterThan(0);

    // Someone else's value: the element re-renders, but its own value stays the same.
    act(() => page!.register('other', { value: 'x', _type: 'text' }));
    act(() => page!.register('other', { value: 'y', _type: 'text' }));
    expect(registrations).toBe(afterLoading);
  });

  it('covers every element that does both', () => {
    const dir = join(import.meta.dirname, '../features/elements');
    const both = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('Element.tsx'))
      .filter((f) => {
        const source = readFileSync(join(dir, f), 'utf8');
        return (
          source.includes('ctx.register(') &&
          /\buse(PageValuesVersion|ResolvedTemplate|ElementValue)\(/.test(source)
        );
      });
    expect(both.sort()).toEqual(CASES.map((c) => c.file).sort());
  });
});
