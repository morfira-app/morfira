import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * App-bound building blocks in the instance bundle (ADR 0434): calculation rules and optimization models
 * each belong to **one** app. Until then they silently took the app from the address — on the app-less
 * instance level there is none there. What is pinned down:
 *
 * - the app comes from `?app=`, otherwise from the address, otherwise from the default — never silently another;
 * - without an app there is a sentence instead of an empty list, and **no** query goes to an app
 *   (before, a save would have hit `/apps/undefined/…`);
 * - with an app the tab loads exactly its building blocks, and the badge names it, also on the instance level;
 * - an app that does not exist stays unselected and is named.
 */

const params: { appSlug?: string } = {};
const search: { app?: string; tab?: string } = {};
const navigiert: unknown[] = [];
vi.mock('@tanstack/react-router', () => ({
  useParams: () => params,
  useSearch: () => search,
  useNavigate: () => (ziel: unknown) => {
    navigiert.push(ziel);
    return Promise.resolve();
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o?.['app'] ? `${key}:${String(o['app'])}` : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('../features/shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => true }));

let antworten: Record<string, unknown> = {};
const aufrufe: string[] = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      aufrufe.push(url);
      const a = antworten[url];
      return a === undefined ? Promise.reject(new Error(`unerwartet: ${url}`)) : Promise.resolve(a);
    }),
  },
}));

const { bausteinAppKuerzel } = await import('../features/admin/baustein-app.js');
const { AdminJsFunctions } = await import('../features/admin/AdminJsFunctions.js');
const { AdminSolverModels } = await import('../features/admin/AdminSolverModels.js');
const { VerwaltungsModusKontext, VerwaltungsUmfeldKontext, verwaltungsModusAusPfad } =
  await import('../features/verwaltung/modus.js');

const APPS = {
  data: [
    { id: 7, slug: 'demo', name: 'Demo-Betrieb', meta: {} },
    { id: 8, slug: 'dach', name: 'Dachdecker', meta: {} },
  ],
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  aufrufe.length = 0;
  navigiert.length = 0;
  delete params.appSlug;
  delete search.app;
  antworten = {
    '/api/apps': APPS,
    '/api/admin/apps/7/js-functions': {
      data: [{ name: 'brutto', code_hash: 'abcdef12', is_active: true }],
    },
    '/api/admin/apps/8/js-functions': {
      data: [{ name: 'dachflaeche', code_hash: '12345678', is_active: true }],
    },
    '/api/admin/apps/7/solver-models': {
      data: [{ name: 'touren', label: 'Touren', structure_hash: 'feedbeef', is_active: true }],
    },
  };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

async function zeige(
  Komponente: () => unknown,
  pfad = '/admin-global/building-blocks',
  rueckApp: { slug: string; name: string; quelle: 'gemerkt' } | null = null
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(
          VerwaltungsUmfeldKontext.Provider,
          {
            value: {
              rechte: { istAdmin: true, darfAppVerwalten: true },
              rueckApp,
              instanzName: 'Morfira',
            },
          },
          createElement(
            VerwaltungsModusKontext.Provider,
            { value: verwaltungsModusAusPfad(pfad) },
            createElement(Komponente as () => null)
          )
        )
      )
    );
  });
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const $ = (sel: string) => container!.querySelector(sel);
const appAbfragen = () => aufrufe.filter((u) => /\/apps\/[^/]+\//.test(u));

describe('Welche App ein Baustein meint', () => {
  it('`?app=` vor der Adresse vor der Vorgabe — leer zählt nicht', () => {
    expect(bausteinAppKuerzel('dach', 'demo', 'start')).toBe('dach');
    expect(bausteinAppKuerzel(undefined, 'demo', 'start')).toBe('demo');
    expect(bausteinAppKuerzel(undefined, undefined, 'start')).toBe('start');
    expect(bausteinAppKuerzel('', undefined, null)).toBeNull();
    expect(bausteinAppKuerzel(42, undefined, null)).toBeNull();
  });
});

describe('Rechenvorschriften auf der Instanz-Ebene', () => {
  it('ohne App: ein Satz, die Auswahl leer, und keine Abfrage an eine App', async () => {
    await zeige(AdminJsFunctions);
    expect($('[data-testid="baustein-app-fehlt"]')?.textContent).toBe('bausteinApp.hinweis');
    const auswahl = $('[data-testid="baustein-app"]') as HTMLSelectElement;
    expect(auswahl.value).toBe('');
    expect([...auswahl.options].map((o) => o.textContent)).toEqual([
      'bausteinApp.waehlen',
      'Demo-Betrieb',
      'Dachdecker',
    ]);
    expect(appAbfragen()).toEqual([]);
  });

  it('mit `?app=`: genau deren Rechenvorschriften, das Badge nennt die App', async () => {
    search.app = 'dach';
    await zeige(AdminJsFunctions);
    expect(appAbfragen()).toEqual(['/api/admin/apps/8/js-functions']);
    expect(container!.textContent).toContain('dachflaeche');
    expect(($('[data-testid="baustein-app"]') as HTMLSelectElement).value).toBe('dach');
    expect($('[data-testid="admin-scope-badge"]')?.textContent).toBe(
      'adminShell.scopeApp:Dachdecker'
    );
  });

  it('ohne `?app=`: die App, aus der man kam — sichtbar in Auswahl und Badge', async () => {
    await zeige(AdminJsFunctions, '/admin-global/building-blocks', {
      slug: 'demo',
      name: 'Demo-Betrieb',
      quelle: 'gemerkt',
    });
    expect(($('[data-testid="baustein-app"]') as HTMLSelectElement).value).toBe('demo');
    expect(appAbfragen()).toEqual(['/api/admin/apps/7/js-functions']);
    expect($('[data-testid="admin-scope-badge"]')?.textContent).toBe(
      'adminShell.scopeApp:Demo-Betrieb'
    );
  });

  it('eine Auswahl schreibt `?app=` in die Adresse', async () => {
    await zeige(AdminJsFunctions);
    const auswahl = $('[data-testid="baustein-app"]') as HTMLSelectElement;
    await act(async () => {
      auswahl.value = 'demo';
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(navigiert).toHaveLength(1);
    const ziel = navigiert[0] as {
      search: (p: Record<string, unknown>) => unknown;
      replace: boolean;
    };
    expect(ziel.replace).toBe(true);
    expect(ziel.search({ tab: 'js-functions' })).toEqual({ tab: 'js-functions', app: 'demo' });
  });

  it('eine App, die es nicht gibt, wird genannt statt still ersetzt', async () => {
    search.app = 'weg';
    await zeige(AdminJsFunctions);
    expect($('[data-testid="baustein-app-fehlt"]')?.textContent).toBe('bausteinApp.unbekannt:weg');
    expect(appAbfragen()).toEqual([]);
  });
});

describe('Optimierungsmodelle auf der Instanz-Ebene', () => {
  it('ohne App kein Abruf, mit App genau ihre Modelle', async () => {
    await zeige(AdminSolverModels);
    expect($('[data-testid="baustein-app-fehlt"]')).not.toBeNull();
    expect(appAbfragen()).toEqual([]);
    act(() => root?.unmount());
    container?.remove();

    search.app = 'demo';
    await zeige(AdminSolverModels);
    expect(appAbfragen()).toEqual(['/api/admin/apps/7/solver-models']);
    expect(container!.textContent).toContain('Touren');
  });
});
