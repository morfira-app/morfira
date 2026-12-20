import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
  Outlet,
} from '@tanstack/react-router';

/**
 * **The mixed entry — the mixing test** (ADR 0461). Today no page of a built-in part stands in
 * an entry of the apps; the moves follow
 * in phases 2 and 4. So that the mechanics hold up then, this test plays through the move from phase 4:
 * the outline is replaced so that the Core's state (`betrieb`) stands as tab `core-zustand`
 * under “Betrieb”. What is secured:
 *
 * - **All readers follow the location** — counterpart jump, path in the sentence, redirect `/core-console/…`,
 *   tab alias.
 * - **The old address** `ai-operations?tab=betrieb` redirects to `operations?tab=core-zustand`, with
 *   the page's parameters, with `replace` — Back leads behind it, not into a loop.
 * - **Tabs of the apps and pages of the bundle in one bar:** every tab with its rule
 *   (`?run=` does not wander into the page), every one with its hint (if the built-in part is missing, the
 *   sentence hits only its tab).
 */

vi.mock('@morfira/zod-schemas', async (importOriginal) => {
  const echt = await importOriginal<typeof import('@morfira/zod-schemas')>();
  const umgezogen = { eintrag: 'operations', reiter: 'core-zustand' };
  const orte = echt.BESTANDTEIL_SEITEN_ORTE.filter((o) => o.seite !== 'betrieb').concat([
    { bestandteil: 'core-verwaltung', seite: 'betrieb', ...umgezogen },
  ]);
  const ort = (b: string, s: string) => orte.find((o) => o.bestandteil === b && o.seite === s);
  return {
    ...echt,
    BESTANDTEIL_SEITEN_ORTE: orte,
    BESTANDTEIL_REITER_IN_EINTRAEGEN: orte.filter((o) => o.eintrag === 'operations'),
    bestandteilSeitenOrt: ort,
    bestandteilOrteDesEintrags: (e: string) => orte.filter((o) => o.eintrag === e),
    bestandteilSeitenAdresse: (b: string, s: string) => {
      const o = ort(b, s);
      return o ? `/admin-global/${o.eintrag}?tab=${o.reiter}` : null;
    },
  };
});

let antworten: Record<string, unknown> = {};
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class extends Error {},
  api: {
    get: vi.fn(async (pfad: string) => {
      const a = antworten[pfad];
      if (a === undefined) throw new Error(`unerwartet: ${pfad}`);
      return a;
    }),
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
const gerendert: Array<Record<string, unknown>> = [];
vi.mock('../features/page-viewer/PageRenderer.js', () => ({
  PageRenderer: (props: Record<string, unknown>) => {
    gerendert.push(props);
    return createElement('p', { 'data-testid': 'inhalt' }, `seite:${String(props['pageSlug'])}`);
  },
}));

const { default: AdminTabs } = await import('../features/admin/AdminTabs.js');
const { bestandteilReiterTab } = await import('../features/verwaltung/BestandteilReiter.js');
const { reiterAlias } = await import('../features/verwaltung/reiter-aliasse.js');
const { kiZiel } = await import('../features/verwaltung/gegenstuecke.js');
const { useKiWeg } = await import('../features/verwaltung/GegenstueckVerweis.js');
const { coreConsoleZiel } = await import('../features/verwaltung/weiterleitungen.js');
const { bestandteilOrteDesEintrags, bestandteilSeitenOrt } = await import('@morfira/zod-schemas');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const BESTANDTEIL_DA = {
  data: [
    {
      schluessel: 'core-verwaltung',
      app: { id: 186, slug: 'core-console', name: 'KI-Verwaltung', isActive: true },
      abgleich: null,
    },
  ],
};

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeEach(() => {
  gerendert.length = 0;
  antworten = { '/api/admin/bestandteile': BESTANDTEIL_DA };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

function Pruefung() {
  return createElement('p', { 'data-testid': 'inhalt' }, 'check');
}

/** “Betrieb” as a mixed entry: a tab of the apps, next to it the moved page of the Core. */
function Betrieb() {
  const ort = bestandteilSeitenOrt('core-verwaltung', 'betrieb')!;
  return createElement(AdminTabs, {
    bereich: 'operations',
    tabs: [
      { key: 'check', label: 'Check', Component: Pruefung, parameter: [] },
      bestandteilReiterTab(ort, 'Zustand des Core'),
    ],
  });
}

/** “KI-Betrieb” without the moved page — like `BestandteilEintragSeite` from the outline. */
function KiBetrieb() {
  return createElement(AdminTabs, {
    bereich: 'ai-operations',
    tabs: bestandteilOrteDesEintrags('ai-operations').map((o) => bestandteilReiterTab(o, o.seite)),
  });
}

async function zeige(...eintraege: string[]) {
  const rootRoute = createRootRoute({ component: Outlet });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path: '/start', component: () => null }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/admin-global/operations',
        component: Betrieb,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/admin-global/ai-operations',
        component: KiBetrieb,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: eintraege }),
  });
  const el = document.createElement('div');
  document.body.appendChild(el);
  container = el;
  const r = createRoot(el);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(RouterProvider, { router: router as never })
      ) as ReactElement
    );
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((res) => setTimeout(res, 5));
    });
  }
  return router;
}

const $ = (sel: string) => container!.querySelector(sel);
const klick = async (key: string) =>
  act(async () => {
    ($(`[data-testid="admin-tab-${key}"]`) as HTMLButtonElement).click();
  });

describe('Alle Leser folgen dem Ort aus der Gliederung', () => {
  it('Gegenstück-Sprung, Weg im Satz, alte Adresse /core-console, Alias', () => {
    expect(kiZiel('betrieb')).toEqual({ to: '/admin-global/operations', tab: 'core-zustand' });
    expect(coreConsoleZiel('betrieb', '?x=1')).toBe(
      '/admin-global/operations?tab=core-zustand&x=1'
    );
    expect(reiterAlias('ai-operations', 'betrieb')).toEqual({
      eintrag: 'operations',
      tab: 'core-zustand',
    });
    // The path begins with the level of the entry — “Ganze Instanz › Betrieb › …”, not “KI & Wissen”.
    let weg = '';
    function Weg() {
      weg = useKiWeg()('betrieb');
      return null;
    }
    const el = document.createElement('div');
    const r = createRoot(el);
    act(() => r.render(createElement(Weg)));
    act(() => r.unmount());
    expect(weg).toBe(
      'verwaltung.ganzeInstanz › nav.groupOperations › verwaltung.gegenstueck.seite.betrieb'
    );
  });
});

describe('Die alte Adresse leitet auf den neuen Ort um (Reiter-Alias)', () => {
  it('ai-operations?tab=betrieb → operations?tab=core-zustand, mit Parametern, replace, Zurück ohne Schleife', async () => {
    const router = await zeige('/start', '/admin-global/ai-operations?tab=betrieb&edit_id=3');
    expect(router.state.location.pathname).toBe('/admin-global/operations');
    expect(router.state.location.search).toEqual({ tab: 'core-zustand', edit_id: 3 });
    expect($('[data-testid="inhalt"]')?.textContent).toBe('seite:betrieb');
    expect(gerendert.at(-1)).toMatchObject({ appId: 186, pageSlug: 'betrieb', hideHeading: true });
    // The old page never rendered — no intermediate picture of the overview.
    expect(gerendert.map((g) => g['pageSlug'])).not.toContain('dashboard');
    expect(router.history.length).toBe(2);
    await act(async () => {
      router.history.back();
    });
    for (let i = 0; i < 3; i++) await act(async () => {});
    expect(router.state.location.pathname).toBe('/start');
  });

  it('ein unbekannter Reiter im KI-Eintrag fällt weiter auf den ersten, ohne Weiterleitung', async () => {
    const router = await zeige('/admin-global/ai-operations?tab=gibtsnicht');
    expect(router.state.location.pathname).toBe('/admin-global/ai-operations');
    expect(gerendert.at(-1)?.['pageSlug']).toBe('dashboard');
  });
});

describe('Ein Eintrag, zwei Welten: Regel und Hinweis je Reiter', () => {
  it('Reiter der Apps und Seite des Bündels nebeneinander; `?run=` wandert nicht in die Seite', async () => {
    const router = await zeige('/admin-global/operations?tab=check&run=action:7');
    expect($('[data-testid="inhalt"]')?.textContent).toBe('check');
    await klick('core-zustand');
    expect(router.state.location.search).toEqual({ tab: 'core-zustand' });
    // The tab resolves its app only now — one query, then the page.
    for (let i = 0; i < 10 && gerendert.length === 0; i++) {
      await act(async () => {
        await new Promise((res) => setTimeout(res, 5));
      });
    }
    expect(gerendert.at(-1)).toMatchObject({ pageSlug: 'betrieb', params: {} });
    await klick('check');
    expect(router.state.location.search).toEqual({ tab: 'check' });
  });

  it('fehlt der Bestandteil, trifft der Satz nur seinen Reiter — der Reiter der Apps bleibt benutzbar', async () => {
    antworten['/api/admin/bestandteile'] = {
      data: [{ schluessel: 'core-verwaltung', app: null, abgleich: null }],
    };
    await zeige('/admin-global/operations?tab=core-zustand');
    const hinweis = $('[data-testid="bestandteil-reiter-hinweis"]');
    expect(hinweis?.textContent).toContain('verwaltung.ki.fehlt');
    expect(gerendert).toHaveLength(0);
    // The bar stands, and the apps' tab renders.
    await klick('check');
    expect($('[data-testid="inhalt"]')?.textContent).toBe('check');
    expect($('[data-testid="bestandteil-reiter-hinweis"]')).toBeNull();
  });
});
