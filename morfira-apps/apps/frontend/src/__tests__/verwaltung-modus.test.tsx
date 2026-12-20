import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
  Outlet,
  useLocation,
} from '@tanstack/react-router';

import { verwaltungsEinstiege, verwaltungsModusAusPfad } from '../features/verwaltung/modus.js';
import { rueckwegApp } from '../features/verwaltung/rueckweg.js';
import {
  darfInstanzVerwalten,
  darfVerwalten,
  einstiegsZiel,
  eintragsZiel,
  sichtbareEintraege,
  uebersichtsKacheln,
  verwaltungsEintrag,
  type VerwaltungsRechte,
} from '../features/verwaltung/register.js';

/**
 * Administration as a mode of its own of the sidebar (ADR 0432), the instance level without an app in the
 * address (ADR 0434). This file pins down three promises:
 *
 * 1. **The mode follows from the address alone** (spike V1) — for every case that V1 had
 *    to check: app pages, both levels, the workflow editor (since ADR 0434 without exception on the
 *    instance address), a deep link to a tab, `/setup` without an app, the app
 *    manager's page — and browser back via a real router with history.
 * 2. **Who sees which entry point** — instance admin, app manager without instance admin, everyone else.
 * 3. **The return path knows the app one came from** — remembered app, remembered app no longer exists,
 *    only start app, no app at all (ADR 0434, E3).
 */

const ebene = (pfad: string) => verwaltungsModusAusPfad(pfad)?.ebene ?? null;
const eintrag = (pfad: string) => verwaltungsModusAusPfad(pfad)?.eintrag?.key ?? null;

describe('Modus aus der Adresse (Spike V1)', () => {
  it('App-Seiten und app-lose Seiten sind kein Verwaltungs-Modus', () => {
    for (const pfad of [
      '/',
      '/demo',
      '/demo/kunden',
      '/demo/help',
      '/demo/templates',
      '/help',
      '/aufsicht',
      '/templates',
      '/teilen',
      // The setup stays a page of its own: It must work precisely when there is no
      // app yet and thus no sidebar; as a tab it is in the “Betrieb” (operations) bundle.
      '/setup',
      // `/<app>/admin` alone is an app page with the slug “admin”, not administration.
      '/demo/admin',
      '/demo/admin-global',
    ]) {
      expect(verwaltungsModusAusPfad(pfad), pfad).toBeNull();
    }
  });

  it('`…/admin/…` und der Page-Builder sind die Ebene „Diese App“', () => {
    expect(ebene('/demo/page-builder')).toBe('app');
    expect(eintrag('/demo/page-builder')).toBe('page-builder');
    expect(eintrag('/demo/page-builder/12')).toBe('page-builder');
    expect(eintrag('/demo/admin/actions')).toBe('actions');
    expect(eintrag('/demo/admin/actions/new')).toBe('actions');
    expect(eintrag('/demo/admin/reports/3')).toBe('reports');
    expect(eintrag('/demo/admin/data')).toBe('data');
    expect(eintrag('/demo/admin/integrations')).toBe('integrations');
    expect(eintrag('/demo/admin/access')).toBe('access');
    expect(eintrag('/demo/admin/overview')).toBe('overview');
    expect(verwaltungsModusAusPfad('/demo/admin/data')?.appSlug).toBe('demo');
  });

  it('`/admin-global/…` ist die Instanz — jede ihrer Seiten, ohne App (ADR 0434)', () => {
    for (const [pfad, key] of [
      ['/admin-global/overview', 'overview-global'],
      ['/admin-global/apps', 'apps'],
      ['/admin-global/workflows', 'workflows'],
      ['/admin-global/workflows/new', 'workflows'],
      ['/admin-global/workflows/7', 'workflows'],
      ['/admin-global/connections', 'connections'],
      ['/admin-global/building-blocks', 'building-blocks'],
      ['/admin-global/operations', 'operations'],
      ['/admin-global/settings', 'settings'],
    ] as const) {
      const m = verwaltungsModusAusPfad(pfad);
      expect(m, pfad).toMatchObject({ ebene: 'instanz', appSlug: null });
      expect(m?.eintrag?.key, pfad).toBe(key);
    }
  });

  it('die alten Adressen (nur noch Weiterleitungen) blitzen nicht als falsche Ebene auf', () => {
    // `/<app>/admin-global/…` stays instance until the redirect takes effect.
    expect(verwaltungsModusAusPfad('/demo/admin-global/operations')).toMatchObject({
      ebene: 'instanz',
      eintrag: { key: 'operations' },
    });
    // `/<app>/admin/workflows…` is no longer known to the registry — the level follows the prefix.
    expect(verwaltungsModusAusPfad('/demo/admin/workflows/7')).toMatchObject({
      ebene: 'app',
      eintrag: null,
    });
  });

  it('der App-Verwalter landet auf der App-Ebene, auf seinem Eintrag', () => {
    expect(verwaltungsModusAusPfad('/demo/admin/rollen')).toMatchObject({
      ebene: 'app',
      appSlug: 'demo',
    });
    expect(eintrag('/demo/admin/rollen')).toBe('rollen');
  });

  it('Adressen, die das Register nicht kennt, fallen nach dem Präfix (Weiterleitungen)', () => {
    expect(verwaltungsModusAusPfad('/demo/admin/monitoring')).toMatchObject({
      ebene: 'app',
      eintrag: null,
    });
    expect(verwaltungsModusAusPfad('/demo/admin-global/unbekannt')).toMatchObject({
      ebene: 'instanz',
      eintrag: null,
    });
  });

  it('ein kaputt kodiertes Kürzel wirft nicht', () => {
    expect(verwaltungsModusAusPfad('/%E0%A4%A/admin/data')?.appSlug).toBe('%E0%A4%A');
  });
});

// ── Browser back and deep link via a real router ────────────────────────────────

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

/** Shows what the shell computes from the address — the same function, the same source. */
function Anzeige() {
  const { pathname } = useLocation();
  const m = verwaltungsModusAusPfad(pathname);
  return createElement(
    'p',
    { 'data-testid': 'modus' },
    m ? `${m.ebene}:${m.eintrag?.key ?? '-'}` : 'seiten'
  );
}

let container: HTMLElement | null = null;
let root: Root | null = null;

async function mount(start: string) {
  const rootRoute = createRootRoute({
    component: () => createElement('div', null, createElement(Anzeige), createElement(Outlet)),
  });
  const kinder = [
    '/$appSlug/$pageSlug',
    '/$appSlug/admin/data',
    '/admin-global/operations',
    '/admin-global/settings',
  ].map((path) => createRoute({ getParentRoute: () => rootRoute, path, component: () => null }));
  const router = createRouter({
    routeTree: rootRoute.addChildren(kinder),
    history: createMemoryHistory({ initialEntries: [start] }),
  });
  const c = document.createElement('div');
  document.body.appendChild(c);
  const r = createRoot(c);
  container = c;
  root = r;
  await act(async () => {
    r.render(createElement(RouterProvider, { router: router as never }) as ReactElement);
  });
  return router;
}

afterEach(() => {
  // Only the router cases hook something in; the pure cases before it do not.
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
});

const modusText = () => container?.querySelector('[data-testid="modus"]')?.textContent;

describe('Modus aus der Adresse im Router (Spike V1)', () => {
  it('ein Deep-Link auf einen Reiter öffnet den Modus seiner Seite', async () => {
    await mount('/admin-global/operations?tab=backups');
    expect(modusText()).toBe('instanz:operations');
  });

  it('Browser-Zurück stellt den Modus wieder her, ohne eigenen Zustand', async () => {
    const router = await mount('/demo/kunden');
    expect(modusText()).toBe('seiten');
    await act(async () => {
      await router.navigate({ href: '/demo/admin/data?tab=variables' });
    });
    expect(modusText()).toBe('app:data');
    await act(async () => {
      await router.navigate({ href: '/admin-global/operations' });
    });
    expect(modusText()).toBe('instanz:operations');
    await act(async () => {
      router.history.back();
    });
    await act(async () => {});
    expect(modusText()).toBe('app:data');
    await act(async () => {
      router.history.back();
    });
    await act(async () => {});
    expect(modusText()).toBe('seiten');
    await act(async () => {
      router.history.forward();
    });
    await act(async () => {});
    expect(modusText()).toBe('app:data');
  });
});

// ── Einstiege je Rolle ──────────────────────────────────────────────────────────────────

const ADMIN: VerwaltungsRechte = { istAdmin: true, darfAppVerwalten: true };
const VERWALTER: VerwaltungsRechte = { istAdmin: false, darfAppVerwalten: true };
const NUTZER: VerwaltungsRechte = { istAdmin: false, darfAppVerwalten: false };
const keys = (e: { key: string }[]) => e.map((x) => x.key);

describe('Einstiege und Einträge je Rolle', () => {
  it('Instanz-Admin: „Verwalten“ und Instanz-Symbol, beide Ebenen voll', () => {
    expect(darfVerwalten(ADMIN)).toBe(true);
    expect(darfInstanzVerwalten(ADMIN)).toBe(true);
    expect(keys(sichtbareEintraege('app', ADMIN))).not.toContain('rollen');
    // Per level the overview and six areas (ADR 0433), on the instance plus the seven
    // entries of the core administration in the section “KI & Wissen” (ADR 0452).
    expect(sichtbareEintraege('app', ADMIN)).toHaveLength(7);
    expect(sichtbareEintraege('instanz', ADMIN)).toHaveLength(14);
    expect(
      sichtbareEintraege('instanz', ADMIN)
        .filter((e) => e.abschnitt === 'ki')
        .map((e) => e.key)
    ).toEqual([
      'ai-operations',
      'ai-models',
      'ai-agents',
      'ai-extensions',
      'ai-knowledge',
      'ai-settings',
    ]);
    expect(keys(uebersichtsKacheln('app', ADMIN))).toEqual([
      'page-builder',
      'actions',
      'reports',
      'data',
      'integrations',
      'access',
    ]);
    expect(keys(uebersichtsKacheln('instanz', ADMIN))).toEqual([
      'apps',
      'workflows',
      'connections',
      'building-blocks',
      'operations',
      // “Benachrichtigungen” (notifications) (ADR 0465) instead of the tile “ai-notifications” under “KI & Wissen”.
      'notifications',
      'settings',
      // The tiles “KI & Wissen” (ADR 0452) — the overview presents them as a group of their own.
      'ai-operations',
      'ai-models',
      'ai-agents',
      'ai-extensions',
      'ai-knowledge',
      'ai-settings',
    ]);
  });

  it('App-Verwalter ohne Instanz-Admin: „Verwalten“, genau sein Eintrag, keine Instanz', () => {
    expect(darfVerwalten(VERWALTER)).toBe(true);
    expect(darfInstanzVerwalten(VERWALTER)).toBe(false);
    expect(keys(sichtbareEintraege('app', VERWALTER))).toEqual(['rollen', 'papierkorb']);
    expect(sichtbareEintraege('instanz', VERWALTER)).toEqual([]);
    // No overview for him — and thus no tile of a page he may not see.
    expect(keys(uebersichtsKacheln('app', VERWALTER))).toEqual(['rollen', 'papierkorb']);
    expect(einstiegsZiel('app', 'demo', VERWALTER)).toBe('/demo/admin/rollen');
    expect(einstiegsZiel('instanz', 'demo', VERWALTER)).toBeNull();
  });

  it('alle anderen: kein Einstieg, kein Eintrag', () => {
    expect(darfVerwalten(NUTZER)).toBe(false);
    expect(darfInstanzVerwalten(NUTZER)).toBe(false);
    expect(einstiegsZiel('app', 'demo', NUTZER)).toBeNull();
    expect(einstiegsZiel('instanz', null, NUTZER)).toBeNull();
  });

  it('Kopfzeile und App-Leiste: welche Einstiege die Shell je Rolle und Modus zeigt', () => {
    const appSeite = verwaltungsModusAusPfad('/demo/kunden');
    const appEbene = verwaltungsModusAusPfad('/demo/admin/data');
    const instanz = verwaltungsModusAusPfad('/admin-global/settings');

    // Instance admin on an app page: “Verwalten” (administer) and instance icon, no return path.
    expect(verwaltungsEinstiege(appSeite, 'demo', ADMIN)).toEqual({
      verwalten: '/demo/admin/overview',
      instanz: '/admin-global/overview',
      zurueck: null,
    });
    // In the mode: the return path instead of “Verwalten”; the instance icon stays — always app-less.
    expect(verwaltungsEinstiege(appEbene, 'demo', ADMIN, 'demo')).toEqual({
      verwalten: null,
      instanz: '/admin-global/overview',
      zurueck: '/demo',
    });
    // Instance level: return path to the return-path app (remembered or start app) …
    expect(verwaltungsEinstiege(instanz, null, ADMIN, 'elektro')).toEqual({
      verwalten: null,
      instanz: '/admin-global/overview',
      zurueck: '/elektro',
    });
    // … without any app to the start page.
    expect(verwaltungsEinstiege(instanz, null, ADMIN, null).zurueck).toBe('/');
    // App manager: “Verwalten” leads to his entry, no instance icon.
    expect(verwaltungsEinstiege(appSeite, 'demo', VERWALTER)).toEqual({
      verwalten: '/demo/admin/rollen',
      instanz: null,
      zurueck: null,
    });
    // Everyone else: nothing.
    expect(verwaltungsEinstiege(appSeite, 'demo', NUTZER)).toEqual({
      verwalten: null,
      instanz: null,
      zurueck: null,
    });
    // Without an app (e.g. Help center): no “Verwalten”, but the instance icon.
    expect(verwaltungsEinstiege(null, null, ADMIN).verwalten).toBeNull();
    expect(verwaltungsEinstiege(null, null, ADMIN).instanz).toBe('/admin-global/overview');
  });

  it('Einstiegsziel je Rolle: Admin → Übersicht der Ebene, App-Verwalter → seine Seite (ADR 0433)', () => {
    expect(einstiegsZiel('app', 'demo', ADMIN)).toBe('/demo/admin/overview');
    // The instance overview has an address, with or without an open app (ADR 0434).
    expect(einstiegsZiel('instanz', 'demo', ADMIN)).toBe('/admin-global/overview');
    expect(einstiegsZiel('instanz', null, ADMIN)).toBe('/admin-global/overview');
    // Without an app the app level has no target.
    expect(einstiegsZiel('app', null, ADMIN)).toBeNull();
    expect(einstiegsZiel('app', 'demo', VERWALTER)).toBe('/demo/admin/rollen');
  });

  it('Instanz-Einträge haben genau eine, app-lose Adresse; App-Einträge brauchen die App (ADR 0434)', () => {
    for (const key of ['building-blocks', 'workflows', 'operations']) {
      const e = verwaltungsEintrag(key)!;
      // The open app does not change the address of an instance page — not even for building blocks and
      // workflows, which until ADR 0434 had to fall back to the start app.
      expect(eintragsZiel(e, 'demo'), key).toBe(`/admin-global/${key}`);
      expect(eintragsZiel(e, null), key).toBe(`/admin-global/${key}`);
    }
    expect(eintragsZiel(verwaltungsEintrag('data')!, 'demo')).toBe('/demo/admin/data');
    expect(eintragsZiel(verwaltungsEintrag('data')!, null)).toBeNull();
  });
});

// ── Return path from the instance level (ADR 0434, E3) ──────────────────────────────────────────

const app = (id: number, slug: string, name: string) =>
  ({ id, slug, name, meta: {} }) as unknown as Parameters<typeof rueckwegApp>[1][number];
const ELEKTRO = app(3, 'elektro', 'Elektro Schmidt');
const DACH = app(4, 'dach', 'Dachdecker Huber');
const START = app(9, 'start', 'Startseite GmbH');

describe('Rückweg: wohin „Zurück“ und „Diese App“ führen', () => {
  it('auf einer App-Adresse: die App der Adresse, auch vor der Merkung', () => {
    expect(
      rueckwegApp({ adresse: 'dach', gemerkt: 3, startApp: 9 }, [ELEKTRO, DACH, START])
    ).toEqual({ slug: 'dach', name: 'Dachdecker Huber', quelle: 'adresse' });
  });

  it('auf der Instanz-Ebene: die gemerkte App — sie nennt der Knopf', () => {
    expect(rueckwegApp({ adresse: null, gemerkt: 3, startApp: 9 }, [ELEKTRO, DACH, START])).toEqual(
      { slug: 'elektro', name: 'Elektro Schmidt', quelle: 'gemerkt' }
    );
  });

  it('die gemerkte App gibt es nicht mehr (oder nicht für diese Person): die Start-App', () => {
    expect(rueckwegApp({ adresse: null, gemerkt: 3, startApp: 9 }, [DACH, START])).toEqual({
      slug: 'start',
      name: 'Startseite GmbH',
      quelle: 'start',
    });
  });

  it('nichts gemerkt (frischer Tab mit Deep-Link): die Start-App', () => {
    expect(rueckwegApp({ adresse: null, gemerkt: null, startApp: 9 }, [ELEKTRO, START])).toEqual(
      expect.objectContaining({ slug: 'start', quelle: 'start' })
    );
    // Without a configured start app the first of the list — like `/` itself (ADR 0352).
    expect(rueckwegApp({ adresse: null, gemerkt: null, startApp: null }, [DACH, ELEKTRO])).toEqual(
      expect.objectContaining({ slug: 'dach', quelle: 'start' })
    );
  });

  it('gar keine App: kein Ziel — „Zurück“ zur Startseite, „Diese App“ nicht wählbar', () => {
    const rueck = rueckwegApp({ adresse: null, gemerkt: 3, startApp: 9 }, []);
    expect(rueck).toBeNull();
    const instanz = verwaltungsModusAusPfad('/admin-global/operations');
    expect(verwaltungsEinstiege(instanz, null, ADMIN, null).zurueck).toBe('/');
    expect(einstiegsZiel('app', null, ADMIN)).toBeNull();
  });
});
