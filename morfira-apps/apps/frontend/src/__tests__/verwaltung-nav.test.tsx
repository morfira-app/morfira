import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The sidebar in administration mode, the frame of the target pages and the level badge
 * (ADR 0432) — rendered, not searched for in the source text: The promises concern what someone sees.
 *
 * - Instance admin: “Zurück zu ⟨App⟩” (back to ⟨app⟩), switcher with both levels, six entries with icons, the
 *   active one marked, counter on “Betrieb” (operations).
 * - App manager without instance admin (ADR 0333): no switcher, exactly his entry.
 * - Instance level without an app in the address (ADR 0434): “Zurück” and “Diese App” lead into the app of the
 *   return path and name it; without any app to the start page, “Diese App” not selectable. Every
 *   instance entry app-less, also building blocks and workflows.
 * - The frame names level and bundle; the badge of the `AdminPageShell` appears only where the page
 *   deviates from the level.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o?.['count'] !== undefined
        ? `${key}:${String(o['count'])}`
        : o?.['app'] !== undefined
          ? `${key}:${String(o['app'])}`
          : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    to,
    ...rest
  }: { children: ReactNode; to: string } & Record<string, unknown>) =>
    createElement('a', { href: to, ...rest }, children),
  useParams: () => ({ appSlug: 'demo' }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [{ id: 1, slug: 'demo', name: 'Demo-Betrieb' }] }),
}));
vi.mock('../lib/api-client.js', () => ({ api: { get: vi.fn() } }));

const { default: VerwaltungNav } = await import('../features/verwaltung/VerwaltungNav.js');
const { default: VerwaltungRahmen } = await import('../features/verwaltung/VerwaltungRahmen.js');
const { default: AdminPageShell } = await import('../features/admin/AdminPageShell.js');
const { VerwaltungKopfTitel, VerwaltenKnopf, VerwaltungSchliessenKnopf } =
  await import('../features/verwaltung/VerwaltungEinstiege.js');
const { verwaltungsModusAusPfad, VerwaltungsModusKontext } =
  await import('../features/verwaltung/modus.js');

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

function render(el: ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(el));
}

const $ = (sel: string) => container!.querySelector(sel);
const $$ = (sel: string) => [...container!.querySelectorAll(sel)];

const DEMO = { slug: 'demo', name: 'Demo-Betrieb', quelle: 'adresse' as const };
const ELEKTRO = { slug: 'elektro', name: 'Elektro Schmidt', quelle: 'gemerkt' as const };

function nav(
  pfad: string,
  istAdmin: boolean,
  darfAppVerwalten = istAdmin,
  rueckApp: { slug: string; name: string; quelle: 'adresse' | 'gemerkt' | 'start' } | null = DEMO
) {
  const modus = verwaltungsModusAusPfad(pfad)!;
  render(
    createElement(VerwaltungNav, {
      modus,
      rechte: { istAdmin, darfAppVerwalten },
      rueckApp,
      navStatus: { openAccessRequests: 2, activeAlerts: 1, offeneBetriebspunkte: 3 },
    })
  );
}

describe('Seitenleiste im Verwaltungs-Modus', () => {
  it('Instanz-Admin auf der App-Ebene: Rückweg, Umschalter, Übersicht und sechs Einträge mit Icons', () => {
    nav('/demo/admin/data', true);
    expect($('[data-testid="verwaltung-zurueck"]')?.getAttribute('href')).toBe('/demo');
    expect($('[data-testid="verwaltung-zurueck"]')?.textContent).toBe(
      'verwaltung.zurueckZu:Demo-Betrieb'
    );
    expect($('[data-testid="verwaltung-ebene-app"]')?.getAttribute('aria-current')).toBe('true');
    expect($('[data-testid="verwaltung-ebene-instanz"]')?.getAttribute('href')).toBe(
      '/admin-global/overview'
    );
    const eintraege = $$('[data-testid^="verwaltung-eintrag-"]');
    // The first entry is the level's overview (ADR 0433).
    expect(eintraege).toHaveLength(7);
    expect(eintraege[0]?.getAttribute('data-testid')).toBe('verwaltung-eintrag-overview');
    expect(eintraege[0]?.getAttribute('href')).toBe('/demo/admin/overview');
    for (const e of eintraege) expect(e.querySelector('svg')).not.toBeNull();
    expect($('[data-testid="verwaltung-eintrag-data"]')?.getAttribute('aria-current')).toBe('page');
    expect($('[data-testid="verwaltung-eintrag-page-builder"]')?.getAttribute('href')).toBe(
      '/demo/page-builder'
    );
    // The counter of the access requests sits on “Zugriff & Audit” (access and audit).
    expect($('[data-testid="verwaltung-eintrag-access"]')?.textContent).toContain('2');
    // No page of the app in the same column (E1).
    expect(container!.textContent).not.toContain('nav.noPages');
  });

  it('Instanz-Ebene: Workflow-Editor app-los und markiert, Zähler an „Betrieb“ ohne App', () => {
    nav('/admin-global/workflows/7', true, true, ELEKTRO);
    expect($('[data-testid="verwaltung-ebene-instanz"]')?.getAttribute('aria-current')).toBe(
      'true'
    );
    expect($('[data-testid="verwaltung-eintrag-workflows"]')?.getAttribute('aria-current')).toBe(
      'page'
    );
    expect($('[data-testid="verwaltung-eintrag-workflows"]')?.getAttribute('href')).toBe(
      '/admin-global/workflows'
    );
    // The operations number hangs on no app — it does not disappear at the instance level.
    expect($('[data-testid="verwaltung-eintrag-operations"]')?.textContent).toContain('3');
  });

  it('App-Verwalter ohne Instanz-Admin: kein Umschalter, genau seine Einträge', () => {
    nav('/demo/admin/rollen', false, true);
    expect($('[data-testid="verwaltung-ebene-app"]')).toBeNull();
    expect($('[data-testid="verwaltung-ebene-instanz"]')).toBeNull();
    const eintraege = $$('[data-testid^="verwaltung-eintrag-"]');
    expect(eintraege.map((e) => e.getAttribute('data-testid'))).toEqual([
      'verwaltung-eintrag-rollen',
      'verwaltung-eintrag-papierkorb', // ADR 0612
    ]);
    expect(eintraege[0]?.getAttribute('aria-current')).toBe('page');
  });

  it('Instanz-Ebene: „Zurück“ und „Diese App“ führen in die gemerkte App und nennen sie', () => {
    nav('/admin-global/operations', true, true, ELEKTRO);
    const zurueck = $('[data-testid="verwaltung-zurueck"]');
    expect(zurueck?.getAttribute('href')).toBe('/elektro');
    expect(zurueck?.textContent).toBe('verwaltung.zurueckZu:Elektro Schmidt');
    expect($('[data-testid="verwaltung-ebene-app"]')?.getAttribute('href')).toBe(
      '/elektro/admin/overview'
    );
    expect($('[data-testid="verwaltung-ebene-instanz"]')?.getAttribute('aria-current')).toBe(
      'true'
    );
  });

  it('Instanz-Ebene: jeder Eintrag app-los — auch Bausteine und Workflows (ADR 0434)', () => {
    nav('/admin-global/operations', true, true, ELEKTRO);
    const eintraege = $$('[data-testid^="verwaltung-eintrag-"]');
    // Seven entries, plus the seven of the core administration in the section “KI & Wissen” (ADR 0452).
    expect(eintraege).toHaveLength(14);
    for (const e of eintraege)
      expect(e.getAttribute('href')?.startsWith('/admin-global/')).toBe(true);
    expect($('[data-testid="verwaltung-eintrag-building-blocks"]')?.getAttribute('href')).toBe(
      '/admin-global/building-blocks'
    );
  });

  it('Abschnitt „KI & Wissen“: eine Überschrift direkt vor dem ersten Eintrag der Core-Verwaltung (ADR 0452)', () => {
    nav('/admin-global/ai-models', true, true, ELEKTRO);
    const ueberschriften = $$('[data-testid^="verwaltung-abschnitt-"]');
    expect(ueberschriften).toHaveLength(1);
    expect(ueberschriften[0]?.textContent).toBe('verwaltung.abschnitt.ki');
    expect(ueberschriften[0]?.nextElementSibling?.getAttribute('data-testid')).toBe(
      'verwaltung-eintrag-ai-operations'
    );
    // Before them are the other entries without a heading, the active entry follows the address.
    expect(ueberschriften[0]?.previousElementSibling?.getAttribute('data-testid')).toBe(
      'verwaltung-eintrag-settings'
    );
    expect($('[data-testid="verwaltung-eintrag-ai-models"]')?.getAttribute('aria-current')).toBe(
      'page'
    );
    expect($('[data-testid="verwaltung-eintrag-ai-models"]')?.getAttribute('href')).toBe(
      '/admin-global/ai-models'
    );
    // At the app level there is no section.
    nav('/demo/admin/data', true);
    expect($$('[data-testid^="verwaltung-abschnitt-"]')).toHaveLength(0);
  });

  it('ohne jede App: „Zurück“ zur Startseite, „Diese App“ nicht wählbar — die Einträge bleiben', () => {
    nav('/admin-global/apps', true, true, null);
    const zurueck = $('[data-testid="verwaltung-zurueck"]');
    expect(zurueck?.getAttribute('href')).toBe('/');
    expect(zurueck?.textContent).toBe('verwaltung.zurueckStart');
    expect($('[data-testid="verwaltung-ebene-app"]')?.getAttribute('aria-disabled')).toBe('true');
    expect($('[data-testid="verwaltung-ebene-app"]')?.getAttribute('href')).toBeNull();
    const bausteine = $('[data-testid="verwaltung-eintrag-building-blocks"]');
    expect(bausteine?.getAttribute('href')).toBe('/admin-global/building-blocks');
    expect(bausteine?.getAttribute('aria-disabled')).toBeNull();
  });
});

describe('Rahmen der Zielseiten', () => {
  it('App-Ebene: Pfad mit App-Namen, Titel des Bündels als <h1>', () => {
    render(createElement(VerwaltungRahmen, { bereich: 'data' }));
    expect($('nav')?.textContent).toBe('verwaltung.titel›Demo-Betrieb›nav.groupData');
    expect($('h1')?.textContent).toBe('nav.groupData');
  });

  it('Instanz-Ebene: „Instanz“ statt eines App-Namens', () => {
    render(createElement(VerwaltungRahmen, { bereich: 'operations' }));
    expect($('nav')?.textContent).toBe(
      'verwaltung.titel›verwaltung.ebeneInstanz›nav.groupOperations'
    );
  });

  it('unbekannter Bereich: kein Rahmen statt eines leeren', () => {
    render(createElement(VerwaltungRahmen, { bereich: 'gibtsnicht' }));
    expect($('[data-testid="verwaltung-rahmen"]')).toBeNull();
  });
});

describe('Ebenen-Badge der AdminPageShell', () => {
  const shell = (pfad: string | null, scope: 'app' | 'instance') =>
    render(
      createElement(
        VerwaltungsModusKontext.Provider,
        { value: pfad ? verwaltungsModusAusPfad(pfad) : null },
        createElement(AdminPageShell, { scope, intro: 'x', children: null })
      )
    );
  const badge = () => $('[data-testid="admin-scope-badge"]')?.textContent ?? null;

  it('außerhalb des Modus wie bisher: immer da', () => {
    shell(null, 'instance');
    expect(badge()).toBe('adminShell.scopeInstance');
  });

  it('gleiche Ebene wie der Modus: kein Badge (Kopfzeile, Pfad und Farbe sagen es schon)', () => {
    shell('/demo/admin/data', 'app');
    expect(badge()).toBeNull();
    shell('/admin-global/operations', 'instance');
    expect(badge()).toBeNull();
  });

  it('abweichende Ebene: Badge bleibt — „MCP-Zugänge“ gilt instanzweit im Bündel der App', () => {
    shell('/demo/admin/integrations', 'instance');
    expect(badge()).toBe('adminShell.scopeInstance');
  });
});

describe('Kopfzeile im Verwaltungs-Modus: der Titel hat Vorrang', () => {
  /*
   * jsdom does no layout — what is checked is the structure that carries the behavior (measured with the
   * built frontend at 820/1024/1366/1440 px, ADR 0432 section 6): a wrapping container with
   * the height of one row that cuts off the wrap. If the pill does not fit next to the title, it lands
   * in the invisible second row instead of displacing the title or overhanging.
   */
  it('die Pille steht in einem umbrechenden, abgeschnittenen Behälter — nie fest neben einem kürzbaren Titel', () => {
    render(
      createElement(VerwaltungKopfTitel, {
        modus: verwaltungsModusAusPfad('/demo/admin/data')!,
        appName: 'Architekturbüro Hofmann & Partner (Demo)',
        instanzName: 'Morfira',
      })
    );
    const kopf = $('[data-testid="verwaltung-kopf"]')!;
    for (const k of [
      'flex-wrap',
      'overflow-hidden',
      'h-6',
      'gap-y-8',
      'content-start',
      'min-w-0',
    ]) {
      expect(kopf.className.split(' '), k).toContain(k);
    }
    const [titel, pille] = [...kopf.children];
    expect(titel?.textContent).toBe('verwaltung.kopfApp:Architekturbüro Hofmann & Partner (Demo)');
    expect(titel?.className).toContain('truncate');
    expect(pille?.getAttribute('data-testid')).toBe('verwaltung-kopf-pille');
    // The pill comes after the title (otherwise the title would wrap) and no longer hangs on `md:`.
    expect(pille?.className).not.toMatch(/\bhidden\b/);
  });

  it('„Verwalten“ und „Verwaltung schließen“ behalten ihren Namen, auch wenn die Beschriftung weicht', () => {
    render(
      createElement(
        'div',
        null,
        createElement(VerwaltenKnopf, { ziel: '/demo/admin/overview' }),
        createElement(VerwaltungSchliessenKnopf, { ziel: '/demo' })
      )
    );
    expect($('[data-testid="verwaltung-oeffnen"]')?.getAttribute('aria-label')).toBe(
      'verwaltung.verwalten'
    );
    expect($('[data-testid="verwaltung-schliessen"]')?.getAttribute('aria-label')).toBe(
      'verwaltung.schliessen'
    );
    // The label depends on the width of the header row (container query), not on the window.
    expect($('[data-testid="verwaltung-schliessen"] span')?.className).toContain(
      '@5xl/kopf:inline'
    );
  });
});
