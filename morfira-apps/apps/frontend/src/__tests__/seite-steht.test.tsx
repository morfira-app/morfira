import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse, PageElement } from '@morfira/types';

/**
 * “Die Seite steht” (the page is ready) (ADR 0396): `data-page-ready` on `<html>` tells the “Blick” service when it
 * may measure. In spike V1 it waited for a quiet network — pages that reload themselves never became
 * quiet. Checked on the real `PageRenderer`: not ready while the page loads or a
 * deferred element (ADR 0097) has no data yet; ready afterwards; gone when the page leaves.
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

const el = (id: number, ref_name: string): PageElement =>
  ({
    id,
    app_id: 1,
    page_id: 7,
    element_type: 'probe-steht',
    ref_name,
    config: {},
    data_source: { type: 'sql', query: 'SELECT 1' },
    sort_order: id,
    is_active: true,
  }) as unknown as PageElement;

function antwort(aufgeschoben: number[]): ApiPageResponse {
  return {
    page: { id: 7, slug: 'liste', meta: { title: 'Liste' } as never },
    elements: [el(1, 'kopf'), el(2, 'liste')],
    layout: {
      version: 3,
      gridCols: 12,
      rowHeight: 60,
      gap: 8,
      items: [
        { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
        { elementId: 2, x: 0, y: 2, w: 12, h: 6 },
      ],
    },
    contextSnapshot: {
      sys: { LOCALE: 'de' },
      user: { USERNAME: 'buero', ROLES: [], IS_ADMIN: false },
      app: { APP_ID: 1, APP_NAME: 'Test' },
      page: { PAGE_ID: 7, PAGE_NAME: 'Liste', PAGE_SLUG: 'liste', elements: {} },
      params: {},
      flow: {},
    } as never,
    initialData: { 1: [{ x: 1 }] },
    uiRules: [],
    ...(aufgeschoben.length > 0 ? { deferredElementIds: aufgeschoben } : {}),
  } as ApiPageResponse;
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;
const steht = () => document.documentElement.dataset['pageReady'];

function Huelle({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

async function ruhen() {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  registerElement({
    type: 'probe-steht',
    component: (() => createElement('div', { 'data-probe': '' })) as never,
    label: 'Probe',
    category: 'layout',
    defaultConfig: {},
    configScope: 'element.probe-steht',
  });
});

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const zeigen = () =>
  act(async () => {
    root.render(
      createElement(Huelle, null, createElement(PageRenderer, { appId: 1, pageSlug: 'liste' }))
    );
  });

describe('Die Seite steht (data-page-ready)', () => {
  it('nicht fertig, solange die Seite lädt — fertig, wenn sie da ist', async () => {
    let liefern: (v: unknown) => void = () => undefined;
    getMock.mockImplementation((pfad: string) =>
      pfad.includes('/pages/liste')
        ? new Promise((ok) => (liefern = ok))
        : Promise.resolve({ data: [] })
    );
    await zeigen();
    await ruhen();
    expect(steht()).toBe('false');
    await act(async () => liefern({ data: antwort([]) }));
    await ruhen();
    expect(steht()).toBe('true');
  });

  it('ein aufgeschobenes Element ohne Daten hält „fertig“ zurück — auch keinen Augenblick lang', async () => {
    getMock.mockImplementation((pfad: string) =>
      pfad.includes('/pages/liste')
        ? Promise.resolve({ data: antwort([2]) })
        : Promise.resolve({ data: [] })
    );
    let nachladen: (v: unknown) => void = () => undefined;
    postMock.mockImplementation(() => new Promise((ok) => (nachladen = ok)));
    // Record every value: The service polls continuously and measures at the FIRST “true” — a brief
    // flash between the first render and the start of the reload would already be enough.
    const verlauf: Array<string | undefined> = [];
    const beobachter = new MutationObserver(() => verlauf.push(steht()));
    beobachter.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-page-ready'],
    });
    await zeigen();
    await ruhen();
    expect(verlauf).not.toContain('true');
    await act(async () => nachladen({ data: { 2: [{ y: 1 }] } }));
    await ruhen();
    beobachter.disconnect();
    expect(steht()).toBe('true');
  });

  it('wenn die Seite geht, geht auch das Signal', async () => {
    getMock.mockImplementation((pfad: string) =>
      pfad.includes('/pages/liste')
        ? Promise.resolve({ data: antwort([]) })
        : Promise.resolve({ data: [] })
    );
    await zeigen();
    await ruhen();
    expect(steht()).toBe('true');
    act(() => root.render(createElement('div')));
    expect(steht()).toBeUndefined();
  });
});
