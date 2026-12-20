import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  ApiPageResponse,
  LayoutItem,
  PageElement,
  PageLayout,
  PageMeta,
} from '@morfira/types';

/**
 * Page title from the platform (ADR 0478).
 *
 * On the real `PageRenderer`: Without a generation and with generation 1 the shell sets no title (E2);
 * with generation 2 and without a header exactly one; with a header no additional one; switched off, none.
 * On a filling page the title sits **inside** the flex shell before the grid — only that way does the
 * column subtract its height from the filling grid (ADR 0187). jsdom has no layout; the height itself was
 * measured in the browser (PR).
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

const el = (id: number, element_type: string, config: Record<string, unknown> = {}): PageElement =>
  ({
    id,
    app_id: 1,
    page_id: 7,
    element_type,
    ref_name: `e${id}`,
    config,
    data_source: null,
    sort_order: id,
    is_active: true,
  }) as unknown as PageElement;

const KOPF = el(1, 'text', { renderMode: 'markdown', content: '# Kunden im Überblick' });
const LISTE = el(2, 'table');

let elemente: PageElement[];
let items: LayoutItem[];
let meta: Partial<PageMeta>;
let fit: PageLayout['fit'] | undefined;

function antwort(): ApiPageResponse {
  return {
    page: { id: 7, slug: 'kunden', meta: { title: 'Kunden', pageType: 'standard', ...meta } },
    elements: elemente,
    layout: {
      version: 3,
      gridCols: 12,
      rowHeight: 40,
      gap: 8,
      items,
      ...(fit ? { fit } : {}),
    } as PageLayout,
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

let container: HTMLDivElement;
let root: Root;
let queryClient: QueryClient;

async function ruhen() {
  for (let i = 0; i < 20; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Stand-in: What is checked is the shell, not the text. The header stand-in deliberately renders
  // **no** heading — every `h1`/`h2` in the result comes from the shell.
  for (const type of ['text', 'table']) {
    registerElement({
      type,
      component: (() => createElement('div', { [`data-probe-${type}`]: '' })) as never,
      label: 'Probe',
      category: 'layout',
      defaultConfig: {},
      configScope: `element.${type}`,
    });
  }
});

beforeEach(() => {
  elemente = [LISTE];
  items = [{ elementId: 2, x: 0, y: 0, w: 12, h: 8 }];
  meta = {};
  fit = undefined;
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

async function zeige(generation: number | null, props: Record<string, unknown> = {}) {
  const seite = createElement(PageRenderer, { appId: 1, pageSlug: 'kunden', ...props });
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
  expect(container.querySelector('[data-probe-table]')).not.toBeNull();
}

const ueberschriften = () => [...container.querySelectorAll('h1, h2')];

describe('Seitentitel von der Plattform (ADR 0478)', () => {
  for (const generation of [null, 1]) {
    it(`${generation === null ? 'ohne Generation' : 'Generation 1'}: kein Titel, auch ohne Kopf`, async () => {
      await zeige(generation);
      expect(ueberschriften()).toHaveLength(0);
    });
  }

  it('Generation 1 mit ausdrücklicher Überschrift: wie bisher, mit der bisherigen Klasse', async () => {
    meta = { heading: 'Alle Kunden' };
    await zeige(1);
    expect(ueberschriften()).toHaveLength(1);
    const h = ueberschriften()[0]!;
    expect(h.tagName).toBe('H1');
    expect(h.textContent).toBe('Alle Kunden');
    expect(h.className).toBe('mb-4 text-xl font-semibold text-gray-900 dark:text-gray-100');
    expect(h.hasAttribute('data-seitentitel')).toBe(false);
  });

  it('Generation 2 ohne Kopf: genau ein Titel, als h1, über dem Raster', async () => {
    await zeige(2);
    expect(ueberschriften()).toHaveLength(1);
    const h = ueberschriften()[0]!;
    expect(h.tagName).toBe('H1');
    expect(h.textContent).toBe('Kunden');
    expect(h.getAttribute('data-seitentitel')).toBe('plattform');
    expect(h.className).toContain('--seitentitel-groesse');
    // Before the grid, not inside it.
    const raster = container
      .querySelector('[data-probe-table]')!
      .closest('[style*="display: grid"]')!;
    expect(raster.contains(h)).toBe(false);
    expect(h.compareDocumentPosition(raster) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Generation 2 mit Kopf (Text mit Überschrift oben): kein zusätzlicher Titel', async () => {
    elemente = [LISTE, KOPF];
    items = [
      { elementId: 2, x: 0, y: 2, w: 12, h: 8 },
      { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
    ];
    await zeige(2);
    expect(container.querySelector('[data-probe-text]')).not.toBeNull();
    expect(ueberschriften()).toHaveLength(0);
  });

  it('Generation 2, Kopf erst unter der Liste: der Titel kommt (Bildschirm-Reihenfolge)', async () => {
    elemente = [KOPF, LISTE];
    items = [
      { elementId: 1, x: 0, y: 8, w: 12, h: 2 },
      { elementId: 2, x: 0, y: 0, w: 12, h: 8 },
    ];
    await zeige(2);
    expect(ueberschriften()).toHaveLength(1);
  });

  it('Generation 2 abgeschaltet (`headingVisible: false`): kein Titel', async () => {
    meta = { headingVisible: false };
    await zeige(2);
    expect(ueberschriften()).toHaveLength(0);
  });

  it('Generation 2 im Rahmen, der den Titel schon trägt (`hideHeading`): kein Titel', async () => {
    await zeige(2, { hideHeading: true });
    expect(ueberschriften()).toHaveLength(0);
  });

  it('Generation 2 in der öffentlichen Ansicht (`titelEbene: 2`): h2, die h1 trägt dort der App-Name', async () => {
    await zeige(2, { titelEbene: 2 });
    expect(ueberschriften().map((h) => h.tagName)).toEqual(['H2']);
  });

  it('Generation 2 mit ausdrücklicher Überschrift und Kopf: die ausdrückliche bleibt (wie bisher)', async () => {
    elemente = [KOPF, LISTE];
    items = [
      { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
      { elementId: 2, x: 0, y: 2, w: 12, h: 8 },
    ];
    meta = { heading: 'Kundenstamm' };
    await zeige(2);
    expect(ueberschriften()).toHaveLength(1);
    expect(ueberschriften()[0]!.getAttribute('data-seitentitel')).toBe('ausdruecklich');
  });

  for (const art of ['scroll', 'viewport'] as const) {
    it(`Generation 2, füllende Seite (${art}): Titel in der Hülle vor dem Raster, das Raster füllt den Rest`, async () => {
      items = [{ elementId: 2, x: 0, y: 0, w: 12, h: 8, fillY: true }];
      if (art === 'viewport') fit = 'viewport';
      await zeige(2);
      const huelle = container.querySelector('[data-page-fit]') as HTMLElement | null;
      expect(huelle).not.toBeNull();
      expect(huelle!.getAttribute('data-page-fit')).toBe(art);
      expect(huelle!.className).toContain('flex-col');
      const [h] = ueberschriften();
      expect(h).toBeDefined();
      // The title is a child of the flex column — otherwise it would sit outside the measured size, and
      // the page would be too tall by its height (double scrolling, cut-off bottom edge).
      expect(h!.parentElement).toBe(huelle);
      const raster = container
        .querySelector('[data-probe-table]')!
        .closest('[style*="display: grid"]')!;
      expect(raster.parentElement).toBe(huelle);
      expect(raster.className).toContain('flex-1');
      expect([...huelle!.children].indexOf(h!)).toBeLessThan([...huelle!.children].indexOf(raster));
    });
  }
});
