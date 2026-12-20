import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { createElement, act, useEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  createRootRoute,
  createRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
  Outlet,
} from '@tanstack/react-router';

import AdminTabs, {
  activeTabKey,
  sucheNachWechsel,
  type AdminTab,
} from '../features/admin/AdminTabs.js';

/**
 * The active tab of the administration pages lives in the URL (`?tab=<key>`, ADR 0098) — that is the
 * promise on which deep links, reload persistence and linkability from help and the admin assistant
 * rest.
 *
 * The mechanism carries three properties, and all three are easy to lose:
 * an unknown value falls back **silently** to the first tab (a bookmark to a
 * renamed tab should open the page, not fail), switching **replaces** the
 * history entry (otherwise “Back” takes as many clicks as tabs you tried), and
 * it does **not** remount the bundle route (spike V1 — otherwise every tab switch would re-run all
 * data queries of the page and the scroll position would jump).
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let mounts = 0;

function Eins() {
  return createElement('p', { 'data-testid': 'inhalt' }, 'eins');
}
function Zwei() {
  return createElement('p', { 'data-testid': 'inhalt' }, 'zwei');
}
function Drei() {
  return createElement('p', { 'data-testid': 'inhalt' }, 'drei');
}

const TABS: AdminTab[] = [
  { key: 'eins', label: 'Eins', Component: Eins },
  { key: 'zwei', label: 'Zwei', Component: Zwei },
  { key: 'drei', label: 'Drei', Component: Drei, done: true },
];

/** The tabs of the next mount — default `TABS`; the tab rules (ADR 0461) set their own. */
let tabs: AdminTab[] = TABS;

/** Bundle page as in production code: one route, one `AdminTabs`. */
function Buendel() {
  useEffect(() => {
    mounts += 1;
  }, []);
  return createElement(AdminTabs, { tabs });
}

let container: HTMLElement;
let root: Root;

async function mount(initialEntry: string) {
  mounts = 0;
  const rootRoute = createRootRoute({ component: Outlet });
  const buendelRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/$appSlug/admin/daten',
    component: Buendel,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([buendelRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(RouterProvider, { router: router as never }) as ReactElement);
  });
  return router;
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  tabs = TABS;
});

const inhalt = () => container.querySelector('[data-testid="inhalt"]')?.textContent;

describe('AdminTabs: der aktive Reiter steht in der URL', () => {
  it('öffnet den Reiter aus `?tab=` (Deep-Link)', async () => {
    await mount('/demo/admin/daten?tab=zwei');
    expect(inhalt()).toBe('zwei');
    expect(
      container.querySelector('[data-testid="admin-tab-zwei"]')?.getAttribute('aria-selected')
    ).toBe('true');
  });

  it('fällt bei unbekanntem oder fehlendem Wert stumm auf den ersten Reiter', async () => {
    await mount('/demo/admin/daten?tab=gibtsnicht');
    expect(inhalt()).toBe('eins');
    act(() => root.unmount());
    container.remove();

    await mount('/demo/admin/daten');
    expect(inhalt()).toBe('eins');
  });

  it('schreibt den Wechsel in die URL, ohne fremde Parameter zu verlieren', async () => {
    const router = await mount('/demo/admin/daten?filter=aktiv');
    await act(async () => {
      (container.querySelector('[data-testid="admin-tab-drei"]') as HTMLButtonElement).click();
    });
    expect(inhalt()).toBe('drei');
    const search = router.state.location.search as Record<string, unknown>;
    expect(search['tab']).toBe('drei');
    expect(search['filter']).toBe('aktiv');
  });

  it('Reiter-Regel `keine`: der Wechsel schreibt nur `{ tab }` — Parameter der vorigen Seite wandern nicht mit (ADR 0452, 0461)', async () => {
    // The case from spike V1: with `?vid=5` from “Agenten” to “Agenten-Skills”, the version dialog
    // of skill 5 would otherwise open. Since ADR 0461 the target tab says that, not the bar.
    tabs = TABS.map((t) => ({ ...t, parameter: 'keine' as const }));
    const router = await mount('/demo/admin/daten?tab=eins&vid=5&edit_id=3');
    await act(async () => {
      (container.querySelector('[data-testid="admin-tab-zwei"]') as HTMLButtonElement).click();
    });
    expect(inhalt()).toBe('zwei');
    expect(router.state.location.search).toEqual({ tab: 'zwei' });
    expect(router.state.location.pathname).toBe('/demo/admin/daten');
  });

  it('Reiter-Regeln je Reiter in einer Leiste: jeder Ziel-Reiter nimmt genau seine Parameter mit (ADR 0461)', async () => {
    // A mixed entry: a tab of the apps that keeps everything (`?app=` of the building blocks), one
    // with a list of its own (`?run=` of “Läufe”) and a page of a bundle without foreign parameters.
    tabs = [
      { key: 'eins', label: 'Eins', Component: Eins },
      { key: 'zwei', label: 'Zwei', Component: Zwei, parameter: ['run'] },
      { key: 'drei', label: 'Drei', Component: Drei, parameter: 'keine' },
    ];
    const router = await mount('/demo/admin/daten?tab=eins&run=action:7&app=dach&vid=5');
    const klick = async (key: string) =>
      act(async () => {
        (container.querySelector(`[data-testid="admin-tab-${key}"]`) as HTMLButtonElement).click();
      });
    await klick('zwei');
    expect(router.state.location.search).toEqual({ tab: 'zwei', run: 'action:7' });
    await klick('drei');
    expect(router.state.location.search).toEqual({ tab: 'drei' });
    await klick('eins');
    expect(router.state.location.search).toEqual({ tab: 'eins' });
  });

  it('sucheNachWechsel: `tab` selbst steht nie in einer Liste, fehlende Parameter entstehen nicht', () => {
    const z = { key: 'z', label: 'Z', Component: Zwei, parameter: ['run', 'tab', 'gibtsnicht'] };
    expect(sucheNachWechsel(z, { tab: 'x', run: 3, filter: 'a' })).toEqual({ tab: 'z', run: 3 });
    expect(sucheNachWechsel({ ...z, parameter: 'alle' }, { tab: 'x', filter: 'a' })).toEqual({
      tab: 'z',
      filter: 'a',
    });
    expect(sucheNachWechsel({ key: 'z', label: 'Z', Component: Zwei }, { a: 1 })).toEqual({
      tab: 'z',
      a: 1,
    });
  });

  it('mountet die Bündel-Route beim Reiterwechsel nicht neu (Spike V1)', async () => {
    await mount('/demo/admin/daten');
    expect(mounts).toBe(1);
    await act(async () => {
      (container.querySelector('[data-testid="admin-tab-zwei"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="admin-tab-drei"]') as HTMLButtonElement).click();
    });
    expect(inhalt()).toBe('drei');
    expect(mounts).toBe(1);
  });

  it('ersetzt den History-Eintrag statt ihn zu stapeln', async () => {
    const router = await mount('/demo/admin/daten');
    const vorher = router.history.length;
    await act(async () => {
      (container.querySelector('[data-testid="admin-tab-zwei"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="admin-tab-drei"]') as HTMLButtonElement).click();
    });
    expect(router.history.length).toBe(vorher);
  });
});

describe('activeTabKey', () => {
  it('nimmt den gewünschten Reiter, wenn es ihn gibt', () => {
    expect(activeTabKey(TABS, 'zwei')).toBe('zwei');
  });

  it('fällt sonst auf den ersten zurück — auch bei Nicht-Zeichenketten', () => {
    expect(activeTabKey(TABS, 'gibtsnicht')).toBe('eins');
    expect(activeTabKey(TABS, undefined)).toBe('eins');
    expect(activeTabKey(TABS, 42)).toBe('eins');
    expect(activeTabKey([], 'egal')).toBe('');
  });
});
