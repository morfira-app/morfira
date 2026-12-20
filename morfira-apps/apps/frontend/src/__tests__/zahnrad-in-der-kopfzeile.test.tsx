import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Heading, buttons and an element's inspection gear sit on **one** level (ADR 0337):
 * The gear is at the far right of the header row, the buttons flush left next to it. An element without a
 * header row keeps the gear above it (ADR 0142). Checked on the rendered frame with a real
 * table — the promise concerns the spot in the picture, not a class in the source text.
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
const { default: ElementTitle } = await import('../features/elements/ElementTitle.js');
const { ElementWrapper } = await import('../features/page-viewer/ElementWrapper.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { useInspectStore } = await import('../stores/inspect-store.js');
const { useAuthStore } = await import('../stores/auth-store.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'admin', DISPLAY_NAME: 'Admin', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

function element(type: string, config: Record<string, unknown>): PageElement {
  return {
    id: 7,
    app_id: 1,
    page_id: 1,
    element_type: type,
    ref_name: 'liste',
    config,
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
}

const TABELLE = element('table', {
  title: 'Filmliste',
  columns: [{ field: 'name', title: 'Name' }],
  options: {
    pagination: false,
    headerActions: [{ type: 'navigate', label: 'Neu', url: '/x' }],
  },
});

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useInspectStore.setState({ enabled: false });
  useAuthStore.setState({ user: null });
});

function inspizieren() {
  useAuthStore.setState({ user: { username: 'admin', isAdmin: true } as never });
  useInspectStore.setState({ enabled: true });
}

function render(el: PageElement, child: ReactNode) {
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
          children: createElement(ElementWrapper, { element: el, children: child }),
        }),
      })
    )
  );
}

const tabelle = () =>
  createElement(TableElement, {
    element: TABELLE,
    initialData: [{ name: 'a' }],
    appId: 1,
    pageId: 1,
  });

const zahnrad = () => container.querySelector('button[aria-label="diagnose.elementView"]');
const knopf = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === text);

describe('Inspektions-Zahnrad in der Kopfzeile', () => {
  it('steht in der Kopfleiste der Tabelle ganz rechts, „Neu" bündig links daneben', () => {
    inspizieren();
    render(TABELLE, tabelle());

    const gear = zahnrad();
    expect(gear).not.toBeNull();
    const leiste = gear?.closest('[data-table-bar="top"]');
    expect(leiste).not.toBeNull();
    // Title, button and gear share the same bar.
    expect(leiste?.querySelector('[data-bar-end="start"]')?.textContent).toContain('Filmliste');
    expect(knopf('Neu')?.closest('[data-table-bar="top"]')).toBe(leiste);
    // The gear is the last of the bar.
    const ende = leiste?.querySelector('[data-bar-end="end"]');
    const alleKnoepfe = [...(ende?.querySelectorAll('button') ?? [])];
    expect(alleKnoepfe.at(-1)).toBe(gear);
    expect(alleKnoepfe.at(-2)).toBe(knopf('Neu'));
    // No longer set off above the element — and therefore no free space above the grid either.
    expect(gear?.className).not.toContain('bottom-full');
    expect(gear?.hasAttribute('data-gear-fallback')).toBe(false);
  });

  it('der Titel hat keine eigene Zeile mehr über der Leiste', () => {
    render(TABELLE, tabelle());
    const titel = [...container.querySelectorAll('span, div')].find(
      (n) => n.textContent === 'Filmliste' && n.children.length === 0
    );
    expect(titel?.closest('[data-table-bar="top"]')).not.toBeNull();
  });

  it('steht in einer Titel-Zeile (z. B. Diagramm) ganz rechts', () => {
    inspizieren();
    render(
      element('chart', { title: 'Umsatz' }),
      createElement('div', null, createElement(ElementTitle, { children: 'Umsatz' }))
    );
    const gear = zahnrad();
    const zeile = gear?.closest('[data-gear-slot]')?.parentElement;
    expect(zeile?.textContent).toContain('Umsatz');
    expect(zeile?.lastElementChild?.contains(gear ?? null)).toBe(true);
  });

  it('ohne Kopfzeile bleibt es über dem Element', () => {
    inspizieren();
    render(element('kpi', {}), createElement('div', null, '42'));
    const gear = zahnrad();
    expect(gear).not.toBeNull();
    expect(gear?.closest('[data-gear-slot]')).toBeNull();
    expect(gear?.className).toContain('bottom-full');
    // That is how the grid recognizes that the top row needs room upward.
    expect(gear?.hasAttribute('data-gear-fallback')).toBe(true);
  });

  it('ohne Inspektion gibt es weder Zahnrad noch Platzhalter', () => {
    render(TABELLE, tabelle());
    expect(zahnrad()).toBeNull();
    expect(container.querySelector('[data-gear-slot]')).toBeNull();
  });
});
