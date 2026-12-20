import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRootRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
  Outlet,
} from '@tanstack/react-router';

/**
 * The page of an entry of the Core administration (ADR 0452) — rendered with a **real** router (search part,
 * tab switch) and query cache, `PageRenderer` replaced by a dummy that holds on to its props.
 * What is secured here:
 *
 * - **Where the app comes from:** `GET /api/admin/bestandteile`, not `/api/apps`.
 * - **One title:** the frame (`<h1>` = title of the entry), the renderer with `hideHeading`.
 * - **`tab` is not a page parameter:** the page gets the search part without `tab` — and after the
 *   tab switch none at all (the case `vid` from Agents to Agent skills).
 * - **The tabs** are the pages from `BESTANDTEIL_EINTRAEGE`, with the names from the bundle.
 * - **If the built-in part is missing**, a sentence with a jump to the operations check appears — no page, no
 *   “not found”, no call to an app.
 */

const aufrufe: string[] = [];
let antworten: Record<string, unknown> = {};
vi.mock('../lib/api-client.js', () => ({
  // Like the client's real error: the status travels along (`api-client.ts`).
  ApiClientError: class extends Error {
    constructor(
      e: { message: string },
      readonly status = 0
    ) {
      super(e.message);
    }
  },
  api: {
    get: vi.fn(async (pfad: string) => {
      aufrufe.push(pfad);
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
      o?.['grund'] !== undefined ? `${key}:${String(o['grund'])}` : key,
    i18n: { language: 'de' },
  }),
}));
const gerendert: Array<Record<string, unknown>> = [];
vi.mock('../features/page-viewer/PageRenderer.js', () => ({
  PageRenderer: (props: Record<string, unknown>) => {
    gerendert.push(props);
    return createElement('p', { 'data-testid': 'seite' }, String(props['pageSlug']));
  },
}));

const { bestandteilEintragRouten } = await import('../features/verwaltung/bestandteil-routen.js');
const { VerwaltungsUmfeldKontext } = await import('../features/verwaltung/modus.js');

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;
beforeEach(() => {
  aufrufe.length = 0;
  gerendert.length = 0;
  antworten = {
    '/api/admin/bestandteile': {
      data: [
        {
          schluessel: 'core-verwaltung',
          app: { id: 186, slug: 'core-console', name: 'KI-Verwaltung', isActive: true },
          abgleich: null,
        },
      ],
    },
    '/api/apps/186/nav': {
      data: [
        { id: 1, slug: 'agents', parentId: null, sortOrder: 9, meta: { title: 'Agenten' } },
        { id: 2, slug: 'skills', parentId: null, sortOrder: 11, meta: { title: 'Agenten-Skills' } },
      ],
    },
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

const $ = (sel: string) => container!.querySelector(sel);
const $$ = (sel: string) => [...container!.querySelectorAll(sel)];

async function zeige(start: string, rueckApp: string | null = null) {
  const rootRoute = createRootRoute({ component: Outlet });
  const router = createRouter({
    routeTree: rootRoute.addChildren(bestandteilEintragRouten(rootRoute)),
    history: createMemoryHistory({ initialEntries: [start] }),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    const seite = createElement(RouterProvider, { router: router as never });
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        rueckApp === null
          ? seite
          : createElement(
              VerwaltungsUmfeldKontext.Provider,
              {
                value: {
                  rechte: { istAdmin: true, darfAppVerwalten: true },
                  rueckApp: { slug: rueckApp, name: rueckApp, quelle: 'gemerkt' },
                  instanzName: 'Test',
                },
              },
              seite
            )
      ) as ReactElement
    );
  });
  // Until the page is up: a tab content or a notice (the queries run one after another).
  for (
    let i = 0;
    i < 40 &&
    gerendert.length === 0 &&
    !container.querySelector('[data-testid="bestandteil-eintrag-hinweis"]');
    i++
  ) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
  return router;
}

describe('Ein Eintrag der Core-Verwaltung in der Verwaltung (ADR 0452)', () => {
  it('ein Titel im Rahmen, Reiter aus der Gliederung mit den Namen des Bündels, die Seite ohne Überschrift', async () => {
    await zeige('/admin-global/ai-agents?tab=agents&vid=5');
    expect($$('h1')).toHaveLength(1);
    expect($('h1')?.textContent).toBe('verwaltung.ki.ai-agents.titel');
    // The tabs: all seven pages of the entry, named after the bundle where it has the name — the
    // assistants (setups) have stood under “KI-Modelle” since ADR 0462, the workbench (ADR 0510) first.
    expect($$('[role="tab"]').map((t) => t.getAttribute('data-testid'))).toEqual([
      'admin-tab-arbeitsplatz',
      'admin-tab-agents',
      'admin-tab-skills',
      'admin-tab-prompts',
      'admin-tab-council-runs',
      'admin-tab-eval',
      'admin-tab-eval-runs',
    ]);
    expect($('[data-testid="admin-tab-skills"]')?.textContent).toBe('Agenten-Skills');
    const props = gerendert.at(-1)!;
    expect(props).toMatchObject({
      appId: 186,
      pageSlug: 'agents',
      params: { vid: '5' },
      hideHeading: true,
      announceHelp: true,
    });
    // The app came from the admin endpoint — `/api/apps` was never asked.
    expect(aufrufe).toContain('/api/admin/bestandteile');
    expect(aufrufe).not.toContain('/api/apps');
  });

  it('`tab` ist kein Parameter der Seite, und der Reiterwechsel nimmt `vid` nicht mit', async () => {
    const router = await zeige('/admin-global/ai-agents?tab=agents&vid=5');
    expect(gerendert.at(-1)?.['params']).toEqual({ vid: '5' });
    await act(async () => {
      ($('[data-testid="admin-tab-skills"]') as HTMLButtonElement).click();
    });
    for (let i = 0; i < 3; i++) await act(async () => {});
    expect(router.state.location.search).toEqual({ tab: 'skills' });
    const props = gerendert.at(-1)!;
    expect(props['pageSlug']).toBe('skills');
    expect(props['params']).toEqual({});
  });

  it('ein unbekannter Reiter fällt auf den ersten', async () => {
    await zeige('/admin-global/ai-extensions?tab=gibtsnicht');
    expect(gerendert.at(-1)?.['pageSlug']).toBe('plugins');
  });

  it('fehlt der Bestandteil, steht ein Satz mit Sprung zum Betriebs-Check — keine Seite', async () => {
    antworten['/api/admin/bestandteile'] = {
      data: [
        {
          schluessel: 'core-verwaltung',
          app: null,
          abgleich: {
            angewandtAm: null,
            letzterFehler: 'bundle missing',
            geprueftAm: '2026-11-14T00:00:00Z',
          },
        },
      ],
    };
    await zeige('/admin-global/ai-extensions?tab=tools');
    const hinweis = $('[data-testid="bestandteil-eintrag-hinweis"]');
    expect(hinweis?.textContent).toContain('verwaltung.ki.fehltMitGrund:bundle missing');
    const link = hinweis?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/admin-global/operations?tab=check');
    expect(gerendert).toHaveLength(0);
    expect(aufrufe.filter((a) => a.startsWith('/api/apps'))).toEqual([]);
    // The frame stands anyway — you know where you are.
    expect($('h1')?.textContent).toBe('verwaltung.ki.ai-extensions.titel');
  });

  it('abgeschaltet: Sprung zu „Apps verwalten“, wo er sich wieder einschalten lässt', async () => {
    antworten['/api/admin/bestandteile'] = {
      data: [
        {
          schluessel: 'core-verwaltung',
          app: { id: 186, slug: 'core-console', name: 'KI-Verwaltung', isActive: false },
          abgleich: null,
        },
      ],
    };
    await zeige('/admin-global/ai-settings');
    expect($('[data-testid="bestandteil-eintrag-hinweis"] a')?.getAttribute('href')).toBe(
      '/admin-global/apps'
    );
    expect(gerendert).toHaveLength(0);
  });
});

describe('Ohne Instanz-Admin (E4)', () => {
  it('ein Satz, dass der Bereich nur Admins gehört — kein Sprung zum Betriebs-Check, keine Seite', async () => {
    const { ApiClientError } = await import('../lib/api-client.js');
    antworten['/api/admin/bestandteile'] = new ApiClientError(
      { code: 'FORBIDDEN', message: 'Admin access required' },
      403
    );
    await zeige('/admin-global/ai-extensions?tab=tools');
    const hinweis = $('[data-testid="bestandteil-eintrag-hinweis"]');
    expect(hinweis?.textContent).toContain('verwaltung.ki.nurAdmins');
    expect(hinweis?.querySelector('a')).toBeNull();
    expect(gerendert).toHaveLength(0);
  });
});

describe('Gegenstücke auf den Seiten der KI-Verwaltung (ADR 0459)', () => {
  it('Zustand und Kanäle springen in die Selbstüberwachung der Instanz', async () => {
    await zeige('/admin-global/ai-operations?tab=betrieb');
    expect($('[data-paar="zustand"] a')?.getAttribute('href')).toBe(
      '/admin-global/operations?tab=ops'
    );
  });

  it('MCP-Server: ohne App der Weg als Text, mit der App des Rückwegs der Sprung in ihre Verbindungen', async () => {
    await zeige('/admin-global/ai-extensions?tab=mcp-servers');
    expect($('[data-paar="mcp"]')).not.toBeNull();
    expect($('[data-paar="mcp"] a')).toBeNull();
    act(() => root?.unmount());
    container?.remove();
    gerendert.length = 0;
    await zeige('/admin-global/ai-extensions?tab=mcp-servers', 'dach');
    expect($('[data-paar="mcp"] a')?.getAttribute('href')).toBe(
      '/dach/admin/integrations?tab=mcp-clients'
    );
  });

  it('eine Seite ohne Gegenstück bleibt, wie sie war', async () => {
    await zeige('/admin-global/ai-agents?tab=agents');
    expect($('[data-testid="gegenstuecke-der-seite"]')).toBeNull();
  });
});
