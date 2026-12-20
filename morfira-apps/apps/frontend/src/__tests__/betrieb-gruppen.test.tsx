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
 * **Administration › Operations in four groups** (ADR 0461) — rendered with a
 * real router, the nine tab components replaced by dummies. What is secured here:
 *
 * - **Four groups, vertical secondary navigation** instead of one row of tabs, in the order of the list
 *   next to the bundle (`betrieb-gliederung.ts`); on the phone the same tabs as a selection.
 * - **All previous tabs stay reachable, none twice** — with unchanged addresses
 *   (`?tab=backups`, `?tab=monitoring`, `?tab=diagnose` open what they always opened).
 * - **The setup** is a tab as long as it is open; once done, it disappears, and
 *   `?tab=setup` leads via the tab alias to the operations check — with `replace`, Back without a loop.
 * - **An unknown tab** falls back to the first as before, without a redirect.
 * - **Tab rule per tab:** only “Läufe” (runs) takes `?run=` along.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
// Nobody renders the pages of a built-in part here — the renderer stays outside.
vi.mock('../features/page-viewer/PageRenderer.js', () => ({ PageRenderer: () => null }));

let setup: { complete: boolean } | undefined;
let check: { ampel: 'gruen' | 'gelb' | 'rot' } | undefined;

const attrappe = (name: string) => () => createElement('p', { 'data-testid': 'inhalt' }, name);
vi.mock('../features/admin/AdminSetup.js', () => ({
  default: attrappe('setup'),
  useSetupStatus: () => ({ data: setup }),
}));
vi.mock('../features/admin/AdminBetriebsCheck.js', () => ({
  default: attrappe('check'),
  useBetriebsCheck: () => ({ data: check }),
}));
vi.mock('../features/admin/AdminMonitoring.js', () => ({
  AdminMonitoring: attrappe('monitoring'),
}));
vi.mock('../features/admin/AdminAiUsage.js', () => ({ default: attrappe('ai-usage') }));
vi.mock('../features/admin/AdminStatusbericht.js', () => ({ default: attrappe('betreuung') }));
vi.mock('../features/admin/AdminLeitstand.js', () => ({ default: attrappe('leitstand') }));
vi.mock('../features/admin/AdminOperations.js', () => ({ AdminOperations: attrappe('ops') }));
vi.mock('../features/admin/AdminBackups.js', () => ({ AdminBackups: attrappe('backups') }));
vi.mock('../features/admin/AdminRetention.js', () => ({ default: attrappe('retention') }));
vi.mock('../features/admin/db-console/AdminDbConsole.js', () => ({
  default: attrappe('diagnose'),
}));
vi.mock('../features/admin/db-console/DbHealthPanel.js', () => ({
  default: attrappe('db-health'),
}));

const { default: AdminOperationsHubPage } =
  await import('../features/admin/AdminOperationsHubPage.js');
const { BETRIEB_GRUPPEN, BETRIEB_REITER_TITEL, betriebsGruppeDes } =
  await import('../features/admin/betrieb-gliederung.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

/** The tabs of “Betrieb” before ADR 0461 — in the order of the old tab row. */
const BISHER = [
  'check',
  'setup',
  'monitoring',
  'ai-usage',
  'ops',
  'backups',
  'retention',
  'diagnose',
  'db-health',
];

/** Tabs of the apps that have been added since: “Was sieht mein Betreuer?” (ADR 0513) under “Zustand” (health). */
const NEU = ['betreuung', 'leitstand'];

/**
 * Today: plus the Core's budgets under “KI-Kosten” (ADR 0462) — a page of the bundle, not a tab
 * of the apps (`BETRIEB_REITER_TITEL` does not know it).
 */
const HEUTE = [...BISHER, ...NEU, 'core-budgets'];

let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeEach(() => {
  setup = { complete: false };
  check = { ampel: 'gelb' };
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

async function zeige(...eintraege: string[]) {
  const rootRoute = createRootRoute({ component: Outlet });
  const start = createRoute({
    getParentRoute: () => rootRoute,
    path: '/start',
    component: () => null,
  });
  const betrieb = createRoute({
    getParentRoute: () => rootRoute,
    path: '/admin-global/operations',
    component: AdminOperationsHubPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([start, betrieb]),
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
  for (let i = 0; i < 3; i++) await act(async () => {});
  return router;
}

const $ = (sel: string) => container!.querySelector(sel);
const $$ = (sel: string) => [...container!.querySelectorAll(sel)];
const inhalt = () => $('[data-testid="inhalt"]')?.textContent;
const reiterKeys = () =>
  $$('[role="tab"]').map((t) => t.getAttribute('data-testid')!.replace('admin-tab-', ''));

describe('Betrieb: vier Gruppen mit senkrechter Zweitnavigation (ADR 0461, B3)', () => {
  it('die Liste: jede bisherige Reiter-Adresse steht in genau einer Gruppe, dazu der Statusbericht und die Budgets des Core', () => {
    const alle = BETRIEB_GRUPPEN.flatMap((g) => [...g.reiter]);
    expect([...alle].sort()).toEqual([...HEUTE].sort());
    expect(new Set(alle).size).toBe(alle.length);
    expect(Object.keys(BETRIEB_REITER_TITEL).sort()).toEqual([...BISHER, ...NEU].sort());
    expect(BETRIEB_GRUPPEN.map((g) => g.key)).toEqual([
      'zustand',
      'sicherung',
      'ki-kosten',
      'werkzeuge',
    ]);
    expect(betriebsGruppeDes('check')?.key).toBe('zustand');
    expect(betriebsGruppeDes('diagnose')?.key).toBe('werkzeuge');
    expect(betriebsGruppeDes('betreuung')?.key).toBe('zustand');
    // Next to the apps' consumption, where phase 3 brings both counting points together (ADR 0462).
    expect(betriebsGruppeDes('core-budgets')?.reiter).toEqual(['ai-usage', 'core-budgets']);
  });

  it('Gruppen als Überschriften, Reiter darunter — alle zwölf erreichbar, keiner doppelt', async () => {
    await zeige('/admin-global/operations');
    expect($('[data-testid="admin-zweitnavigation"]')).not.toBeNull();
    // No horizontal row of tabs any more.
    expect(
      $$('[role="tablist"]').every((l) => l.getAttribute('aria-orientation') === 'vertical')
    ).toBe(true);
    const gruppen = $$('[data-testid^="admin-tab-gruppe-"]');
    expect(gruppen.map((g) => g.getAttribute('data-testid'))).toEqual([
      'admin-tab-gruppe-zustand',
      'admin-tab-gruppe-sicherung',
      'admin-tab-gruppe-ki-kosten',
      'admin-tab-gruppe-werkzeuge',
    ]);
    expect(gruppen[0]?.querySelector('p')?.textContent).toBe('verwaltung.betrieb.gruppe.zustand');
    const keys = reiterKeys();
    expect([...keys].sort()).toEqual([...HEUTE].sort());
    expect(new Set(keys).size).toBe(keys.length);
    // Per group the tabs of the list, in their order.
    for (const g of BETRIEB_GRUPPEN) {
      const inGruppe = [
        ...container!.querySelectorAll(`[data-testid="admin-tab-gruppe-${g.key}"] [role="tab"]`),
      ].map((t) => t.getAttribute('data-testid')!.replace('admin-tab-', ''));
      expect(inGruppe, g.key).toEqual([...g.reiter]);
    }
    // The first tab is the operations check.
    expect(inhalt()).toBe('check');
  });

  it('auf dem Telefon: dieselben Reiter als Auswahl mit Gruppen', async () => {
    const router = await zeige('/admin-global/operations?tab=ops');
    const auswahl = $('[data-testid="admin-tab-auswahl"]') as HTMLSelectElement;
    expect(auswahl.value).toBe('ops');
    expect([...auswahl.querySelectorAll('optgroup')].map((g) => g.getAttribute('label'))).toEqual(
      BETRIEB_GRUPPEN.map((g) => g.titelKey)
    );
    expect([...auswahl.querySelectorAll('option')].map((o) => o.value).sort()).toEqual(
      [...HEUTE].sort()
    );
    await act(async () => {
      auswahl.value = 'backups';
      auswahl.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(router.state.location.search).toEqual({ tab: 'backups' });
    expect(inhalt()).toBe('backups');
  });

  it.each(['backups', 'monitoring', 'diagnose', 'ai-usage', 'retention', 'db-health', 'ops'])(
    'die alte Adresse ?tab=%s öffnet ihren Reiter — die Schlüssel blieben',
    async (tab) => {
      const router = await zeige(`/admin-global/operations?tab=${tab}`);
      expect(inhalt()).toBe(tab);
      expect(router.state.location.search).toEqual({ tab });
    }
  );

  it('„Budgets im Core“ sagt in einem Satz, was sie begrenzen (ADR 0463)', async () => {
    await zeige('/admin-global/operations?tab=core-budgets');
    expect($('[data-testid="ki-kosten-satz"]')?.textContent).toBe('kiKosten.satz.budgets');
    // The sentence stands only above the Core page, not above the apps' consumption.
    await zeige('/admin-global/operations?tab=ai-usage');
    expect($('[data-testid="ki-kosten-satz"]')).toBeNull();
  });

  it('ein unbekannter Reiter fällt auf den ersten — ohne Weiterleitung', async () => {
    const router = await zeige('/admin-global/operations?tab=gibtsnicht');
    expect(inhalt()).toBe('check');
    expect(router.state.location.search).toEqual({ tab: 'gibtsnicht' });
  });

  it('Reiter-Regel: „Läufe“ nimmt `?run=` mit, die übrigen nichts', async () => {
    const router = await zeige('/admin-global/operations?tab=monitoring&run=action:7&x=1');
    await act(async () => {
      ($('[data-testid="admin-tab-backups"]') as HTMLButtonElement).click();
    });
    expect(router.state.location.search).toEqual({ tab: 'backups' });
    act(() => root?.unmount());
    container?.remove();
    const zwei = await zeige('/admin-global/operations?tab=check&run=action:7');
    await act(async () => {
      ($('[data-testid="admin-tab-monitoring"]') as HTMLButtonElement).click();
    });
    expect(zwei.state.location.search).toEqual({ tab: 'monitoring', run: 'action:7' });
  });
});

describe('Die Inbetriebnahme: Reiter, solange sie offen ist (ADR 0461, B3)', () => {
  it('offen: ein Reiter unter „Zustand“, direkt nach dem Betriebs-Check', async () => {
    await zeige('/admin-global/operations?tab=setup');
    expect(inhalt()).toBe('setup');
    const zustand = [
      ...container!.querySelectorAll('[data-testid="admin-tab-gruppe-zustand"] [role="tab"]'),
    ].map((t) => t.getAttribute('data-testid'));
    expect(zustand.slice(0, 2)).toEqual(['admin-tab-check', 'admin-tab-setup']);
  });

  it('noch nicht geladen: der Reiter bleibt — ein Lesezeichen leitet nicht vorschnell um', async () => {
    setup = undefined;
    const router = await zeige('/admin-global/operations?tab=setup');
    expect(inhalt()).toBe('setup');
    expect(router.state.location.search).toEqual({ tab: 'setup' });
  });

  it('erledigt: kein Reiter mehr, ?tab=setup führt mit replace zum Betriebs-Check, Zurück ohne Schleife', async () => {
    setup = { complete: true };
    check = { ampel: 'gruen' };
    const router = await zeige('/start', '/admin-global/operations?tab=setup');
    expect(reiterKeys()).not.toContain('setup');
    expect(router.state.location.pathname).toBe('/admin-global/operations');
    expect(router.state.location.search).toEqual({ tab: 'check' });
    expect(inhalt()).toBe('check');
    // The checkmark on the operations check stays.
    expect($('[data-testid="admin-tab-check"] svg')).not.toBeNull();
    // Replaced, not stacked: two entries as at the start, and Back leads behind the old address.
    expect(router.history.length).toBe(2);
    await act(async () => {
      router.history.back();
    });
    for (let i = 0; i < 3; i++) await act(async () => {});
    expect(router.state.location.pathname).toBe('/start');
  });
});
