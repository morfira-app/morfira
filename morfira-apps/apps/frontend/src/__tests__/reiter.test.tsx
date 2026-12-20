import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * Tabs (ADR 0483) — on the rendered element.
 *
 * Four promises: **Generation 1 and without a provider** renders literally as before (even with a set
 * counter); **from generation 2** counter, `tablist`/`tab`/`tabpanel`, arrow keys, no doubled
 * inner padding for a form and no second frame for a table; **selectable from outside** via
 * the address anchor — in every generation, but only with `urlKey`; and a link or button
 * **on the same page** selects the tab without bothering the router.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useParams: () => ({}),
}));
vi.mock('../lib/api-client.js', () => ({
  api: { get: vi.fn(() => new Promise(() => {})), post: vi.fn(), delete: vi.fn() },
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isFetching: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

const { default: TabsElement } = await import('../features/elements/tabs/TabsElement.js');
const { default: LinkElement } = await import('../features/elements/link/LinkElement.js');
const { default: ButtonElement } = await import('../features/elements/button/ButtonElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');
const { ReloadContext } = await import('../features/page-viewer/reload-context.js');
const { OptikGenerationBereich } = await import('../features/shell/optik-generation.js');
await import('../features/elements/registry.js');

const context = {
  params: {},
  page: { PAGE_ID: 1, PAGE_NAME: 'Test', PAGE_SLUG: 'test', elements: {} },
  user: { USERNAME: 'tester', DISPLAY_NAME: 'Tester', USER_ID: '1' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: {},
  flow: {},
} as unknown as ContextTree;

function el(
  id: number,
  element_type: string,
  config: Record<string, unknown>,
  data_source: unknown = null
): PageElement {
  return {
    id,
    app_id: 1,
    page_id: 1,
    element_type,
    ref_name: `e${id}`,
    config,
    data_source,
    sort_order: id,
    is_active: true,
  } as unknown as PageElement;
}

const QUELLE = { type: 'sql', query: 'SELECT 1' };
/** Three children: two lists with a source (3 and 0 rows), one text without. */
const KINDER = [
  el(11, 'text', { content: 'Fristen-Liste' }, QUELLE),
  el(12, 'text', { content: 'Mängel-Liste' }, QUELLE),
  el(13, 'text', { content: 'Hinweis ohne Quelle' }),
];
const ZEILEN: Record<number, unknown[]> = { 11: [{ a: 1 }, { a: 2 }, { a: 3 }], 12: [] };

const reiter = (extra: Record<string, unknown> = {}, tabs?: unknown[]) =>
  el(5, 'tabs', {
    tabs: tabs ?? [
      { label: 'Fristen', key: 'fristen', count: true, children: [11] },
      { label: 'Mängel', key: 'maengel', count: true, children: [12] },
      { label: 'Hinweis', children: [13] },
    ],
    ...extra,
  });

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (window as unknown as Record<string, unknown>)['__appHubPageElements'];
  window.history.replaceState(null, '', '/');
  navigate.mockClear();
});

interface Reload {
  initialData?: Record<number, unknown[]>;
  elementErrors?: Record<number, unknown>;
  truncated?: Record<number, number>;
}

/** `generation: null` — without a provider, like administration and every app before ADR 0474. */
async function render(
  generation: number | null,
  node: ReactNode,
  reload: Reload = {},
  kinder: PageElement[] = KINDER
) {
  (window as unknown as Record<string, unknown>)['__appHubPageElements'] = kinder;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const baum = createElement(PageContextProvider, {
    initialContext: context,
    children: createElement(ReloadContext.Provider, {
      value: {
        liveData: {},
        initialData: reload.initialData ?? ZEILEN,
        reloadingIds: new Set<number>(),
        elementErrors: (reload.elementErrors ?? {}) as never,
        truncated: reload.truncated ?? {},
        triggerReload: vi.fn(),
        triggerReloadMany: vi.fn(),
        reloadAll: vi.fn(),
      },
      children: node,
    }),
  });
  await act(async () => {
    root.render(
      generation === null
        ? baum
        : createElement(OptikGenerationBereich, { generation, children: baum })
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const props = (element: PageElement) => ({ element, initialData: [], appId: 1, pageId: 1 });
const knoepfe = () => [...container.querySelectorAll('button')];
const gewaehlt = () =>
  container.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? null;
const zaehler = () =>
  [...container.querySelectorAll('[data-reiter-zaehler]')].map((z) => z.textContent);
const inhalt = () => container.textContent ?? '';
/** Children are registered lazily (`lazy`) — until their content is there, a few ticks pass. */
const siehtInhalt = (text: string) => vi.waitFor(() => expect(inhalt()).toContain(text));

async function hashWechsel(hash: string) {
  await act(async () => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

describe('Reiter: Generation 1 und ohne Anbieter bleiben, wie sie waren', () => {
  for (const generation of [null, 1]) {
    const name = generation === null ? 'ohne Generation' : 'Generation 1';
    it(`${name}: alte Leiste, kein Zähler, keine Rollen — auch mit gesetztem count`, async () => {
      await render(generation, createElement(TabsElement, props(reiter())));
      expect(container.querySelector('[role="tablist"]')).toBeNull();
      expect(container.querySelector('[role="tabpanel"]')).toBeNull();
      expect(zaehler()).toEqual([]);
      const erster = knoepfe()[0]!;
      expect(erster.className).toContain('px-3 py-1.5 text-sm font-medium -mb-px border-b-2');
      expect(erster.textContent).toBe('Fristen');
      // Without `urlKey` a click writes nothing into the address.
      await act(async () => knoepfe()[1]!.click());
      await siehtInhalt('Mängel-Liste');
      expect(window.location.hash).toBe('');
    });
  }
});

describe('Reiter ab Generation 2', () => {
  it('Zähler: Zeilen des ersten Kindes mit Quelle, die Null wird gezeigt, ohne Quelle keiner', async () => {
    await render(2, createElement(TabsElement, props(reiter())));
    expect(zaehler()).toEqual(['3', '0']);
  });

  it('Zähler aus einem Wert der Seite (Vorlage)', async () => {
    const tabs = [{ label: 'Fristen', count: '${params.anzahl}', children: [11] }];
    const ctx = { ...context, params: { anzahl: '7' } } as unknown as ContextTree;
    (window as unknown as Record<string, unknown>)['__appHubPageElements'] = KINDER;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(OptikGenerationBereich, {
          generation: 2,
          children: createElement(PageContextProvider, {
            initialContext: ctx,
            children: createElement(ReloadContext.Provider, {
              value: {
                liveData: {},
                initialData: ZEILEN,
                reloadingIds: new Set<number>(),
                elementErrors: {},
                triggerReload: vi.fn(),
                triggerReloadMany: vi.fn(),
                reloadAll: vi.fn(),
              },
              children: createElement(TabsElement, props(reiter({}, tabs))),
            }),
          }),
        })
      );
    });
    expect(zaehler()).toEqual(['7']);
  });

  it('kein Zähler, solange die Zeilen fehlen oder die Quelle scheiterte; gekappt mit „+“', async () => {
    await render(2, createElement(TabsElement, props(reiter())), {
      initialData: { 12: [] },
      elementErrors: {},
    });
    expect(zaehler()).toEqual(['0']);
    act(() => root.unmount());
    container.remove();
    await render(2, createElement(TabsElement, props(reiter())), {
      elementErrors: { 11: { kind: 'failed' } },
      truncated: { 12: 1000 },
    });
    expect(zaehler()).toEqual(['0+']);
  });

  it('Rollen der WAI-ARIA-Praktiken, Pfeiltasten, Pos1 und Ende wechseln den Reiter', async () => {
    await render(2, createElement(TabsElement, props(reiter())));
    const leiste = container.querySelector('[role="tablist"]')!;
    const tabs = [...leiste.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    const fach = container.querySelector('[role="tabpanel"]')!;
    expect(fach.getAttribute('aria-labelledby')).toBe(tabs[0]!.id);
    expect(tabs[0]!.getAttribute('aria-controls')).toBe(fach.id);
    // Hit area: 40 px on desktop, 44 px on tablet and with the finger.
    expect(tabs[0]!.className).toContain('min-h-10');
    expect(tabs[0]!.className).toContain('max-lg:min-h-11');
    expect(tabs[0]!.className).toContain('pointer-coarse:min-h-11');
    expect(tabs[0]!.className).toContain('whitespace-nowrap');

    const taste = async (key: string) =>
      act(async () => {
        (document.activeElement as HTMLElement).dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true })
        );
      });
    tabs[0]!.focus();
    await taste('ArrowRight');
    expect(gewaehlt()).toBe('Mängel0');
    expect(document.activeElement?.textContent).toBe('Mängel0');
    await taste('End');
    expect(gewaehlt()).toBe('Hinweis');
    await taste('ArrowRight');
    expect(gewaehlt()).toBe('Fristen3');
    await taste('ArrowLeft');
    expect(gewaehlt()).toBe('Hinweis');
    await taste('Home');
    expect(gewaehlt()).toBe('Fristen3');
  });

  it('die Leiste scrollt quer statt umzubrechen', async () => {
    await render(2, createElement(TabsElement, props(reiter())));
    const leiste = container.querySelector('[role="tablist"]')!;
    expect(leiste.className).toContain('overflow-x-auto');
    expect(leiste.className).not.toContain('flex-wrap');
  });
});

describe('Reiter von außen wählen (`urlKey`, in jeder Generation)', () => {
  for (const generation of [null, 2]) {
    const name = generation === null ? 'ohne Generation' : 'Generation 2';
    it(`${name}: Anker beim Laden, Anker-Wechsel, Klick schreibt ohne Verlaufseintrag`, async () => {
      window.history.replaceState(null, '', '/app/start#reiter=maengel');
      await render(generation, createElement(TabsElement, props(reiter({ urlKey: 'reiter' }))));
      expect(inhalt()).toContain('Mängel-Liste');

      await hashWechsel('reiter=3');
      expect(inhalt()).toContain('Hinweis ohne Quelle');
      // Unknown value: The tab stays put.
      await hashWechsel('reiter=gibtsnicht');
      expect(inhalt()).toContain('Hinweis ohne Quelle');

      const laenge = window.history.length;
      await act(async () => knoepfe()[0]!.click());
      expect(inhalt()).toContain('Fristen-Liste');
      expect(window.location.hash).toBe('#reiter=fristen');
      expect(window.history.length).toBe(laenge);
    });
  }

  it('fremde Paare im Anker bleiben stehen', async () => {
    window.history.replaceState(null, '', '/app/start#tage=7');
    await render(2, createElement(TabsElement, props(reiter({ urlKey: 'reiter' }))));
    await act(async () => knoepfe()[1]!.click());
    expect(window.location.hash).toBe('#tage=7&reiter=maengel');
  });

  it('ohne `urlKey` folgt der Reiter keinem Anker', async () => {
    window.history.replaceState(null, '', '/app/start#reiter=maengel');
    await render(2, createElement(TabsElement, props(reiter())));
    expect(inhalt()).toContain('Fristen-Liste');
    await hashWechsel('reiter=3');
    expect(inhalt()).toContain('Fristen-Liste');
  });

  it('ein Verweis und ein Knopf auf derselben Seite wählen den Reiter — ohne Router', async () => {
    await render(
      2,
      createElement('div', null, [
        createElement(LinkElement, {
          key: 'l',
          ...props(el(6, 'link', { label: 'Mängel ansehen', url: '#reiter=maengel' })),
        }),
        createElement(ButtonElement, {
          key: 'b',
          ...props(
            el(7, 'button', {
              label: 'Hinweis zeigen',
              action: { type: 'navigate', url: '#reiter=3' },
            })
          ),
        }),
        createElement(TabsElement, { key: 't', ...props(reiter({ urlKey: 'reiter' })) }),
      ])
    );
    expect(inhalt()).toContain('Fristen-Liste');

    const verweis = container.querySelector('a')!;
    expect(verweis.getAttribute('href')).toBe('#reiter=maengel');
    await act(async () => verweis.click());
    // jsdom reports the anchor change in a tick of its own.
    await vi.waitFor(() => expect(window.location.hash).toBe('#reiter=maengel'));
    await siehtInhalt('Mängel-Liste');

    const knopf = knoepfe().find((k) => k.textContent === 'Hinweis zeigen')!;
    await act(async () => knopf.click());
    await vi.waitFor(() => expect(window.location.hash).toBe('#reiter=3'));
    await siehtInhalt('Hinweis ohne Quelle');
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('Reiter ab Generation 2: kein doppelter Innenabstand, kein Rahmen in der Karte', () => {
  const FORM = el(21, 'record-form', { title: 'Zeit buchen', collection: 'zeiten', fields: [] });
  const TABELLE = el(22, 'table', {
    title: 'Liste',
    columns: [{ field: 'name', title: 'Name' }],
    options: { look: 'card' },
  });

  // The tab's children load their components deferred (lazy) — under load (parallel gate)
  // that took longer than the 1 s that `vi.waitFor` waits without an argument, and the test fell over without
  // anything having changed in the behavior.
  const PROBE_ZEIT = { timeout: 8000, interval: 25 };

  async function mitKindern(generation: number, reiterIndex = 0) {
    await render(
      generation,
      createElement(
        TabsElement,
        props(
          reiter({}, [
            { label: 'Formular', children: [21] },
            { label: 'Liste', children: [22] },
          ])
        )
      ),
      {},
      [FORM, TABELLE]
    );
    if (reiterIndex > 0) await act(async () => knoepfe()[reiterIndex]!.click());
  }
  const formular = () =>
    vi.waitFor(() => {
      const f = container.querySelector('[data-testid="record-form"]');
      expect(f).not.toBeNull();
      return f as HTMLElement;
    }, PROBE_ZEIT);
  const tabelle = () =>
    vi.waitFor(() => {
      const t = container.querySelector('[data-table-bar="top"]');
      expect(t).not.toBeNull();
      return t as HTMLElement;
    }, PROBE_ZEIT);

  it('Generation 2: das Formular im Reiter rückt nicht noch einmal ein', async () => {
    await mitKindern(2);
    const f = await formular();
    // Since ADR 0485 the form carries the spacing in its parts (header, field area, bar): in the
    // tab only room for the focus ring, nowhere the 16 px of its own card.
    expect(f.className).not.toMatch(/(^|\s)p-4(\s|$)/);
    const teile = [...f.children].map((c) => c.className);
    expect(teile.length).toBeGreaterThan(0);
    for (const k of teile) {
      expect(k).toContain('px-0.5');
      expect(k).not.toContain('px-4');
    }
  });

  it('Generation 1: das Formular behält seinen Innenabstand', async () => {
    await mitKindern(1);
    expect((await formular()).className).toContain('p-4');
  });

  it('Generation 2: eine Tabelle mit der Optik `card` bekommt im Reiter keinen zweiten Rahmen', async () => {
    await mitKindern(2, 1);
    await tabelle();
    expect(container.querySelector('[class*="table-radius:0.75rem"]')).toBeNull();
    act(() => root.unmount());
    container.remove();
    await mitKindern(1, 1);
    await tabelle();
    expect(container.querySelector('[class*="table-radius:0.75rem"]')).not.toBeNull();
  });
});

describe('Reiter-Zähler mit Ton (ADR 0484)', () => {
  const mitTon = () =>
    reiter({}, [
      { label: 'Fristen', key: 'fristen', count: true, countTone: 'kritisch', children: [11] },
      { label: 'Mängel', key: 'maengel', count: true, countTone: 'warnung', children: [12] },
    ]);

  it('Generation 2: ein Zähler über 0 trägt die Ton-Plakette, die Null bleibt neutral', async () => {
    await render(2, createElement(TabsElement, props(mitTon())));
    const [drei, null_] = [...container.querySelectorAll<HTMLElement>('[data-reiter-zaehler]')];
    expect(drei!.getAttribute('data-ton')).toBe('kritisch');
    expect(drei!.className).toContain('var(--ton-kritisch-schrift)');
    expect(drei!.className).toContain('color-mix(in_oklab,var(--ton-kritisch)_14%');
    // The tone is also text — for screen readers, not just color.
    expect(drei!.textContent).toContain('elements.kachel.ton.kritisch');
    expect(null_!.getAttribute('data-ton')).toBeNull();
    expect(null_!.className).toContain('bg-surface-muted');
    expect(null_!.textContent).toBe('0');
  });

  it('ohne countTone: neutrale Plakette wie in ADR 0483', async () => {
    await render(2, createElement(TabsElement, props(reiter())));
    for (const z of container.querySelectorAll<HTMLElement>('[data-reiter-zaehler]')) {
      expect(z.getAttribute('data-ton')).toBeNull();
      expect(z.className).toContain('bg-surface-muted text-content-muted');
    }
  });

  it('Generation 1: auch mit countTone kein Zähler', async () => {
    await render(1, createElement(TabsElement, props(mitTon())));
    expect(zaehler()).toEqual([]);
  });
});
