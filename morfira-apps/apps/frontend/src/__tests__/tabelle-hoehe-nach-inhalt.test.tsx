import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ApiPageResponse, LayoutItem, PageElement, PageLayout } from '@morfira/types';

/**
 * Height by content as the default for tables from appearance generation 2 (ADR 0476, AP 1.2 step 5).
 *
 * On the real `PageRenderer`: Without a generation and with generation 1 every grid cell stays as it
 * was (no `data-fit-content`, no new grid); with generation 2 the table grows — except on
 * a workspace, next to a filling element or with an explicitly fixed height.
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
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');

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

const KOPF: LayoutItem = { elementId: 1, x: 0, y: 0, w: 12, h: 2 };
const LISTE: LayoutItem = { elementId: 2, x: 0, y: 2, w: 12, h: 6 };

let layout: Partial<PageLayout> & { items: LayoutItem[] } = { items: [KOPF, LISTE] };

function antwort(): ApiPageResponse {
  return {
    page: { id: 7, slug: 'start', meta: { title: 'Start' } as never },
    elements: [el(1, 'probe-kopf', 'kopf'), el(2, 'table', 'liste')],
    layout: { version: 3, gridCols: 12, rowHeight: 40, gap: 8, ...layout } as PageLayout,
    contextSnapshot: {
      sys: { LOCALE: 'de' },
      user: { USERNAME: 'buero', ROLES: [], IS_ADMIN: false },
      app: { APP_ID: 1, APP_NAME: 'Test' },
      page: { PAGE_ID: 7, PAGE_NAME: 'Start', PAGE_SLUG: 'start', elements: {} },
      params: {},
      flow: {},
    } as never,
    initialData: {},
    uiRules: [],
  };
}

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

async function ruhen() {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Stand-in: What is checked is the grid cell, not the table itself.
  for (const [type, attr] of [
    ['probe-kopf', 'data-kopf'],
    ['table', 'data-liste'],
  ] as const) {
    registerElement({
      type,
      component: (() => createElement('div', { [attr]: '' })) as never,
      label: 'Probe',
      category: 'layout',
      defaultConfig: {},
      configScope: `element.${type}`,
    });
  }
});

beforeEach(() => {
  layout = { items: [KOPF, LISTE] };
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  getMock.mockImplementation((pfad: string) =>
    pfad.includes('/pages/start')
      ? Promise.resolve({ data: antwort() })
      : Promise.resolve({ data: [] })
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function zeige(generation: number | null) {
  const seite = createElement(PageRenderer, { appId: 1, pageSlug: 'start' });
  await act(async () => {
    root.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        generation === null
          ? seite
          : createElement(OptikGenerationBereich, { generation, children: seite })
      )
    );
  });
  await ruhen();
}

const zelle = () =>
  container.querySelector('[data-liste]')?.closest('[style*="grid-row"]') as HTMLElement | null;

describe('Höhe nach Inhalt als Vorgabe (ADR 0476)', () => {
  for (const generation of [null, 1]) {
    it(`${generation === null ? 'ohne Generation' : 'Generation 1'}: feste Rasterhöhe wie bisher`, async () => {
      await zeige(generation);
      expect(zelle()).not.toBeNull();
      expect(zelle()!.hasAttribute('data-fit-content')).toBe(false);
      expect(zelle()!.className).not.toContain('contain');
      expect(zelle()!.parentElement!.style.gridTemplateRows).toBe('');
    });
  }

  it('Generation 2: die Tabelle wächst mit ihren Zeilen', async () => {
    await zeige(2);
    expect(zelle()!.hasAttribute('data-fit-content')).toBe(true);
    expect(zelle()!.style.maxHeight).not.toBe('');
  });

  it('Generation 2 mit ausdrücklich fester Höhe (`fitContent: false`): bleibt fest', async () => {
    layout = { items: [KOPF, { ...LISTE, fitContent: false }] };
    await zeige(2);
    expect(zelle()!.hasAttribute('data-fit-content')).toBe(false);
  });

  it('Generation 2 auf einer Arbeitsfläche oder neben einem füllenden Element: keine Vorgabe', async () => {
    layout = { fit: 'viewport', items: [KOPF, { ...LISTE, fillY: true }] };
    await zeige(2);
    expect(zelle()!.hasAttribute('data-fit-content')).toBe(false);

    act(() => root.unmount());
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    layout = { items: [{ ...KOPF, fillY: true }, LISTE] };
    await zeige(2);
    expect(zelle()!.hasAttribute('data-fit-content')).toBe(false);
  });
});
