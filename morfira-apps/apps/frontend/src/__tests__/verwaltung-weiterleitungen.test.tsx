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
} from '@tanstack/react-router';

import {
  UMGEZOGEN,
  coreConsoleRouten,
  coreConsoleZiel,
  weiterleitungsRouten,
  weiterleitungsSuche,
} from '../features/verwaltung/weiterleitungen.js';

/**
 * The old administration addresses redirect (ADR 0098, ADR 0434) — checked via a **real**
 * router with history and via the **same** route factory that `router.tsx` uses
 * (`weiterleitungsRouten`):
 *
 * - every row of `UMGEZOGEN` ends up at its present, app-less address;
 * - the search part travels along (`?tab=`, `?run=` …), the row's tab applies where it names one;
 * - for the building blocks the app of the old address travels along as `?app=`;
 * - browser back leads behind the old address, not into a loop (the router replaces the
 *   entry of a redirect — the check pins this behavior down in case it changes);
 * - no double jump: The target is a page, not another redirect.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | null = null;
let root: Root | null = null;
/** Every page that actually renders — a redirect renders nothing. */
const gerendert: string[] = [];

function Seite({ name }: { name: string }) {
  gerendert.push(name);
  return createElement('p', { 'data-testid': 'seite' }, name);
}

/** The targets, as in `router.tsx`: app-less under the root. */
const ZIELE = [
  '/admin-global/overview',
  '/admin-global/apps',
  '/admin-global/connections',
  '/admin-global/operations',
  '/admin-global/settings',
  '/admin-global/building-blocks',
];

async function mount(start: string, vorher: string[] = []) {
  const rootRoute = createRootRoute({ component: Outlet });
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/$appSlug',
    component: Outlet,
  });
  const appSeite = createRoute({
    getParentRoute: () => appRoute,
    path: '$pageSlug',
    component: () => createElement(Seite, { name: 'app-seite' }),
  });
  const ziele = ZIELE.map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: () => createElement(Seite, { name: path }),
    })
  );
  const workflows = createRoute({
    getParentRoute: () => rootRoute,
    path: '/admin-global/workflows',
    component: Outlet,
  });
  const workflowsIndex = createRoute({
    getParentRoute: () => workflows,
    path: '/',
    component: () => createElement(Seite, { name: '/admin-global/workflows' }),
  });
  const workflowEditor = createRoute({
    getParentRoute: () => workflows,
    path: '$workflowId',
    component: () => createElement(Seite, { name: '/admin-global/workflows/$workflowId' }),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      appRoute.addChildren([...weiterleitungsRouten(appRoute), appSeite]),
      ...ziele,
      workflows.addChildren([workflowsIndex, workflowEditor]),
    ]),
    history: createMemoryHistory({ initialEntries: [...vorher, start] }),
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
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  container = null;
  gerendert.length = 0;
});

async function folge(router: Awaited<ReturnType<typeof mount>>, href: string) {
  await act(async () => {
    await router.navigate({ href });
  });
  await act(async () => {});
  return { pfad: router.state.location.pathname, suche: router.state.location.search };
}

describe('Jede alte Adresse landet direkt auf der heutigen (ADR 0434)', () => {
  for (const w of UMGEZOGEN) {
    it(`/<app>/${w.von} → ${w.nach}`, async () => {
      const router = await mount('/elektro/kunden');
      const von = w.von.replace('$workflowId', '7');
      const { pfad, suche } = await folge(router, `/elektro/${von}?tab=alt&run=action:5`);
      expect(pfad).toBe(w.nach.replace('$workflowId', '7'));
      // The row's tab applies, otherwise the one brought along travels on — and everything else too.
      expect(suche).toMatchObject({ tab: w.tab ?? 'alt', run: 'action:5' });
      expect((suche as { app?: string }).app).toBe(w.appMitnehmen ? 'elektro' : undefined);
      // No intermediate image of the old page, no second jump: Only the target rendered.
      expect(gerendert.at(-1)).toBe(w.nach);
      expect(gerendert.filter((g) => g !== 'app-seite')).toEqual([w.nach]);
    });
  }
});

describe('Verlauf und Such-Teil', () => {
  it('Zurück führt hinter die alte Adresse', async () => {
    const router = await mount('/elektro/kunden');
    await folge(router, '/elektro/admin-global/operations?tab=backups');
    expect(router.state.location.pathname).toBe('/admin-global/operations');
    expect(router.state.location.search).toEqual({ tab: 'backups' });
    await act(async () => {
      router.history.back();
    });
    await act(async () => {});
    expect(router.state.location.pathname).toBe('/elektro/kunden');
  });

  it('ein Lesezeichen auf eine alte Adresse: Zurück führt nicht wieder auf sie (keine Falle)', async () => {
    // The old address is the first entry of this load — without `replace` it would be in the history,
    // and Back would jump to it and immediately forward again.
    const router = await mount('/elektro/admin-global/settings?tab=appearance', [
      '/elektro/kunden',
    ]);
    expect(router.state.location.pathname).toBe('/admin-global/settings');
    await act(async () => {
      router.history.back();
    });
    await act(async () => {});
    expect(router.state.location.pathname).toBe('/elektro/kunden');
  });

  it('ein Deep-Link auf eine alte Adresse in einem frischen Tab landet ebenso', async () => {
    const router = await mount('/dach/admin/workflows/12?ansicht=graph');
    expect(router.state.location.pathname).toBe('/admin-global/workflows/12');
    expect(router.state.location.search).toEqual({ ansicht: 'graph' });
  });

  it('der Reiter der Zeile schlägt den mitgebrachten, `?app=` bleibt, wenn er schon da ist', () => {
    const retention = UMGEZOGEN.find((w) => w.von === 'admin/retention')!;
    expect(weiterleitungsSuche(retention, 'x', { tab: 'alt', q: 1 })).toEqual({
      tab: 'retention',
      q: 1,
    });
    const bausteine = UMGEZOGEN.find((w) => w.von === 'admin-global/building-blocks')!;
    expect(weiterleitungsSuche(bausteine, 'elektro', { tab: 'skills' })).toEqual({
      tab: 'skills',
      app: 'elektro',
    });
    expect(weiterleitungsSuche(bausteine, 'elektro', { app: 'dach' })).toEqual({ app: 'dach' });
  });
});

// ── The former address of the core administration (ADR 0452) ───────────────────────────────────────────

/**
 * A router as in `router.tsx`: the routes of `/core-console` from the same factory, the
 * instance pages of the core administration, and below them the app routes `/$appSlug/$pageSlug` and the
 * administration of an app (`/$appSlug/admin/overview`) — the precedence is what is checked here.
 */
async function mountCore(start: string, vorher: string[] = []) {
  const rootRoute = createRootRoute({ component: Outlet });
  const appRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/$appSlug',
    component: Outlet,
  });
  const appSeite = createRoute({
    getParentRoute: () => appRoute,
    path: '$pageSlug',
    component: () => createElement(Seite, { name: 'app-seite' }),
  });
  const appVerwaltung = createRoute({
    getParentRoute: () => appRoute,
    path: 'admin/overview',
    component: () => createElement(Seite, { name: 'app-verwaltung' }),
  });
  const eintraege = ['ai-operations', 'ai-models', 'ai-agents', 'operations'].map((k) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path: `/admin-global/${k}`,
      component: () => createElement(Seite, { name: `/admin-global/${k}` }),
    })
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      ...coreConsoleRouten(rootRoute),
      ...eintraege,
      appRoute.addChildren([appVerwaltung, appSeite]),
    ]),
    history: createMemoryHistory({ initialEntries: [...vorher, start] }),
  });
  const c = document.createElement('div');
  document.body.appendChild(c);
  const r = createRoot(c);
  container = c;
  root = r;
  await act(async () => {
    r.render(createElement(RouterProvider, { router: router as never }) as ReactElement);
  });
  await act(async () => {});
  return router;
}

describe('`/core-console[/<seite>]` leitet in die Verwaltung (ADR 0452)', () => {
  it('eine Seite landet als Reiter ihres Eintrags, der Such-Teil roh dahinter', async () => {
    const router = await mountCore('/core-console/models?edit_id=3&name=gpt-4o&cost=0.10');
    expect(router.state.location.pathname).toBe('/admin-global/ai-models');
    // Not as a JSON string (`name=%22gpt-4o%22`, ADR 0136): The values appear without
    // quotation marks. A number is normalized by the router on reading (`0.10` → `0.1`) —
    // the same value as with any call with a number in the address.
    expect(router.state.location.searchStr).toBe('?tab=models&edit_id=3&name=gpt-4o&cost=0.1');
    expect(gerendert).toEqual(['/admin-global/ai-models']);
  });

  it('ohne Seite: der erste Eintrag, ohne Reiter', async () => {
    const router = await mountCore('/core-console');
    expect(router.state.location.pathname).toBe('/admin-global/ai-operations');
    expect(router.state.location.searchStr).toBe('');
  });

  it('eine Seite, die es nicht gibt: der erste Eintrag — nie „Seite nicht gefunden“', async () => {
    const router = await mountCore('/core-console/gibtsnicht?tab=alt');
    expect(router.state.location.pathname).toBe('/admin-global/ai-operations');
    expect(router.state.location.searchStr).toBe('');
    expect(gerendert).not.toContain('app-seite');
  });

  it('die feste Route schlägt `/$appSlug/$pageSlug` — eine App-Seite anderswo bleibt, wo sie ist', async () => {
    const router = await mountCore('/elektro/models');
    expect(router.state.location.pathname).toBe('/elektro/models');
    expect(gerendert).toEqual(['app-seite']);
    await act(async () => {
      await router.navigate({ href: '/core-console/agents?vid=5' });
    });
    await act(async () => {});
    expect(router.state.location.pathname).toBe('/admin-global/ai-agents');
    expect(router.state.location.searchStr).toBe('?tab=agents&vid=5');
    expect(gerendert.filter((g) => g === 'app-seite')).toHaveLength(1);
  });

  it('die Verwaltung der App selbst (`/core-console/admin/…`) wird nicht umgeleitet — dort pflegt der Betreiber', async () => {
    const router = await mountCore('/core-console/admin/overview');
    expect(router.state.location.pathname).toBe('/core-console/admin/overview');
    expect(gerendert).toEqual(['app-verwaltung']);
  });

  it('eine Seite in einem gemischten Eintrag: Assistenten unter „KI-Modelle“, Budgets unter „Betrieb“ (ADR 0462)', async () => {
    const router = await mountCore('/core-console/budgets');
    expect(router.state.location.pathname).toBe('/admin-global/operations');
    expect(router.state.location.searchStr).toBe('?tab=core-budgets');
    await act(async () => {
      await router.navigate({ href: '/core-console/setups?edit_id=2' });
    });
    await act(async () => {});
    expect(router.state.location.pathname).toBe('/admin-global/ai-models');
    expect(router.state.location.searchStr).toBe('?tab=setups&edit_id=2');
  });

  it('Zurück führt hinter die alte Adresse, nicht auf sie', async () => {
    const router = await mountCore('/core-console/setups', ['/elektro/start']);
    expect(router.state.location.pathname).toBe('/admin-global/ai-models');
    await act(async () => {
      router.history.back();
    });
    await act(async () => {});
    expect(router.state.location.pathname).toBe('/elektro/start');
  });

  it('`coreConsoleZiel` rein: Reiter vorn, ein mitgebrachter Reiter fällt weg', () => {
    expect(coreConsoleZiel('collections', '?tab=x&migrate_id=2')).toBe(
      '/admin-global/ai-knowledge?tab=collections&migrate_id=2'
    );
    expect(coreConsoleZiel(undefined, '?a=1')).toBe('/admin-global/ai-operations?a=1');
    expect(coreConsoleZiel('betrieb', '')).toBe('/admin-global/ai-operations?tab=betrieb');
  });
});
