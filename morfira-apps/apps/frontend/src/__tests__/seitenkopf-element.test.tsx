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
 * Element “Seitenkopf” (page header) (ADR 0482) — on the real `PageRenderer` with the real
 * element:
 *
 * - If it is at the top, the shell sets no page title; the page has exactly one first-level
 *   heading — its own. Type and position are those of the platform title (same classes).
 * - It renders the same in every appearance generation (new element, no existing data).
 * - Its grid row becomes `auto` (height from the content), its cell without `contain: size`; the grid
 *   names its gap (`--raster-abstand`). A page without it keeps its grid.
 * - Two buttons: the main action in the accent on the right, the second one subdued on the left; 44 px on tablet.
 *
 * jsdom has no layout — the pixels are measured in the browser (PR).
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const navigateMock = vi.fn();
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => navigateMock,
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
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');
const { SEITENTITEL_SCHRIFT, TEXT_KOPF_KLASSE } = await import('../features/shell/seitentitel.js');
const { KOPF_SPUR } = await import('@morfira/builder-shared');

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

const KOPF_KONFIG = {
  title: 'Wochenstart',
  description: 'Ihre Projekte und Fristen auf einen Blick.',
  primaryAction: { label: 'Zeit erfassen', type: 'navigate', url: '/arch/zeiten' },
  secondaryAction: { label: 'Termin anlegen', type: 'emit_event', eventName: 'termin_neu' },
};
const LISTE = el(2, 'table');

let elemente: PageElement[];
let items: LayoutItem[];
let meta: Partial<PageMeta>;
let fit: PageLayout['fit'] | undefined;

function antwort(): ApiPageResponse {
  return {
    page: { id: 7, slug: 'start', meta: { title: 'Start', pageType: 'standard', ...meta } },
    elements: elemente,
    layout: {
      version: 3,
      gridCols: 12,
      rowHeight: 60,
      gap: 8,
      items,
      ...(fit ? { fit } : {}),
    } as PageLayout,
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
  // Only the table is a stand-in; the page header is the real element from the registry.
  registerElement({
    type: 'table',
    component: (() => createElement('div', { 'data-probe-table': '' })) as never,
    label: 'Probe',
    category: 'data',
    defaultConfig: {},
    configScope: 'element.table',
  });
});

beforeEach(() => {
  elemente = [el(1, 'page-header', KOPF_KONFIG), LISTE];
  items = [
    { elementId: 1, x: 0, y: 0, w: 12, h: 1 },
    { elementId: 2, x: 0, y: 1, w: 12, h: 6 },
  ];
  meta = {};
  fit = undefined;
  navigateMock.mockReset();
  postMock.mockReset().mockResolvedValue({ data: { success: true, vars: {}, events: [] } });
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

async function zeige(generation: number | null, props: Record<string, unknown> = {}) {
  const seite = createElement(PageRenderer, { appId: 1, pageSlug: 'start', ...props });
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
const kopf = () => container.querySelector('[data-seitenkopf]') as HTMLElement | null;
const raster = () =>
  container.querySelector('[data-probe-table]')!.closest('[style*="display: grid"]') as HTMLElement;
const knoepfe = () => [...(kopf()?.querySelectorAll('button') ?? [])] as HTMLButtonElement[];

describe('Seitenkopf (ADR 0482)', () => {
  it('Generation 2: genau eine h1 — die des Seitenkopfs, kein Plattform-Titel darüber', async () => {
    await zeige(2);
    expect(kopf()).not.toBeNull();
    expect(ueberschriften()).toHaveLength(1);
    const h = ueberschriften()[0]!;
    expect(h.tagName).toBe('H1');
    expect(h.textContent).toBe('Wochenstart');
    expect(h.hasAttribute('data-seitentitel')).toBe(false);
    expect(kopf()!.querySelector('p')!.textContent).toBe(KOPF_KONFIG.description);
  });

  it('dieselbe Schrift wie der Plattform-Titel — ein Maß für beide Köpfe', async () => {
    await zeige(2);
    const kopfTitel = ueberschriften()[0]!;
    for (const klasse of SEITENTITEL_SCHRIFT.split(' '))
      expect(kopfTitel.classList).toContain(klasse);

    // Counterpart: the same page without a page header gets the platform title — with the same classes.
    act(() => root.unmount());
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    elemente = [LISTE];
    items = [{ elementId: 2, x: 0, y: 0, w: 12, h: 6 }];
    await zeige(2);
    const plattform = ueberschriften()[0]!;
    expect(plattform.getAttribute('data-seitentitel')).toBe('plattform');
    for (const klasse of SEITENTITEL_SCHRIFT.split(' '))
      expect(plattform.classList).toContain(klasse);
  });

  it('rendert in jeder Generation gleich — ohne, 1 und 2 liefern dasselbe Markup', async () => {
    const markup: string[] = [];
    for (const generation of [null, 1, 2]) {
      act(() => root.unmount());
      root = createRoot(container);
      queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      await zeige(generation);
      expect(ueberschriften()).toHaveLength(1);
      markup.push(kopf()!.outerHTML);
    }
    expect(markup[0]).toBe(markup[2]);
    expect(markup[1]).toBe(markup[2]);
  });

  it('leerer Titel: der Name der Seite', async () => {
    elemente = [el(1, 'page-header', { description: 'Nur Zweck.' }), LISTE];
    await zeige(2);
    expect(ueberschriften()[0]!.textContent).toBe('Start');
  });

  it('öffentliche Ansicht (`titelEbene: 2`): h2, wie der Plattform-Titel dort', async () => {
    await zeige(2, { titelEbene: 2 });
    expect(ueberschriften().map((h) => h.tagName)).toEqual(['H2']);
  });

  it('mit Sichtbarkeitsregel ist er kein Kopf — die Hülle setzt den Titel zusätzlich (ADR 0478)', async () => {
    elemente = [el(1, 'page-header', { ...KOPF_KONFIG, visibility: [] }), LISTE];
    await zeige(2);
    expect(ueberschriften()).toHaveLength(1);
    elemente = [
      el(1, 'page-header', {
        ...KOPF_KONFIG,
        visibility: [{ sourceRef: 'x', operator: 'empty', value: null }],
      }),
      LISTE,
    ];
    act(() => root.unmount());
    root = createRoot(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await zeige(2);
    expect(container.querySelector('[data-seitentitel="plattform"]')).not.toBeNull();
  });

  describe('Höhe aus dem Inhalt im Raster', () => {
    it('seine Zeile ist `auto`, seine Zelle ohne `contain: size`, das Raster nennt den Abstand', async () => {
      await zeige(2);
      const r = raster();
      expect(r.style.gridTemplateRows.startsWith(`${KOPF_SPUR} `)).toBe(true);
      expect(r.style.getPropertyValue('--raster-abstand')).toBe('8px');
      const zelle = kopf()!.closest('[data-fit-content]') as HTMLElement;
      expect(zelle).not.toBeNull();
      expect(zelle.className).not.toContain('[contain:size]');
      // Gap below: title gap minus grid gap — the same way as under the platform title.
      expect(kopf()!.className).toContain('--raster-abstand');
    });

    it('auch in Generation 1 — kein Loch unter dem Kopf, egal welche Optik', async () => {
      await zeige(1);
      expect(raster().style.gridTemplateRows.startsWith(`${KOPF_SPUR} `)).toBe(true);
    });

    it('auf einer Arbeitsfläche: Kopfzeile `auto`, die füllende Liste nimmt den Rest', async () => {
      fit = 'viewport';
      items = [
        { elementId: 1, x: 0, y: 0, w: 12, h: 1 },
        { elementId: 2, x: 0, y: 1, w: 12, h: 6, fillY: true },
      ];
      await zeige(2);
      const huelle = container.querySelector('[data-page-fit="viewport"]');
      expect(huelle).not.toBeNull();
      expect(raster().style.gridTemplateRows.startsWith(`${KOPF_SPUR} `)).toBe(true);
      expect(raster().style.gridTemplateRows).toContain('1fr');
      // No platform title next to it in the shell — only the grid.
      expect(ueberschriften()).toHaveLength(1);
    });

    it('eine Seite ohne Seitenkopf behält ihr Raster wörtlich (Generation 1)', async () => {
      elemente = [LISTE];
      items = [{ elementId: 2, x: 0, y: 0, w: 12, h: 6 }];
      await zeige(1);
      expect(raster().style.gridTemplateRows).toBe('');
      expect(raster().style.getPropertyValue('--raster-abstand')).toBe('');
    });
  });

  describe('Knöpfe', () => {
    it('zweite links zurückhaltend, Hauptaktion rechts im Akzent; am Tablet 44 px', async () => {
      await zeige(2);
      const [zweit, haupt] = knoepfe();
      expect(zweit!.textContent).toBe('Termin anlegen');
      expect(haupt!.textContent).toBe('Zeit erfassen');
      expect(haupt!.className).toContain('bg-[var(--app-accent,#2563eb)]');
      // Border at step 500 of the ramp — 3:1 against the page background in both styles (ADR 0488).
      expect(zweit!.className).toContain('border-[color:var(--content-subtle)]');
      expect(zweit!.className).not.toContain('bg-[var(--app-accent');
      for (const k of [zweit!, haupt!]) {
        expect(k.className).toContain('max-lg:min-h-11');
        expect(k.className).toContain('pointer-coarse:min-h-11');
        // Reachable by keyboard: real buttons, not locked.
        expect(k.type).toBe('button');
        expect(k.disabled).toBe(false);
      }
    });

    it('Klick: Verweis navigiert, Ereignis geht auf den Bus, Ablauf läuft über den Server', async () => {
      elemente = [
        el(1, 'page-header', {
          ...KOPF_KONFIG,
          secondaryAction: { label: 'Neu', type: 'run_action', actionId: 12 },
        }),
        LISTE,
      ];
      await zeige(2);
      const [zweit, haupt] = knoepfe();
      await act(async () => haupt!.click());
      expect(navigateMock).toHaveBeenCalledWith({ to: '/arch/zeiten' });
      await act(async () => zweit!.click());
      await ruhen();
      expect(postMock.mock.calls.some((c) => String(c[0]).includes('/actions/12/run'))).toBe(true);
    });

    it('ohne Ziel steht der Knopf gesperrt da, ohne Bezeichnung gar nicht', async () => {
      elemente = [
        el(1, 'page-header', {
          title: 'Kopf',
          primaryAction: { label: 'Ohne Ziel', type: 'navigate' },
          secondaryAction: { label: '', type: 'navigate', url: '/x' },
        }),
        LISTE,
      ];
      await zeige(2);
      expect(knoepfe()).toHaveLength(1);
      expect(knoepfe()[0]!.disabled).toBe(true);
    });

    it('ohne Aktionen kein Knopf-Bereich', async () => {
      elemente = [el(1, 'page-header', { title: 'Nur Titel' }), LISTE];
      await zeige(2);
      expect(knoepfe()).toHaveLength(0);
      expect(kopf()!.children).toHaveLength(1);
    });
  });

  describe('Text-Kopf im selben Maß (ab Generation 2)', () => {
    const TEXT_KOPF = el(3, 'text', {
      renderMode: 'markdown',
      content: '## Wochenstart\nIhre Projekte auf einen Blick.',
    });
    const textHuelle = () =>
      container.querySelector('[data-ref="e3"] .overflow-auto') as HTMLElement | null;

    beforeEach(() => {
      elemente = [TEXT_KOPF, LISTE];
      items = [
        { elementId: 3, x: 0, y: 0, w: 12, h: 2 },
        { elementId: 2, x: 0, y: 2, w: 12, h: 6 },
      ];
    });

    it('Generation 2: erste Überschrift im Maß des Seitentitels, Zeile nach Inhalt — kein Loch', async () => {
      await zeige(2);
      const huelle = textHuelle()!;
      for (const k of TEXT_KOPF_KLASSE.split(' ')) expect(huelle.classList).toContain(k);
      // Two grid rows, both occupied only by the header: both `auto`.
      expect(raster().style.gridTemplateRows.startsWith(`${KOPF_SPUR} ${KOPF_SPUR} `)).toBe(true);
      expect(raster().style.getPropertyValue('--raster-abstand')).toBe('8px');
      // The level stays as it was written (##), and no platform title is added.
      expect(huelle.querySelector('h2')!.textContent).toBe('Wochenstart');
      expect(container.querySelector('[data-seitentitel]')).toBeNull();
    });

    for (const generation of [null, 1]) {
      it(`${generation === null ? 'ohne Generation' : 'Generation 1'}: Klasse und Raster wörtlich wie bisher`, async () => {
        await zeige(generation);
        expect(textHuelle()!.className).toBe(
          'h-full overflow-auto text-sm text-gray-800 dark:text-gray-100 leading-relaxed'
        );
        expect(raster().style.gridTemplateRows).toBe('');
        expect(raster().style.getPropertyValue('--raster-abstand')).toBe('');
      });
    }

    it('ein Text ohne Überschrift oben ist kein Kopf — er bleibt, wie er war', async () => {
      elemente = [el(3, 'text', { renderMode: 'markdown', content: 'Nur ein Hinweis.' }), LISTE];
      await zeige(2);
      expect(textHuelle()!.className).not.toContain('first-child');
      expect(container.querySelector('[data-seitentitel="plattform"]')).not.toBeNull();
    });
  });
});
