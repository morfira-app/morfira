import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse, ContextTree, PageElement } from '@morfira/types';

/**
 * A click that waits for its receiver belongs to its page (ADR 0641). A page from the cache follows
 * without a loading state, so the renderer stays mounted — the bus of the first page then opened a
 * window on the second one, if both use the same event name (a copied page does).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {},
  api: { get: (...args: unknown[]) => getMock(...args), post: vi.fn() },
}));

const { PageRenderer } = await import('../features/page-viewer/PageRenderer.js');
const { registerElement } = await import('../features/elements/registry.js');
const { usePageContext } = await import('../features/page-context/use-page-context.js');

const PAGES: Record<string, { id: number; type: string }> = {
  start: { id: 1, type: 'probe-button' },
  copy: { id: 2, type: 'probe-window' },
};
const response = (slug: string): ApiPageResponse => {
  const { id, type } = PAGES[slug]!;
  const element = {
    id: id * 10,
    app_id: 1,
    page_id: id,
    element_type: type,
    ref_name: type,
    config: {},
    data_source: null,
    sort_order: 1,
    is_active: true,
  } as unknown as PageElement;
  return {
    page: { id, slug, meta: { title: slug } as never },
    elements: [element],
    layout: {
      version: 3,
      gridCols: 12,
      rowHeight: 40,
      gap: 8,
      items: [{ elementId: element.id, x: 0, y: 0, w: 12, h: 1 }],
    },
    contextSnapshot: {
      sys: { LOCALE: 'de' },
      user: { USERNAME: 'anna', ROLES: [], IS_ADMIN: false },
      app: { APP_ID: 1, APP_NAME: 'Test' },
      page: { PAGE_ID: id, PAGE_NAME: slug, PAGE_SLUG: slug, elements: {} },
      params: {},
      flow: {},
    } as unknown as ContextTree,
    initialData: {},
    deferredElementIds: [],
  };
};

/** Emits the event of a window that is not on the page (it stands in a tab nobody opened). */
function ProbeButton() {
  const { bus } = usePageContext();
  return createElement('button', { onClick: () => bus.emit('custom', { name: 'book' }) }, 'book');
}
const opened = vi.fn();
function ProbeWindow() {
  const { bus } = usePageContext();
  useEffect(() => bus.receive('book', opened), [bus]);
  return createElement('p', null, 'window');
}

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
const show = async (pageSlug: string) => {
  await act(async () =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(PageRenderer, { appId: 1, pageSlug }),
      })
    )
  );
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  for (const [type, component] of [
    ['probe-button', ProbeButton],
    ['probe-window', ProbeWindow],
  ] as const)
    registerElement({
      type,
      component: component as never,
      label: type,
      category: 'data',
      defaultConfig: {},
      configScope: 'element.probe',
    });
});
beforeEach(() => {
  opened.mockClear();
  getMock.mockImplementation((path: string) => {
    const slug = /\/pages\/([a-z]+)/.exec(path)?.[1];
    return Promise.resolve({ data: slug && slug in PAGES ? response(slug) : [] });
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Seitenwechsel mit wartendem Klick', () => {
  it('öffnet auf der nächsten Seite kein Fenster, auch wenn sie aus dem Zwischenspeicher kommt', async () => {
    await show('copy');
    await show('start');
    await act(async () => host.querySelector('button')!.click());
    await show('copy');
    expect(host.textContent).toContain('window');
    expect(opened).not.toHaveBeenCalled();
  });
});
