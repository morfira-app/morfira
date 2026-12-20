import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * The overview pages of the administration (ADR 0433) — rendered, with a real query cache and a
 * faked `api.get` per address. What is pinned down here:
 *
 * - The tiles come **from the registry**: exactly the visible entries of the level without the
 *   overview, in menu order, with the menu's target.
 * - A notice appears **only when there is cause** (demo data > 0, sources there and none released); without
 *   cause “Nichts zu tun” (nothing to do).
 * - **If a query fails, only its block drops out** — the other values, notices and tiles
 *   stay, and “Nichts zu tun” is then not claimed.
 * - **The app manager without instance admin** gets no overview, but his page — and not a
 *   single query goes out.
 * - **The instance overview works without an app in the address**: no query for an app.
 */

const params: { appSlug?: string } = {};
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    search,
    ...rest
  }: { children: ReactNode; to: string; search?: { tab?: string } } & Record<string, unknown>) =>
    createElement('a', { href: search?.tab ? `${to}?tab=${search.tab}` : to, ...rest }, children),
  Navigate: ({ to }: { to: string }) => createElement('p', { 'data-testid': 'umgeleitet' }, to),
  useParams: () => params,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o?.['anzahl'] !== undefined ? `${key}:${String(o['anzahl'])}` : key,
    i18n: { language: 'de' },
  }),
}));

type Antwort = unknown | Error;
let antworten: Record<string, Antwort> = {};
const aufrufe: string[] = [];
vi.mock('../lib/api-client.js', () => ({
  api: {
    get: vi.fn((url: string) => {
      aufrufe.push(url);
      const a = antworten[url];
      if (a === undefined) return Promise.reject(new Error(`unerwartet: ${url}`));
      return a instanceof Error ? Promise.reject(a) : Promise.resolve(a);
    }),
  },
}));

const { default: VerwaltungUebersicht } =
  await import('../features/verwaltung/VerwaltungUebersicht.js');
const { VerwaltungsUmfeldKontext } = await import('../features/verwaltung/modus.js');
const { uebersichtsKacheln } = await import('../features/verwaltung/register.js');

const ADMIN = { istAdmin: true, darfAppVerwalten: true };
const VERWALTER = { istAdmin: false, darfAppVerwalten: true };

/** What the app overview asks for the app `demo` (id 7) — everything in order, nothing to do. */
function appAntworten(): Record<string, Antwort> {
  return {
    '/api/apps': { data: [{ id: 7, slug: 'demo', name: 'Demo-Betrieb', meta: {} }] },
    '/api/features': { data: { ai: true } },
    '/api/admin/apps/7/pages': {
      data: [
        { id: 1, is_active: true },
        { id: 2, is_active: true },
        { id: 3, is_active: false },
      ],
    },
    '/api/admin/apps/7/records/collections': {
      data: [
        { collection: 'kunden', count: 3 },
        { collection: 'auftraege', count: 0 },
      ],
    },
    '/api/apps/7/rollen': {
      data: {
        rollen: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }],
        personen: [{ username: 'meister' }],
        seiten: [],
        hinweise: [],
      },
    },
    '/api/admin/apps/7/records/demo': { data: { tabellen: {} } },
    '/api/admin/apps/7/assistant/views': { data: [{ key: 'kunden', released: true }] },
    '/api/admin/nav-status?appId=7': {
      data: { openAccessRequests: 0, activeAlerts: 0, offeneBetriebspunkte: 0 },
    },
  };
}

/** What the instance overview asks for — without an app in the address. */
function instanzAntworten(): Record<string, Antwort> {
  return {
    '/api/apps': { data: [{ id: 7, slug: 'demo', name: 'Demo-Betrieb', meta: {} }] },
    '/api/admin/operations/check': {
      data: {
        ergebnisse: [
          { key: 'anmeldung', thema: 'sicherheit', schwere: 'muss', status: 'todo' },
          { key: 'updates', thema: 'updates', schwere: 'sollte', status: 'warn' },
        ],
        ampel: 'rot',
        offenMuss: 1,
        offen: 2,
        geprueftAm: '2026-11-11T02:00:00.000Z',
      },
    },
    '/api/admin/operations': {
      data: {
        status: {
          disks: [
            { key: 'backups', totalBytes: 2 ** 30 * 100, freeBytes: 2 ** 30 * 40, usedPercent: 60 },
          ],
          backup: {
            configured: true,
            lastSuccessAt: new Date(Date.now() - 3 * 3600e3).toISOString(),
          },
        },
      },
    },
    '/api/admin/db-health': {
      data: { available: true, connections: [{ anzahl: 20 }, { anzahl: 3 }], maxConnections: 100 },
    },
    '/api/admin/apps': {
      data: [
        { id: 7, slug: 'demo', isActive: true },
        { id: 8, slug: 'alt', isActive: false },
      ],
    },
    '/api/admin/global/llm-connections': { data: { connections: [{}, {}, {}] } },
    '/api/admin/nav-status': {
      data: { openAccessRequests: 0, activeAlerts: 0, offeneBetriebspunkte: 1 },
    },
    // Setup: Knowledge is released — no notice (ADR 0453).
    '/api/admin/operations/setup': {
      data: {
        steps: [{ key: 'wissen', status: 'ok', detail: '3' }],
        openCount: 0,
        complete: true,
      },
    },
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  aufrufe.length = 0;
  antworten = {};
  delete params.appSlug;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

async function zeige(
  ebene: 'app' | 'instanz',
  rechte: { istAdmin: boolean; darfAppVerwalten: boolean; istBestandteil?: boolean }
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
          { value: { rechte, rueckApp: null, instanzName: 'Morfira' } },
          createElement(VerwaltungUebersicht, { ebene })
        )
      )
    );
  });
  // Queries answer asynchronously, dependent ones (app → pages) only a round later — a few
  // passes of the event loop until nothing more follows.
  for (let i = 0; i < 15; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const $ = (sel: string) => container!.querySelector(sel);
const $$ = (sel: string) => [...container!.querySelectorAll(sel)];
const text = (sel: string) => $(sel)?.textContent ?? null;

describe('Übersicht „Diese App“', () => {
  it('Kacheln aus dem Register, mit Ziel und Kennzahl; ohne Anlass „Nichts zu tun“', async () => {
    params.appSlug = 'demo';
    antworten = appAntworten();
    await zeige('app', ADMIN);

    const kacheln = $$('[data-testid^="uebersicht-kachel-"]');
    expect(
      kacheln.map((k) => k.getAttribute('data-testid')?.replace('uebersicht-kachel-', ''))
    ).toEqual(uebersichtsKacheln('app', ADMIN).map((e) => e.key));
    expect($('[data-testid="uebersicht-kachel-overview"]')).toBeNull();
    expect($('[data-testid="uebersicht-kachel-data"]')?.getAttribute('href')).toBe(
      '/demo/admin/data'
    );
    // Pages count only active ones; tables all; people and roles from the app's roles.
    expect(text('[data-testid="uebersicht-kachel-page-builder"]')).toContain(
      'verwaltung.uebersicht.seiten:2'
    );
    expect(text('[data-testid="uebersicht-kachel-data"]')).toContain(
      'verwaltung.uebersicht.tabellen:2'
    );
    expect(text('[data-testid="uebersicht-kachel-access"]')).toContain(
      'verwaltung.uebersicht.personenKurz:1 · verwaltung.uebersicht.fachrollen:4'
    );
    // Title and metrics in the frame.
    expect(text('h1')).toBe('verwaltung.uebersicht.kopf');
    expect(text('[data-testid="verwaltung-rahmen"]')).toContain('verwaltung.uebersicht.personen:1');

    expect($('[data-testid^="uebersicht-hinweis-"]')).toBeNull();
    expect($('[data-testid="uebersicht-nichts-zu-tun"]')).not.toBeNull();
  });

  it('ein Hinweis steht nur bei Anlass — mit Sprung in den richtigen Reiter', async () => {
    params.appSlug = 'demo';
    antworten = {
      ...appAntworten(),
      '/api/admin/apps/7/records/demo': { data: { tabellen: { kunden: 40, auftraege: 45 } } },
      '/api/admin/apps/7/assistant/views': {
        data: [
          { key: 'kunden', released: false },
          { key: 'auftraege', released: false },
        ],
      },
    };
    await zeige('app', ADMIN);

    expect(text('[data-testid="uebersicht-hinweis-demo"]')).toContain(
      'verwaltung.uebersicht.hinweis.demo:85'
    );
    expect($('[data-testid="uebersicht-hinweis-demo"] a')?.getAttribute('href')).toBe(
      '/demo/admin/data?tab=database'
    );
    expect($('[data-testid="uebersicht-hinweis-ansichten"] a')?.getAttribute('href')).toBe(
      '/demo/admin/access?tab=assistant-views'
    );
    expect($('[data-testid="uebersicht-nichts-zu-tun"]')).toBeNull();
  });

  it('ohne Quellen für den Assistenten ist „keine Ansicht freigegeben“ kein Anlass', async () => {
    params.appSlug = 'demo';
    antworten = { ...appAntworten(), '/api/admin/apps/7/assistant/views': { data: [] } };
    await zeige('app', ADMIN);
    expect($('[data-testid="uebersicht-hinweis-ansichten"]')).toBeNull();
    expect($('[data-testid="uebersicht-nichts-zu-tun"]')).not.toBeNull();
  });

  it('ein Bestandteil (Wissen) hat keine Ansichten zum Freigeben — kein Hinweis, keine Abfrage (Phase 5)', async () => {
    params.appSlug = 'demo';
    antworten = {
      ...appAntworten(),
      '/api/admin/apps/7/assistant/views': { data: [{ key: 'kunden', released: false }] },
    };
    aufrufe.length = 0;
    await zeige('app', { ...ADMIN, istBestandteil: true });
    expect($('[data-testid="uebersicht-hinweis-ansichten"]')).toBeNull();
    expect(aufrufe).not.toContain('/api/admin/apps/7/assistant/views');
    // Counterpart: the same response on a customer's app is a cause.
    await zeige('app', ADMIN);
    expect($('[data-testid="uebersicht-hinweis-ansichten"]')).not.toBeNull();
  });

  it('eine gescheiterte Abfrage nimmt nur ihren Block mit', async () => {
    params.appSlug = 'demo';
    antworten = {
      ...appAntworten(),
      '/api/admin/apps/7/records/collections': new Error('500'),
      '/api/admin/apps/7/records/demo': new Error('500'),
    };
    await zeige('app', ADMIN);

    // The table metric is missing — on the tile and in the frame —, everything else is there.
    expect(
      $('[data-testid="uebersicht-kachel-data"] [data-testid="uebersicht-wert-fehler"]')
    ).not.toBeNull();
    expect(text('[data-testid="uebersicht-kachel-page-builder"]')).toContain(
      'verwaltung.uebersicht.seiten:2'
    );
    expect($$('[data-testid^="uebersicht-kachel-"]')).toHaveLength(6);
    // The demo data could not be checked: no “Nichts zu tun”, but the honest sentence.
    expect($('[data-testid="uebersicht-hinweise-fehler"]')).not.toBeNull();
    expect($('[data-testid="uebersicht-nichts-zu-tun"]')).toBeNull();
  });
});

describe('Rechte: der App-Verwalter ohne Instanz-Admin (ADR 0333)', () => {
  it('bekommt keine Übersicht, sondern seine Seite — und keine Abfrage geht hinaus', async () => {
    params.appSlug = 'demo';
    antworten = appAntworten();
    await zeige('app', VERWALTER);
    expect(text('[data-testid="umgeleitet"]')).toBe('/demo/admin/rollen');
    expect($('[data-testid="verwaltung-uebersicht-app"]')).toBeNull();
    expect(aufrufe).toEqual([]);
  });

  it('die Instanz-Übersicht bleibt ihm ganz verschlossen', async () => {
    antworten = instanzAntworten();
    await zeige('instanz', VERWALTER);
    expect($('[data-testid="verwaltung-uebersicht-gesperrt"]')).not.toBeNull();
    expect(aufrufe).toEqual([]);
  });
});

describe('Übersicht „Instanz“', () => {
  it('Band des Betriebs-Checks, drei Betriebswerte, Kacheln — ohne App in der Adresse', async () => {
    antworten = instanzAntworten();
    await zeige('instanz', ADMIN);

    const band = $('[data-testid="uebersicht-betriebsband"]');
    expect(band?.getAttribute('data-ampel')).toBe('rot');
    expect(band?.textContent).toContain('betriebsCheck.ampel.rot');
    // The first open item is the important one, not the first of the list.
    expect(band?.textContent).toContain('verwaltung.uebersicht.bandText');
    expect(band?.querySelector('a')?.getAttribute('href')).toBe(
      '/admin-global/operations?tab=check'
    );

    expect(text('[data-testid="uebersicht-wert-verbindungen"]')).toContain(
      'verwaltung.uebersicht.wert.verbindungenWert'
    );
    expect(text('[data-testid="uebersicht-wert-ablage"]')).toContain('60');
    expect($('[data-testid="uebersicht-wert-sicherung"] strong')?.textContent).toMatch(/3/);

    const kacheln = $$('[data-testid^="uebersicht-kachel-"]');
    expect(
      kacheln.map((k) => k.getAttribute('data-testid')?.replace('uebersicht-kachel-', ''))
    ).toEqual(uebersichtsKacheln('instanz', ADMIN).map((e) => e.key));
    expect(text('[data-testid="uebersicht-kachel-apps"]')).toContain(
      'verwaltung.uebersicht.appsAktivKurz:1'
    );
    // The cross-app AI connections are under “KI & Wissen › KI-Modelle” (ADR 0462) —
    // their number is there, no longer on “Verbindungen”.
    expect(text('[data-testid="uebersicht-kachel-ai-models"]')).toContain(
      'verwaltung.uebersicht.kiVerbindungen:3'
    );
    expect(text('[data-testid="uebersicht-kachel-connections"]')).not.toContain(
      'verwaltung.uebersicht.kiVerbindungen'
    );
    expect(text('[data-testid="uebersicht-kachel-operations"]')).toContain(
      'verwaltung.uebersicht.betriebMuss:1'
    );
    // Every tile leads to the one, app-less address of its entry (ADR 0434).
    expect($('[data-testid="uebersicht-kachel-settings"]')?.getAttribute('href')).toBe(
      '/admin-global/settings'
    );
    expect($('[data-testid="uebersicht-kachel-building-blocks"]')?.getAttribute('href')).toBe(
      '/admin-global/building-blocks'
    );
    expect($('[data-testid="uebersicht-kachel-workflows"]')?.getAttribute('href')).toBe(
      '/admin-global/workflows'
    );
    // No query is directed at an app.
    expect(aufrufe.filter((u) => /\/apps\/\d+/.test(u) || u.includes('appId='))).toEqual([]);
  });

  it('scheitert der Datenbank-Zustand, fehlt nur dieser Wert', async () => {
    antworten = { ...instanzAntworten(), '/api/admin/db-health': new Error('403') };
    await zeige('instanz', ADMIN);
    expect(
      $('[data-testid="uebersicht-wert-verbindungen"] [data-testid="uebersicht-wert-fehler"]')
    ).not.toBeNull();
    expect($('[data-testid="uebersicht-betriebsband"]')?.getAttribute('data-ampel')).toBe('rot');
    expect(
      $('[data-testid="uebersicht-wert-sicherung"] [data-testid="uebersicht-wert-fehler"]')
    ).toBeNull();
    // Seven areas (since ADR 0465 with “Benachrichtigungen”), plus the six tiles “KI & Wissen”.
    expect($$('[data-testid^="uebersicht-kachel-"]')).toHaveLength(13);
    const gruppen = [...container!.querySelectorAll('section')].map((s) => ({
      titel: s.querySelector('h2')?.textContent,
      kacheln: [...s.querySelectorAll('[data-testid^="uebersicht-kachel-"]')].map((k) =>
        k.getAttribute('data-testid')
      ),
    }));
    const ki = gruppen.find((g) => g.titel === 'verwaltung.abschnitt.ki');
    expect(ki?.kacheln).toEqual([
      'uebersicht-kachel-ai-operations',
      'uebersicht-kachel-ai-models',
      'uebersicht-kachel-ai-agents',
      'uebersicht-kachel-ai-extensions',
      'uebersicht-kachel-ai-knowledge',
      'uebersicht-kachel-ai-settings',
    ]);
    // The other seven are before them, without an AI tile in between.
    expect(gruppen.find((g) => g.titel === 'verwaltung.uebersicht.bereiche')?.kacheln).toHaveLength(
      7
    );
  });

  it('scheitert der Betriebs-Check, steht statt des Bands ein Satz — der Rest bleibt', async () => {
    antworten = { ...instanzAntworten(), '/api/admin/operations/check': new Error('500') };
    await zeige('instanz', ADMIN);
    expect($('[data-testid="uebersicht-betriebsband"]')?.getAttribute('data-zustand')).toBe(
      'fehler'
    );
    expect(text('[data-testid="uebersicht-wert-verbindungen"]')).toContain('verbindungenWert');
  });

  describe('Wissen (ADR 0453)', () => {
    it('noch niemandem freigegeben: ein Hinweis mit Sprung zu den Rollen von Wissen', async () => {
      antworten = {
        ...instanzAntworten(),
        '/api/admin/operations/setup': {
          data: {
            steps: [{ key: 'wissen', status: 'warn', href: '/wissen/admin/access?tab=roles' }],
            openCount: 0,
            complete: true,
          },
        },
      };
      await zeige('instanz', ADMIN);
      const hinweis = $('[data-testid="uebersicht-wissen-hinweis"]');
      expect(hinweis?.textContent).toContain('verwaltung.uebersicht.wissenHinweis');
      expect(hinweis?.querySelector('a')?.getAttribute('href')).toBe(
        '/wissen/admin/access?tab=roles'
      );
    });

    it('freigegeben — oder die Inbetriebnahme antwortet nicht: kein Hinweis', async () => {
      antworten = instanzAntworten();
      await zeige('instanz', ADMIN);
      expect($('[data-testid="uebersicht-wissen-hinweis"]')).toBeNull();
      act(() => root?.unmount());
      container?.remove();
      antworten = { ...instanzAntworten(), '/api/admin/operations/setup': new Error('500') };
      await zeige('instanz', ADMIN);
      expect($('[data-testid="uebersicht-wissen-hinweis"]')).toBeNull();
      expect($('[data-testid="uebersicht-betriebsband"]')).not.toBeNull();
    });

    it('„Apps aktiv“ zählt weder Wissen noch die Core-Verwaltung — beide kommen mit der Software', async () => {
      antworten = {
        ...instanzAntworten(),
        '/api/admin/apps': {
          data: [
            { id: 7, slug: 'demo', isActive: true },
            { id: 252, slug: 'wissen', isActive: true, systemKey: 'wissen' },
            { id: 186, slug: 'core-console', isActive: true, systemKey: 'core-verwaltung' },
          ],
        },
      };
      await zeige('instanz', ADMIN);
      expect(text('[data-testid="uebersicht-kachel-apps"]')).toContain(
        'verwaltung.uebersicht.appsAktivKurz:1'
      );
    });
  });
});
