import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  createRootRoute,
  createRouter,
  createMemoryHistory,
  RouterProvider,
} from '@tanstack/react-router';
import { bestandteilSeitenAdresse } from '@morfira/zod-schemas';

/**
 * **Counterparts between “Ganze Instanz” (whole instance) and “KI & Wissen” (AI & knowledge)** (ADR 0459, E8 step 1).
 *
 * The promises:
 * - **No dead jump.** Every target is an address that exists: the AI page is in the
 *   outline and in the bundle, the instance tab in the register and in its bundle.
 * - **Both directions, where intended.** Every pair has its reference on the instance page in code;
 *   the AI page reads the list in the frame (`bestandteil-eintrag-seite.test.tsx`).
 * - **The signpost names the name the target carries** — the AI page the title from the bundle,
 *   the instance tab the key with which its bundle labels the tab bar.
 * - **Every secret of a built-in part** says where to see it in the Core.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));

const {
  GEGENSTUECKE,
  GEHEIMNIS_GEGENSTUECKE,
  BESTANDTEIL_GEHEIMNISSE,
  gegenstueckeDerKiSeite,
  instanzZiel,
  kiZiel,
} = await import('../features/verwaltung/gegenstuecke.js');
const { verwaltungsEintrag } = await import('../features/verwaltung/register.js');
const { BETRIEB_GRUPPEN, BETRIEB_REITER_TITEL, istBetriebsReiter } =
  await import('../features/admin/betrieb-gliederung.js');
const { default: GegenstueckVerweis, KiSeitenVerweis } =
  await import('../features/verwaltung/GegenstueckVerweis.js');

const HERE = dirname(fileURLToPath(import.meta.url));
const FEATURES = resolve(HERE, '../features');
const ADMIN = join(FEATURES, 'admin');
const LOCALES = resolve(HERE, '../locales');
const BUENDEL = resolve(HERE, '../../../../bundles/core-console/core-console.json');

/** The bundle that builds the tabs of an instance entry — key and name are there. */
const BUENDEL_DES_EINTRAGS: Record<string, string> = {
  operations: 'AdminOperationsHubPage.tsx',
  connections: 'AdminConnectionsPage.tsx',
  integrations: 'AdminConnectionsPage.tsx',
  'building-blocks': 'AdminBuildingBlocksPage.tsx',
};

type Texte = Record<string, unknown>;
const locale = (l: string) => JSON.parse(readFileSync(join(LOCALES, `${l}.json`), 'utf8')) as Texte;
const text = (t: Texte, pfad: string): unknown =>
  pfad.split('.').reduce<unknown>((o, k) => (o as Texte | undefined)?.[k], t);

const seitenTitel = new Map(
  (
    JSON.parse(readFileSync(BUENDEL, 'utf8')) as {
      pages: { slug: string; meta?: { title?: { $i18n: Record<string, string> } } }[];
    }
  ).pages.map((p) => [p.slug, p.meta?.title])
);

function quellen(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : quellen(p);
    return /\.tsx?$/.test(n) ? [p] : [];
  });
}

describe('Gegenstücke — die Liste (ADR 0459)', () => {
  it('jedes KI-Ziel ist eine Seite der Gliederung und des Bündels — kein toter Sprung', () => {
    for (const g of GEGENSTUECKE) {
      const ziel = kiZiel(g.ki);
      expect(ziel, g.key).not.toBeNull();
      // The same address that quick search and setup name for the page.
      expect(`${ziel!.to}?tab=${ziel!.tab}`, g.key).toBe(
        bestandteilSeitenAdresse('core-verwaltung', g.ki)
      );
      expect(seitenTitel.has(g.ki), `${g.key}: Seite ${g.ki} im Bündel`).toBe(true);
    }
  });

  it('jedes Instanz-Ziel ist ein Eintrag des Registers mit einem Reiter, den sein Bündel baut', () => {
    for (const g of GEGENSTUECKE) {
      const eintrag = verwaltungsEintrag(g.instanz.eintrag);
      expect(eintrag, g.key).toBeDefined();
      const datei = BUENDEL_DES_EINTRAGS[g.instanz.eintrag];
      expect(datei, `${g.key}: Bündel von ${g.instanz.eintrag} bekannt`).toBeDefined();
      const quelle = readFileSync(join(ADMIN, datei!), 'utf8');
      expect(quelle, g.key).toMatch(new RegExp(`bereich=[{"][^}>]*'?${g.instanz.eintrag}'?`));
      if (g.instanz.eintrag === 'operations') {
        // “Betrieb” reads key and names of its tabs from the list next to the bundle (ADR 0461).
        const tab = g.instanz.tab;
        expect(istBetriebsReiter(tab), g.key).toBe(true);
        expect(BETRIEB_REITER_TITEL[tab as keyof typeof BETRIEB_REITER_TITEL], g.key).toBe(
          g.instanz.titelKey
        );
        expect(
          BETRIEB_GRUPPEN.some((gr) => gr.reiter.includes(tab)),
          g.key
        ).toBe(true);
        continue;
      }
      // Key and name of the tab stand exactly so in the bundle — the signpost says what is there.
      expect(quelle, g.key).toContain(`key: '${g.instanz.tab}', label: t('${g.instanz.titelKey}')`);
    }
  });

  it('die Instanz-Ebene springt ohne App, die Ebene „Diese App“ nur mit App', () => {
    const operations = GEGENSTUECKE.find((g) => g.key === 'zustand')!;
    expect(instanzZiel(operations.instanz, null)).toEqual({
      to: '/admin-global/operations',
      tab: 'ops',
    });
    const mcp = GEGENSTUECKE.find((g) => g.key === 'mcp')!;
    expect(instanzZiel(mcp.instanz, null)).toBeNull();
    expect(instanzZiel(mcp.instanz, 'dach')).toEqual({
      to: '/dach/admin/integrations',
      tab: 'mcp-clients',
    });
  });

  it('jedes Paar steht auf seiner Instanz-Seite im Code', () => {
    const alles = quellen(FEATURES)
      .map((p) => readFileSync(p, 'utf8'))
      .join('\n');
    for (const g of GEGENSTUECKE) {
      expect(alles, g.key).toMatch(
        new RegExp(`<GegenstueckVerweis\\s+paar="${g.key}"\\s+von="instanz"`)
      );
    }
  });

  it('die KI-Seite nennt genau die Paare mit beiden Richtungen', () => {
    // Since ADR 0462 budgets and models are in the same entry as their former counterpart.
    expect(gegenstueckeDerKiSeite('budgets')).toEqual([]);
    expect(gegenstueckeDerKiSeite('models')).toEqual([]);
    expect(gegenstueckeDerKiSeite('betrieb').map((g) => g.key)).toEqual(['zustand']);
    expect(gegenstueckeDerKiSeite('agents')).toEqual([]);
    const beide = GEGENSTUECKE.filter((g) => g.richtung === 'beide');
    // Since ADR 0465 without “alarm”: alarm mail and channels are in the same entry “Benachrichtigungen” (notifications).
    expect(gegenstueckeDerKiSeite('channels')).toEqual([]);
    expect(beide.length).toBeGreaterThanOrEqual(3);
    for (const g of beide) expect(gegenstueckeDerKiSeite(g.ki), g.key).toContain(g);
  });

  it('Texte in beiden Sprachen; der Name der KI-Seite ist der Titel aus dem Bündel', () => {
    for (const l of ['de', 'en']) {
      const t = locale(l);
      for (const g of GEGENSTUECKE) {
        const basis = `verwaltung.gegenstueck.${g.key}`;
        expect(text(t, `${basis}.instanz`), `${l}: ${basis}.instanz`).toBeTruthy();
        if (g.richtung === 'beide')
          expect(text(t, `${basis}.ki`), `${l}: ${basis}.ki`).toBeTruthy();
      }
      const seiten = [
        ...GEGENSTUECKE.map((g) => g.ki),
        ...Object.values(GEHEIMNIS_GEGENSTUECKE).flat(),
      ];
      for (const s of seiten) {
        expect(text(t, `verwaltung.gegenstueck.seite.${s}`), `${l}: seite.${s}`).toBeTruthy();
      }
      for (const s of Object.values(GEHEIMNIS_GEGENSTUECKE).flat()) {
        expect(
          text(t, `verwaltung.gegenstueck.geheimnis.${s}`),
          `${l}: geheimnis.${s}`
        ).toBeTruthy();
      }
    }
    // The bundle carries the title in both languages (Mehrsprachigkeit AP5c) — the signpost names it
    // in each.
    for (const l of ['de', 'en']) {
      const t = locale(l);
      for (const s of new Set(GEGENSTUECKE.map((g) => g.ki))) {
        expect(text(t, `verwaltung.gegenstueck.seite.${s}`), `${l}: ${s}`).toBe(
          seitenTitel.get(s)?.$i18n[l]
        );
      }
    }
  });

  it('kein Paar verweist auf seinen eigenen Eintrag — wo beide Seiten zusammen stehen, entfällt es (ADR 0462)', () => {
    for (const g of GEGENSTUECKE) {
      const ki = kiZiel(g.ki);
      const instanz = instanzZiel(g.instanz, 'dach');
      expect(ki, g.key).not.toBeNull();
      expect(ki!.to, `${g.key}: beide Seiten in ${ki!.to}`).not.toBe(instanz?.to);
    }
    // The three it concerned are really gone — not just their target moved.
    const keys: readonly string[] = GEGENSTUECKE.map((g) => g.key);
    for (const weg of ['llm', 'coreVerbindung', 'kiVerbrauch']) expect(keys).not.toContain(weg);
  });

  it('jedes Geheimnis eines Bestandteils sagt, wo man es im Core sieht — und jede Seite gibt es', () => {
    expect(Object.keys(GEHEIMNIS_GEGENSTUECKE).sort()).toEqual([...BESTANDTEIL_GEHEIMNISSE].sort());
    for (const seiten of Object.values(GEHEIMNIS_GEGENSTUECKE)) {
      for (const s of seiten) {
        expect(kiZiel(s), s).not.toBeNull();
        expect(seitenTitel.has(s), s).toBe(true);
      }
    }
  });
});

// ── Rendered ──────────────────────────────────────────────────────────────────────────────────

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
let container: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

async function zeige(inhalt: () => ReactElement) {
  const rootRoute = createRootRoute({ component: inhalt });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(createElement(RouterProvider, { router: router as never }) as ReactElement);
  });
  for (let i = 0; i < 3; i++) await act(async () => {});
}

describe('Gegenstücke — gerendert (ADR 0459)', () => {
  it('von der Instanz: Satz, Weg „KI & Wissen › Eintrag › Seite“ und Sprung auf den Reiter', async () => {
    await zeige(() => createElement(GegenstueckVerweis, { paar: 'zustand', von: 'instanz' }));
    const zeile = container!.querySelector('[data-paar="zustand"]');
    expect(zeile?.textContent).toContain('verwaltung.gegenstueck.zustand.instanz');
    const link = zeile?.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/admin-global/ai-operations?tab=betrieb');
    expect(link?.textContent).toBe(
      'verwaltung.abschnitt.ki › verwaltung.ki.ai-operations.titel › verwaltung.gegenstueck.seite.betrieb'
    );
  });

  it('in einen gemischten Eintrag der KI: „KI & Wissen › KI-Modelle › Modelle im Core“ (ADR 0462)', async () => {
    await zeige(() => createElement(GegenstueckVerweis, { paar: 'datenschutz', von: 'instanz' }));
    const link = container!.querySelector('[data-paar="datenschutz"] a');
    expect(link?.getAttribute('href')).toBe('/admin-global/ai-models?tab=models');
    expect(link?.textContent).toBe(
      'verwaltung.abschnitt.ki › verwaltung.ki.ai-models.titel › verwaltung.gegenstueck.seite.models'
    );
  });

  it('von der KI-Seite: Weg „Ganze Instanz › Eintrag › Reiter“ und Sprung zurück', async () => {
    await zeige(() => createElement(GegenstueckVerweis, { paar: 'zustand', von: 'ki' }));
    const link = container!.querySelector('[data-paar="zustand"] a');
    expect(link?.getAttribute('href')).toBe('/admin-global/operations?tab=ops');
    expect(link?.textContent).toBe('verwaltung.ganzeInstanz › nav.groupOperations › ops.title');
  });

  it('ein Ziel der Ebene „Diese App“ ohne App: der Weg als Text, kein toter Link', async () => {
    await zeige(() => createElement(GegenstueckVerweis, { paar: 'mcp', von: 'ki' }));
    const zeile = container!.querySelector('[data-paar="mcp"]');
    expect(zeile?.querySelector('a')).toBeNull();
    expect(zeile?.textContent).toContain('verwaltung.ebeneApp › nav.groupConnections');
  });

  it('ein Geheimnis springt auf die Seite der KI-Verwaltung', async () => {
    await zeige(() => createElement(KiSeitenVerweis, { seite: 'anbindung', satz: 'Prüft:' }));
    expect(container!.querySelector('[data-paar="seite:anbindung"] a')?.getAttribute('href')).toBe(
      '/admin-global/ai-settings?tab=anbindung'
    );
  });
});
