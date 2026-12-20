import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement, act, type ReactElement, type ReactNode } from 'react';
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
import { bestandteilSeitenAdresse, bestandteilSeitenOrt } from '@morfira/zod-schemas';
import { localizeDeep } from '@morfira/token-resolver';

/**
 * **Linking runs** (ADR 0466) — Morfira's side:
 *
 * - The jump “Im Core ansehen” (view in the core) appears **only** if a call of the run went to the core, and
 *   its targets come from the outline (ADR 0461) — including `?rid=`, which the bundle pages read.
 * - The return path from the bundle (agent runs, traces) points to a tab that exists and
 *   keeps `?rid=`; the row action is only on rows with an identifier.
 * - “Läufe” (runs) resolves `?rid=` itself: one run opens, none yields a sentence.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: unknown) =>
      typeof o === 'object' && o !== null && 'count' in o
        ? `${key}:${String((o as { count: unknown }).count)}`
        : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
vi.mock('../features/admin/AdminPageShell.js', () => ({
  default: ({ children }: { children: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../features/admin/monitoring/MonitoringCharts.js', () => ({ default: () => null }));

const antworten = new Map<string, unknown>();
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn(async (pfad: string) => {
      for (const [praefix, daten] of antworten)
        if (pfad.startsWith(praefix)) return { data: daten };
      throw new Error(`unerwartet: ${pfad}`);
    }),
  },
}));

const { coreSpruenge } = await import('../features/admin/monitoring/LaufFaden.js');
const { default: RunDetailModal } = await import('../features/admin/monitoring/RunDetailModal.js');
const { AdminMonitoring } = await import('../features/admin/AdminMonitoring.js');
const { BETRIEB_REITER_PARAMETER } = await import('../features/admin/AdminOperationsHubPage.js');
const { BETRIEB_GRUPPEN } = await import('../features/admin/betrieb-gliederung.js');
const { verwaltungsEintrag } = await import('../features/verwaltung/register.js');

/** What the guard reads from an element of the bundle. */
interface ZeilenAktion {
  label?: string;
  url?: string;
  visibleIf?: unknown;
}
interface BuendelElement {
  ref_name: string;
  config: { defaultValue?: string; options: { rowActions: ZeilenAktion[] } };
  data_source: { endpoint: string; queryParams: Record<string, string> };
}

// The bundle's texts are `$i18n` nodes (Mehrsprachigkeit AP5c); this test finds the row action by
// its German label.
const BUENDEL = localizeDeep(
  JSON.parse(
    readFileSync(
      resolve(
        dirname(fileURLToPath(import.meta.url)),
        '../../../../bundles/core-console/core-console.json'
      ),
      'utf8'
    )
  ),
  'de'
) as { pages: Array<{ slug: string; elements: BuendelElement[] }> };
const element = (seite: string, ref: string) =>
  BUENDEL.pages.find((p) => p.slug === seite)!.elements.find((e) => e.ref_name === ref)!;

const KI_CORE = {
  aufrufe: 2,
  anCore: 1,
  ohnePreis: 0,
  kosten: [{ currency: 'EUR', amount: 0.05 }],
};
const KI_FREMD = { ...KI_CORE, anCore: 0 };

describe('der Sprung in den Core (ADR 0466)', () => {
  it('nur mit einem Aufruf an den Core und nur mit Kennung — sonst kein toter Sprung', () => {
    expect(coreSpruenge('k-1', KI_FREMD)).toEqual([]);
    expect(coreSpruenge(null, KI_CORE)).toEqual([]);
    expect(coreSpruenge('k-1', undefined)).toEqual([]);
    expect(coreSpruenge('k-1', { ...KI_CORE, aufrufe: 0, anCore: 0 })).toEqual([]);
  });

  it('die Ziele kommen aus der Gliederung und tragen die Kennung', () => {
    const s = coreSpruenge('k-1', KI_CORE);
    expect(s.map((x) => x.seite)).toEqual(['traces', 'monitoring']);
    for (const x of s) {
      expect(bestandteilSeitenOrt('core-verwaltung', x.seite)).toBeDefined();
      expect(x.href).toBe(`${bestandteilSeitenAdresse('core-verwaltung', x.seite)}&rid=k-1`);
    }
  });

  it('die Bündelseiten lesen `?rid=` und filtern damit', () => {
    expect(element('traces', 'tr_rid').config.defaultValue).toBe('${params.rid}');
    expect(element('traces', 'tr_table').data_source.endpoint).toContain(
      'request_id=${page.elements.tr_rid.value}'
    );
    expect(element('monitoring', 'runs_rid').config.defaultValue).toBe('${params.rid}');
    expect(element('monitoring', 'runs').data_source.queryParams.request_id).toBe(
      '${page.elements.runs_rid.value}'
    );
  });
});

describe('der Rückweg aus dem Bündel (ADR 0466, Core ADR-074)', () => {
  const rueckwege = () =>
    [element('monitoring', 'runs'), element('traces', 'tr_table')].map(
      (e) => e.config.options.rowActions.find((a) => a.label === 'In Morfira ansehen')!
    );

  it('zeigt auf „Betrieb › Läufe“ — einen Reiter, den es gibt und der `?rid=` behält', () => {
    for (const a of rueckwege()) {
      const ziel = new URL(String(a.url), 'http://x');
      expect(ziel.pathname).toBe('/admin-global/operations');
      expect(verwaltungsEintrag('operations')).toBeDefined();
      const tab = ziel.searchParams.get('tab')!;
      expect(BETRIEB_GRUPPEN.some((g) => g.reiter.includes(tab))).toBe(true);
      expect(BETRIEB_REITER_PARAMETER[tab as 'monitoring']).toContain('rid');
      expect(ziel.searchParams.get('rid')).toBe('${row.request_id}');
    }
  });

  it('nur an Zeilen mit Kennung — bei Agenten-Läufen nur mit Herkunft `apps`', () => {
    const [laeufe, spuren] = rueckwege();
    expect(laeufe!.visibleIf).toEqual([
      { field: 'source', op: '==', value: 'apps' },
      { field: 'request_id', op: 'not_empty' },
    ]);
    expect(spuren!.visibleIf).toEqual([{ field: 'request_id', op: 'not_empty' }]);
  });
});

// ── Gerendert ────────────────────────────────────────────────────────────────────────────────────
let container: HTMLDivElement | undefined;
let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  antworten.clear();
});

async function zeige(Komponente: () => ReactElement | null, adresse: string) {
  const rootRoute = createRootRoute({ component: Outlet });
  const seite = createRoute({
    getParentRoute: () => rootRoute,
    path: '/admin-global/operations',
    component: Komponente,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([seite]),
    history: createMemoryHistory({ initialEntries: [adresse] }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(RouterProvider, { router: router as never })
      ) as ReactElement
    );
  });
  for (let i = 0; i < 4; i++) await act(async () => {});
}
const $ = (sel: string) => container!.querySelector(sel);
/** Waits until `sel` appears (router and queries need a few ticks). */
async function bis(sel: string) {
  for (let i = 0; i < 40 && !$(sel); i++) await act(async () => {});
}

const DETAIL = {
  kind: 'workflow',
  id: 31,
  objectName: 'Mahnlauf',
  appId: null,
  appName: null,
  status: 'success',
  startedBy: 'system:cron',
  requestId: '6f1f2c58-0000-4000-8000-000000000001',
  error: null,
  startedAt: null,
  finishedAt: null,
  durationMs: 10,
  steps: [],
};

describe('der Drilldown eines Laufs', () => {
  it('zeigt die Kennung zum Kopieren, Kosten und den Sprung — mit Aufruf an den Core', async () => {
    antworten.set('/api/admin/monitoring/runs/workflow/31', { ...DETAIL, ki: KI_CORE });
    await zeige(
      () => createElement(RunDetailModal, { kind: 'workflow', id: 31, onClose: () => {} }),
      '/admin-global/operations?tab=monitoring'
    );
    await bis('[data-testid="lauf-kennung"]');
    expect($('[data-testid="lauf-kennung"]')?.textContent).toBe(DETAIL.requestId);
    expect($('[data-testid="lauf-kennung-kopieren"]')).not.toBeNull();
    expect($('[data-testid="lauf-ki-kosten"]')?.textContent).toMatch(/0,05/);
    const href = $('[data-testid="lauf-core-traces"]')?.getAttribute('href');
    expect(href).toBe(
      `${bestandteilSeitenAdresse('core-verwaltung', 'traces')}&rid=${DETAIL.requestId}`
    );
    expect($('[data-testid="lauf-core-monitoring"]')?.getAttribute('href')).toContain(
      `tab=monitoring&rid=${DETAIL.requestId}`
    );
  });

  it('ohne Aufruf an den Core: Kosten ja, Sprung nein', async () => {
    antworten.set('/api/admin/monitoring/runs/workflow/31', { ...DETAIL, ki: KI_FREMD });
    await zeige(
      () => createElement(RunDetailModal, { kind: 'workflow', id: 31, onClose: () => {} }),
      '/admin-global/operations?tab=monitoring'
    );
    await bis('[data-testid="lauf-ki"]');
    expect($('[data-testid="lauf-ki"]')).not.toBeNull();
    expect($('[data-testid="lauf-core-traces"]')).toBeNull();
    expect($('[data-testid="lauf-core-monitoring"]')).toBeNull();
  });
});

describe('„Läufe“ löst `?rid=` auf', () => {
  const UEBERSICHT = {
    range: '24h',
    appId: null,
    generatedAt: '',
    actions: { total: 0, success: 0, error: 0, running: 0, avgMs: 0 },
    workflows: { total: 0, success: 0, error: 0, running: 0, avgMs: 0 },
    auditCount: 0,
    sse: { users: 0, connections: 0 },
    actionRunsByStatus: [],
    workflowRunsByStatus: [],
    timeSeries: [],
    byApp: [],
    topFailingActions: [],
    slowestActions: [],
    stepFailures: [],
    auditByAction: [],
    auditByUser: [],
    recentFailures: [],
  };

  it('genau ein Lauf: er öffnet sich', async () => {
    antworten.set('/api/admin/monitoring/runs?rid=', [
      { kind: 'workflow', id: 31, objectName: 'Mahnlauf', status: 'success', startedAt: null },
    ]);
    antworten.set('/api/admin/monitoring/runs/workflow/31', { ...DETAIL, ki: KI_CORE });
    antworten.set('/api/admin/monitoring?', UEBERSICHT);
    antworten.set('/api/admin/apps', []);
    await zeige(AdminMonitoring, `/admin-global/operations?tab=monitoring&rid=${DETAIL.requestId}`);
    await bis('[data-testid="lauf-kennung"]');
    expect($('[data-testid="kennungs-laeufe"]')?.textContent).toContain('Mahnlauf');
    expect($('[data-testid="lauf-kennung"]')?.textContent).toBe(DETAIL.requestId);
  });

  it('kein Lauf: ein Satz statt einer leeren Seite', async () => {
    antworten.set('/api/admin/monitoring/runs?rid=', []);
    antworten.set('/api/admin/monitoring?', UEBERSICHT);
    antworten.set('/api/admin/apps', []);
    await zeige(AdminMonitoring, '/admin-global/operations?tab=monitoring&rid=fremd-1');
    await bis('[data-testid="kennungs-laeufe-leer"]');
    expect($('[data-testid="kennungs-laeufe-leer"]')).not.toBeNull();
    expect($('[data-testid="lauf-kennung"]')).toBeNull();
  });
});
