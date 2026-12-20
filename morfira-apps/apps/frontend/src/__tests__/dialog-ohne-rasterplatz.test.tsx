import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse, PageElement } from '@morfira/types';

/**
 * A dialog occupies no space in the page grid (ADR 0295, finding D8).
 *
 * The dialog renders nothing when closed, a `position: fixed` overlay when open; its grid cell
 * nevertheless kept its rows free, and there was a hole of about 280 px above the table. Checked on the
 * real `PageRenderer`: the table moves up, the dialog stays mounted (it has to listen for its
 * event) — just outside the grid.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const getMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {
    requestId?: string;
  },
  api: {
    get: (...args: unknown[]) => getMock(...args),
    post: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

const { PageRenderer } = await import('../features/page-viewer/PageRenderer.js');
const { registerElement } = await import('../features/elements/registry.js');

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

function antwort(): ApiPageResponse {
  return {
    page: { id: 7, slug: 'kunden', meta: { title: 'Kunden' } as never },
    elements: [
      el(1, 'probe-kopf', 'kopf'),
      el(9, 'dialog', 'bearbeiten'),
      el(2, 'probe-liste', 'liste'),
    ],
    layout: {
      version: 3,
      gridCols: 12,
      rowHeight: 60,
      gap: 8,
      items: [
        { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
        { elementId: 9, x: 0, y: 2, w: 12, h: 4 },
        { elementId: 2, x: 0, y: 6, w: 12, h: 8 },
      ],
    },
    contextSnapshot: {
      sys: { LOCALE: 'de' },
      user: { USERNAME: 'buero', ROLES: [], IS_ADMIN: false },
      app: { APP_ID: 1, APP_NAME: 'Test' },
      page: { PAGE_ID: 7, PAGE_NAME: 'Kunden', PAGE_SLUG: 'kunden', elements: {} },
      params: {},
      flow: {},
    } as never,
    initialData: {},
    uiRules: [],
  };
}

const probe = (attr: string) => () => createElement('div', { [attr]: '' });

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

function Huelle({ children }: { children: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

async function ruhen() {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  for (const [type, attr] of [
    ['probe-kopf', 'data-kopf'],
    ['probe-liste', 'data-liste'],
    // Instead of the real dialog (closed: null) a visible stand-in of the same type —
    // that way you can check WHERE it is mounted.
    ['dialog', 'data-dialog'],
  ] as const) {
    registerElement({
      type,
      component: probe(attr) as never,
      label: 'Probe',
      category: 'layout',
      defaultConfig: {},
      configScope: `element.${type}`,
    });
  }
});

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  getMock.mockImplementation((pfad: string) =>
    pfad.includes('/pages/kunden')
      ? Promise.resolve({ data: antwort() })
      : Promise.resolve({ data: [] })
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** The grid cell that carries an element — its `gridRow` says in which row it starts. */
const zelleVon = (attr: string) =>
  container.querySelector(`[${attr}]`)?.closest('[style*="grid-row"]') as HTMLElement | null;

describe('Dialog ohne Rasterplatz (D8)', () => {
  it('rückt die Tabelle unter einem Dialog nach oben', async () => {
    await act(async () => {
      root.render(
        createElement(Huelle, null, createElement(PageRenderer, { appId: 1, pageSlug: 'kunden' }))
      );
    });
    await ruhen();

    expect(zelleVon('data-kopf')?.style.gridRow).toBe('1 / span 2');
    // Before: `7 / span 8` — four empty rows above the list.
    expect(zelleVon('data-liste')?.style.gridRow).toBe('3 / span 8');
  });

  it('montiert den Dialog außerhalb des Rasters, damit er auf sein Ereignis hört', async () => {
    await act(async () => {
      root.render(
        createElement(Huelle, null, createElement(PageRenderer, { appId: 1, pageSlug: 'kunden' }))
      );
    });
    await ruhen();

    const dialog = container.querySelector('[data-dialog]');
    expect(dialog).not.toBeNull();
    expect(dialog!.closest('[data-overlay-elements]')).not.toBeNull();
    expect(zelleVon('data-dialog')).toBeNull();
  });
});
