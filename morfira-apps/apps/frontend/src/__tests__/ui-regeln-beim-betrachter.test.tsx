import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse, PageElement, UiRule } from '@morfira/types';

/**
 * UI rules take effect for the viewer (ADR 0178).
 *
 * The viewer fetched the rules via `/api/admin/pages/:id/ui-rules`. For everyone who was not a global
 * admin, 403 came (401 for anonymous on a public page), the query failed quietly, and
 * the page ran without rules: A detail area that should only appear after a selection
 * was there from the start. Now the rules come with the page load. Checked on the real
 * `PageRenderer`, logged in as a viewer and public without login.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {
    requestId?: string;
  },
  api: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
  },
}));

const { PageRenderer } = await import('../features/page-viewer/PageRenderer.js');
const { registerElement } = await import('../features/elements/registry.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { useAuthStore } = await import('../stores/auth-store.js');

const el = (id: number, element_type: string, ref_name: string): PageElement =>
  ({
    id,
    app_id: 1,
    page_id: 7,
    element_type,
    ref_name,
    config: {},
    data_source: null,
    sort_order: id,
    is_active: true,
  }) as unknown as PageElement;

/** “Details only after a selection” — the most common rule of all. */
const REGEL: UiRule = {
  name: 'Details nur mit Auswahl',
  trigger: { type: 'value_change', sourceRef: 'auswahl' },
  conditions: [{ sourceRef: 'auswahl', operator: 'empty', value: null }],
  actions: [{ type: 'hide', targetRef: 'details' }],
};

function antwort(): ApiPageResponse {
  const elemente = [el(1, 'probe-schalter', 'auswahl'), el(2, 'probe-text', 'details')];
  return {
    page: { id: 7, slug: 'start', meta: { title: 'Start' } as never },
    elements: elemente,
    layout: {
      version: 3,
      gridCols: 12,
      rowHeight: 40,
      gap: 8,
      items: elemente.map((e, i) => ({ elementId: e.id, x: 0, y: i, w: 12, h: 1 })),
    },
    contextSnapshot: {
      sys: { LOCALE: 'de' },
      user: { USERNAME: 'betrachter', ROLES: [], IS_ADMIN: false },
      app: { APP_ID: 1, APP_NAME: 'Test' },
      page: { PAGE_ID: 7, PAGE_NAME: 'Start', PAGE_SLUG: 'start', elements: {} },
      params: {},
      flow: {},
    } as never,
    initialData: {},
    uiRules: [REGEL],
  };
}

/** A selection: sets its value on click. */
function ProbeSchalter({ element }: { element: PageElement }) {
  const ctx = usePageContext();
  const ref = element.ref_name ?? '';
  return createElement('button', {
    'data-probe': ref,
    onClick: () => ctx.register(ref, { value: 'Nord', _type: 'input' }),
  });
}

function ProbeText({ element }: { element: PageElement }) {
  return createElement('div', { 'data-text': element.ref_name }, 'Details');
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

function Huelle({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

async function ruhen() {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

async function seiteRendern(apiBase?: string) {
  getMock.mockImplementation((pfad: string) => {
    if (pfad.includes('/pages/start')) return Promise.resolve({ data: antwort() });
    // The admin route answers the viewer the way the server does.
    if (pfad.startsWith('/api/admin/')) return Promise.reject(new Error('403 Forbidden'));
    return Promise.resolve({ data: [] }); // element-types
  });
  const props = { appId: 1, pageSlug: 'start', ...(apiBase ? { apiBase } : {}) };
  await act(async () => {
    root.render(createElement(Huelle, null, createElement(PageRenderer, props)));
  });
  await ruhen();
}

const details = () => container.querySelector('[data-text="details"]');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  registerElement({
    type: 'probe-schalter',
    component: ProbeSchalter as never,
    label: 'Probe',
    category: 'input',
    defaultConfig: {},
    configScope: 'element.probe',
  });
  registerElement({
    type: 'probe-text',
    component: ProbeText as never,
    label: 'Probe',
    category: 'data',
    defaultConfig: {},
    configScope: 'element.probe',
  });
});

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset().mockResolvedValue({ data: {} });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  useAuthStore.setState({ user: null });
});

describe.each([
  ['angemeldeter Betrachter', { username: 'betrachter', isAdmin: false }, undefined],
  ['öffentlich, ohne Anmeldung', null, '/api/public/apps'],
])('UI-Regeln beim %s (ADR 0178)', (_name, user, apiBase) => {
  beforeEach(() => useAuthStore.setState({ user: user as never }));

  it('die Regel aus dem Seiten-Load wirkt: ohne Auswahl ist der Detailbereich verborgen', async () => {
    await seiteRendern(apiBase);
    expect(container.querySelector('[data-probe="auswahl"]')).not.toBeNull();
    expect(details(), 'die Regel blendet den Bereich aus').toBeNull();
  });

  it('und sie reagiert: nach der Auswahl erscheint er', async () => {
    await seiteRendern(apiBase);
    await act(async () => {
      (container.querySelector('[data-probe="auswahl"]') as HTMLButtonElement).click();
    });
    await ruhen();
    expect(details()?.textContent).toBe('Details');
  });

  it('der Viewer fragt keine Admin-Route mehr an', async () => {
    await seiteRendern(apiBase);
    const pfade = getMock.mock.calls.map(([pfad]) => String(pfad));
    expect(pfade.some((p) => p.includes('/pages/start'))).toBe(true);
    expect(pfade.filter((p) => p.startsWith('/api/admin/'))).toEqual([]);
  });
});
