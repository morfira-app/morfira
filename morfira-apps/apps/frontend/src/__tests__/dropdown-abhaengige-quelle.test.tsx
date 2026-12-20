import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContextTree, PageElement } from '@morfira/types';
import type { PageContextState } from '../features/page-context/page-context-state.js';

/**
 * A select whose source depends on another field re-queries when that one changes
 * (ADR 0197).
 *
 * In the Knowledge app “Sichten” (views) first offers the properties, then their values
 * (`…/properties?key=${page.elements.feld.value|}`). The frame reloaded the second select correctly —
 * but the dropdown fetched its options via a query of its own, whose key knew only the
 * element ID. The values arrived at the server and never in the select (browser acceptance
 * 2026-10-02: two empty entries).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({ api: { post: postMock } }));

const { default: DropdownElement } = await import('../features/elements/input/DropdownElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let ctx: PageContextState | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
});

function Greifer() {
  ctx = usePageContext();
  return null;
}

const wertAuswahl = {
  id: 41,
  app_id: 1,
  page_id: 7,
  element_type: 'dropdown',
  ref_name: 'wert',
  config: { label: 'Wert', valueField: 'value', labelField: 'value' },
  data_source: {
    type: 'api',
    method: 'GET',
    endpoint: '/api/v1/notes/properties?collection=wissen&key=${page.elements.feld.value|}',
  },
  sort_order: 1,
  is_active: true,
} as unknown as PageElement;

const flush = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe('Auswahl mit abhängiger Quelle', () => {
  it('fragt neu, sobald sich das Feld ändert, von dem ihre Quelle abhängt', async () => {
    postMock.mockImplementation(
      async (_url: string, body: { elements: Record<string, { value?: string }> }) => {
        const key = body.elements['feld']?.value ?? '';
        return {
          data: {
            41:
              key === 'status' ? [{ value: 'offen' }, { value: 'erledigt' }] : [{ key: 'status' }],
          },
        };
      }
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const baum = createElement(QueryClientProvider, {
      client,
      children: createElement(PageContextProvider, {
        initialContext: {
          params: {},
          page: { PAGE_ID: 7, PAGE_NAME: 'S', PAGE_SLUG: 's', elements: {} },
          user: {},
          app: { APP_ID: 1 },
          sys: {},
          flow: {},
        } as unknown as ContextTree,
        children: createElement(ReloadContext.Provider, {
          value: {
            liveData: {},
            reloadingIds: new Set<number>(),
            elementErrors: {},
            triggerReload: vi.fn(),
            triggerReloadMany: vi.fn(),
            reloadAll: vi.fn(),
          },
          children: [
            createElement(Greifer, { key: 'g' }),
            createElement(DropdownElement, {
              key: 'd',
              element: wertAuswahl,
              initialData: [],
              appId: 1,
              pageId: 7,
            }),
          ],
        }),
      }),
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(baum));
    await flush();

    act(() => ctx!.register('feld', { value: 'status', _type: 'select' }));
    await flush();
    await flush();

    const optionen = [...container.querySelectorAll('option')].map((o) => o.textContent);
    expect(optionen).toContain('offen');
    expect(optionen).toContain('erledigt');
    expect(postMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
