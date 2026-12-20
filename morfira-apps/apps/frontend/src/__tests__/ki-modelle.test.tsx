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
  useSearch,
} from '@tanstack/react-router';

/**
 * **KI & Wissen › KI-Modelle** (ADR 0462) — rendered with a real
 * router and query cache; the apps' tabs and the `PageRenderer` are stand-ins. Secured here:
 *
 * - **One entry, both worlds:** connections and prices of the apps next to models in the core, assistants
 *   and playground — in this order, the bundle's pages with their title and a sentence on what
 *   they are here (“Ein Assistent … kein Modell” — an assistant … not a model).
 * - **The overview in the header** counts both worlds from existing endpoints; if the core does not
 *   answer, a calm sentence takes its place, and the apps part stays.
 * - **Old addresses arrive:** `ai-models?tab=budgets` → “Betrieb › Budgets im Core”,
 *   `ai-agents?tab=setups` → “KI-Modelle › Assistenten”, `connections?tab=llm` → “KI-Modelle ›
 *   Verbindungen” — with `replace`, Back leads behind the old address. The level “Diese App” keeps
 *   its tab “KI-Modelle”.
 * - **If the core administration is missing,** its notice only affects its tabs.
 */

let antworten: Record<string, unknown> = {};
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class extends Error {},
  api: {
    get: vi.fn(async (pfad: string) => {
      const a = antworten[pfad];
      if (a instanceof Error) throw a;
      if (a === undefined) throw new Error(`unerwartet: ${pfad}`);
      return a;
    }),
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o?.['count'] !== undefined ? `${key}:${String(o['count'])}` : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
const gerendert: Array<Record<string, unknown>> = [];
vi.mock('../features/page-viewer/PageRenderer.js', () => ({
  PageRenderer: (props: Record<string, unknown>) => {
    gerendert.push(props);
    return createElement('p', { 'data-testid': 'inhalt' }, `seite:${String(props['pageSlug'])}`);
  },
}));
const attrappe = (name: string) => () => createElement('p', { 'data-testid': 'inhalt' }, name);
vi.mock('../features/admin/AdminLlm.js', () => ({ default: attrappe('verbindungen') }));
vi.mock('../features/admin/AdminKiPreise.js', () => ({ default: attrappe('preise') }));
vi.mock('../features/admin/AdminLlmFreigaben.js', () => ({ default: attrappe('freigaben') }));
vi.mock('../features/admin/AdminAppKi.js', () => ({ default: attrappe('app-ki') }));
vi.mock('../features/admin/AdminDataSources.js', () => ({ default: attrappe('datenquellen') }));
vi.mock('../features/admin/AdminIntake.js', () => ({ AdminIntake: attrappe('eingang') }));
vi.mock('../features/admin/AdminSecrets.js', () => ({ AdminSecrets: attrappe('geheimnisse') }));
vi.mock('../features/admin/AdminMcpClients.js', () => ({ AdminMcpClients: attrappe('mcp') }));
vi.mock('../features/shared/use-bestandteil.js', () => ({ useBestandteil: () => null }));

const { default: AdminKiModellePage } = await import('../features/admin/AdminKiModellePage.js');
const { default: AdminConnectionsPage } = await import('../features/admin/AdminConnectionsPage.js');
const { bestandteilEintragRouten } = await import('../features/verwaltung/bestandteil-routen.js');
const { kopfTeile, standardText } = await import('../features/admin/KiModelleKopf.js');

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
const NAV = {
  data: [
    ['models', 'Modelle im Core'],
    ['setups', 'Assistenten'],
    ['playground', 'Playground'],
    ['agents', 'Agenten'],
    ['skills', 'Agenten-Skills'],
  ].map(([slug, title]) => ({ slug, meta: { title } })),
};
const VERBINDUNGEN = {
  data: {
    connections: [
      { slug: 'anthropic-api', config: { defaultModel: 'claude-sonnet-5-5' } },
      { slug: 'openrouter', config: {} },
      { slug: 'ollama-lokal', config: {} },
      { slug: 'env', config: { defaultModel: 'gpt-4o-mini' } },
    ],
    defaultSlug: 'anthropic-api',
  },
};
const CORE_OK = {
  data: {
    kind: 'ok',
    connection: 'env',
    models: [
      {
        name: 'gpt-4o-mini',
        dataLocation: 'external',
        dataLocationSource: 'derived',
        piiAction: 'pseudonymize',
        fileAction: 'block',
      },
    ],
    setups: [{ slug: 'wissen-fragen' }, { slug: 'rat-der-stimmen' }],
  },
};

function grundAntworten(): Record<string, unknown> {
  return {
    '/api/admin/bestandteile': BESTANDTEIL_DA,
    '/api/apps/186/nav': NAV,
    '/api/apps': { data: [] },
    '/api/admin/global/llm-connections': VERBINDUNGEN,
    '/api/admin/ai/default-model': { data: { model: null, models: [] } },
    '/api/admin/operations/ai-usage/core-privacy': CORE_OK,
  };
}

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeEach(() => {
  gerendert.length = 0;
  antworten = grundAntworten();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

/** “Betrieb” (operations) as a stand-in: it only shows which tab the address names. */
function Betrieb() {
  const s = useSearch({ strict: false }) as { tab?: string };
  return createElement('p', { 'data-testid': 'inhalt' }, `betrieb:${s.tab ?? ''}`);
}

async function zeige(...eintraege: string[]) {
  const rootRoute = createRootRoute({ component: Outlet });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path: '/start', component: () => null }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/admin-global/ai-models',
        component: AdminKiModellePage,
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/admin-global/connections',
        component: () => createElement(AdminConnectionsPage, { global: true }),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/$appSlug/admin/integrations',
        component: () => createElement(AdminConnectionsPage),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/admin-global/operations',
        component: Betrieb,
      }),
      ...bestandteilEintragRouten(rootRoute),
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
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise((res) => setTimeout(res, 5));
    });
  }
  return router;
}

const $ = (sel: string) => container!.querySelector(sel);
const $$ = (sel: string) => [...container!.querySelectorAll(sel)];
const inhalt = () => $('[data-testid="inhalt"]')?.textContent;
const reiter = () =>
  $$('[role="tab"]').map((t) => [
    t.getAttribute('data-testid')!.replace('admin-tab-', ''),
    t.textContent,
  ]);
const klick = async (key: string) => {
  await act(async () => {
    ($(`[data-testid="admin-tab-${key}"]`) as HTMLButtonElement).click();
  });
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((res) => setTimeout(res, 5));
    });
  }
};

describe('Ein Eintrag, beide Welten (ADR 0462)', () => {
  it('Reiter der Apps und Seiten des Bündels in einer Leiste, Verbindungen zuerst', async () => {
    await zeige('/admin-global/ai-models');
    expect($$('h1').map((h) => h.textContent)).toEqual(['verwaltung.ki.ai-models.titel']);
    expect(reiter()).toEqual([
      ['connections', 'kiModelle.reiter.connections'],
      // The grants to apps — since ADR 0468 a matrix of the instance, next to the connections.
      ['grants', 'kiModelle.reiter.grants'],
      ['models', 'Modelle im Core'],
      ['setups', 'Assistenten'],
      ['prices', 'kiModelle.reiter.prices'],
      ['playground', 'Playground'],
    ]);
    expect(inhalt()).toBe('verbindungen');
  });

  it('eine Seite des Bündels: ein Satz, was sie hier ist, darunter die Seite ohne fremde Parameter', async () => {
    const router = await zeige('/admin-global/ai-models?tab=prices&x=1');
    expect(inhalt()).toBe('preise');
    await klick('setups');
    expect(router.state.location.search).toEqual({ tab: 'setups' });
    expect($('[data-testid="ki-modelle-satz"]')?.textContent).toBe('kiModelle.satz.setups');
    expect(gerendert.at(-1)).toMatchObject({
      appId: 186,
      pageSlug: 'setups',
      params: {},
      hideHeading: true,
    });
  });

  it('die Übersicht im Kopf zählt beide Welten', async () => {
    antworten['/api/admin/ai/default-model'] = {
      data: { model: '@anthropic-api/claude-sonnet-5-5', models: [] },
    };
    await zeige('/admin-global/ai-models');
    const kopf = $('[data-testid="verwaltung-rahmen"] [data-testid="ki-modelle-kopf"]');
    expect([...kopf!.querySelectorAll('[data-teil]')].map((t) => t.textContent)).toEqual([
      'kiModelle.kopf.verbindungen:4·',
      'kiModelle.kopf.modelle:1 (kiModelle.kopf.ausserHaus:1)·',
      'kiModelle.kopf.assistenten:2·',
      'kiModelle.kopf.standard',
    ]);
    expect(kopf!.querySelector('[role="status"]')).toBeNull();
  });

  it('der Trennpunkt schließt einen Teil ab und fehlt schmal — nie am Zeilenanfang (ADR 0463)', async () => {
    await zeige('/admin-global/ai-models');
    const kopf = $('[data-testid="ki-modelle-kopf"]')!;
    expect(kopf.tagName).toBe('UL');
    // Narrow: stacked, side by side only from `sm`.
    expect(kopf.className).toMatch(/(^| )flex-col( |$)/);
    expect(kopf.className).toContain('sm:flex-row');
    const teile = [...kopf.querySelectorAll('li[data-teil]')];
    expect(teile.length).toBeGreaterThan(1);
    for (const [i, teil] of teile.entries()) {
      const trenner = teil.querySelector('[data-trenner]');
      // No part begins with the dot; every one except the last ends with it.
      expect(teil.firstElementChild?.hasAttribute('data-trenner')).toBe(false);
      if (i < teile.length - 1) {
        expect(teil.lastElementChild).toBe(trenner);
        expect(trenner!.className).toContain('hidden');
        expect(trenner!.className).toContain('sm:inline');
      } else {
        expect(trenner).toBeNull();
      }
    }
  });

  it('antwortet der Core nicht: ein ruhiger Satz statt der Zählung — der Apps-Teil bleibt', async () => {
    antworten['/api/admin/operations/ai-usage/core-privacy'] = {
      data: { kind: 'unreachable', connection: 'env', reason: 'fetch failed' },
    };
    await zeige('/admin-global/ai-models');
    const kopf = $('[data-testid="ki-modelle-kopf"]')!;
    expect(kopf.querySelector('[role="status"]')?.textContent).toBe(
      'kiModelle.kopf.coreNichtErreichbar'
    );
    expect(kopf.textContent).toContain('kiModelle.kopf.verbindungen:4');
    expect(kopf.textContent).not.toContain('kiModelle.kopf.modelle');
    expect(inhalt()).toBe('verbindungen');
  });

  it('fehlt die Core-Verwaltung, trifft ihr Hinweis nur ihre Reiter', async () => {
    antworten['/api/admin/bestandteile'] = {
      data: [{ schluessel: 'core-verwaltung', app: null, abgleich: null }],
    };
    await zeige('/admin-global/ai-models?tab=models');
    expect($('[data-testid="bestandteil-reiter-hinweis"]')?.textContent).toContain(
      'verwaltung.ki.fehlt'
    );
    expect(gerendert).toHaveLength(0);
    await klick('connections');
    expect(inhalt()).toBe('verbindungen');
    expect($('[data-testid="bestandteil-reiter-hinweis"]')).toBeNull();
  });
});

describe('Alte Adressen kommen an (ADR 0462)', () => {
  it('ai-models?tab=budgets → Betrieb › Budgets im Core, mit Parametern, replace, Zurück ohne Schleife', async () => {
    const router = await zeige('/start', '/admin-global/ai-models?tab=budgets&x=1');
    expect(router.state.location.pathname).toBe('/admin-global/operations');
    expect(router.state.location.search).toEqual({ tab: 'core-budgets', x: 1 });
    expect(inhalt()).toBe('betrieb:core-budgets');
    expect(router.history.length).toBe(2);
    await act(async () => {
      router.history.back();
    });
    for (let i = 0; i < 3; i++) await act(async () => {});
    expect(router.state.location.pathname).toBe('/start');
  });

  it('ai-agents?tab=setups → KI-Modelle › Assistenten', async () => {
    const router = await zeige('/start', '/admin-global/ai-agents?tab=setups');
    expect(router.state.location.pathname).toBe('/admin-global/ai-models');
    expect(router.state.location.search).toEqual({ tab: 'setups' });
    expect(gerendert.at(-1)?.['pageSlug']).toBe('setups');
    expect(gerendert.map((g) => g['pageSlug'])).not.toContain('agents');
    expect(router.history.length).toBe(2);
  });

  it('ai-models?tab=models und ?tab=playground bleiben, wo sie sind', async () => {
    const router = await zeige('/admin-global/ai-models?tab=playground');
    expect(router.state.location.search).toEqual({ tab: 'playground' });
    expect(gerendert.at(-1)?.['pageSlug']).toBe('playground');
  });

  it('Verbindungen › KI-Modelle der Instanz → KI-Modelle › Verbindungen', async () => {
    const router = await zeige('/start', '/admin-global/connections?tab=llm');
    expect(router.state.location.pathname).toBe('/admin-global/ai-models');
    expect(router.state.location.search).toEqual({ tab: 'connections' });
    expect(inhalt()).toBe('verbindungen');
    expect(router.history.length).toBe(2);
  });

  it('„Verbindungen“ der Instanz ohne den Reiter, „Diese App“ behält ihn', async () => {
    await zeige('/admin-global/connections');
    expect(reiter().map(([k]) => k)).toEqual(['data-sources', 'secrets']);
    act(() => root?.unmount());
    container?.remove();
    const router = await zeige('/dach/admin/integrations?tab=llm');
    expect(router.state.location.pathname).toBe('/dach/admin/integrations');
    expect(reiter().map(([k]) => k)).toContain('llm');
    // Since ADR 0471 the tab is “Diese App › KI” (AdminAppKi), no longer the connections page.
    expect(inhalt()).toBe('app-ki');
  });
});

describe('Die Kopfzeile, pur', () => {
  const t = ((key: string, o?: Record<string, unknown>) =>
    o === undefined ? key : `${key}${JSON.stringify(o)}`) as never;
  const verbindungen = VERBINDUNGEN.data;

  it('der Standard: gesetzt als @verbindung/modell, sonst Standard-Verbindung mit ihrem Modell', () => {
    expect(standardText('@openrouter/anthropic/claude-x', verbindungen)).toEqual({
      verbindung: 'openrouter',
      modell: 'anthropic/claude-x',
    });
    expect(standardText(null, verbindungen)).toEqual({
      verbindung: 'anthropic-api',
      modell: 'claude-sonnet-5-5',
    });
    expect(standardText(null, { connections: [], defaultSlug: null })).toBeNull();
  });

  it('ohne Core, mit altem Core, noch ladend', () => {
    const ohne = kopfTeile({ verbindungen, standard: null, core: { kind: 'no-core' } }, t);
    expect(ohne.map((x) => x.key)).toEqual(['verbindungen', 'core', 'standard']);
    expect(ohne[1]).toMatchObject({ text: 'kiModelle.kopf.ohneCore', ruhig: true });
    const alt = kopfTeile(
      { verbindungen, standard: null, core: { kind: 'outdated', connection: 'env' } },
      t
    );
    expect(alt[1]).toMatchObject({ text: 'kiModelle.kopf.coreVeraltet', ruhig: true });
    // What is still loading is missing — no “0 Verbindungen” before the answer is there.
    expect(kopfTeile({ verbindungen: undefined, standard: undefined, core: undefined }, t)).toEqual(
      []
    );
    expect(
      kopfTeile({ verbindungen, standard: null, core: undefined }, t).map((x) => x.key)
    ).toEqual(['verbindungen', 'standard']);
  });
});
