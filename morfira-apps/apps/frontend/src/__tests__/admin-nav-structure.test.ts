import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createRootRoute } from '@tanstack/react-router';
import { BESTANDTEIL_EINTRAEGE } from '@morfira/zod-schemas';

import { VERWALTUNG_REGISTER } from '../features/verwaltung/register.js';
import { UMGEZOGEN } from '../features/verwaltung/weiterleitungen.js';
import { bestandteilEintragRouten } from '../features/verwaltung/bestandteil-routen.js';

/**
 * The Administration menu is defined in code — since ADR 0432 in **one** place, the register
 * (`features/verwaltung/register.ts`). No migration checks it against the routes; a
 * renamed path would only be noticed when someone clicks.
 *
 * The guard pins down:
 * - every entry points to a route that exists — the instance level **only** app-less
 *   (`/admin-global/…`, ADR 0434), the app level under `/<app>/`;
 * - the **levels**: which entries belong to “Diese App” (this app) and which to “Instanz” (instance), and that the
 *   address reveals the level (ADR 0098) — since ADR 0434 without exception (until then the workflow
 *   editor lived at `/<app>/admin/workflows`);
 * - the app's menu no longer carries Administration (E1: the sidebar shows either the app's pages
 *   or Administration, never both);
 * - every level starts with **one** overview (ADR 0433), for instance admins only;
 * - every bundle and overview page carries the frame of its register entry (path and title);
 * - removed addresses redirect instead of running into a not-found page — straight to the
 *   current address (table `UMGEZOGEN` in `weiterleitungen.ts`; the behavior in the router is checked by
 *   `verwaltung-weiterleitungen.test.tsx`);
 * - no source text refers to an old address any more — the redirect is the net, not the way;
 * - the entries of the Core administration (section “KI & Wissen”, ADR 0452) come from the one
 *   outline `BESTANDTEIL_EINTRAEGE`, each has an app-less route from the factory that `router.tsx`
 *   mounts under `_auth`, and they stand together at the end of the instance level.
 *
 * Until ADR 0432 it checked the **length** of the two collapsible groups (“at most six”) — a rule that
 * lost its reason (space under the app's pages) together with its own mode.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..');
const ROUTER = readFileSync(resolve(SRC, 'router.tsx'), 'utf8');
const APP_NAV = readFileSync(resolve(SRC, 'features/shell/AppNav.tsx'), 'utf8');
const DE = JSON.parse(readFileSync(resolve(SRC, 'locales/de.json'), 'utf8')) as Record<
  string,
  unknown
>;
const EN = JSON.parse(readFileSync(resolve(SRC, 'locales/en.json'), 'utf8')) as Record<
  string,
  unknown
>;

/** Routes with a component of their own (`path: '…'` as a literal). */
const ECHTE_PFADE = new Set(
  [...ROUTER.matchAll(/path:\s*'([^']+)'/g)].map((m) => (m[1] ?? '').replace(/^\//, ''))
);

/** Routes under `/$appSlug` (relative path, without a leading slash). */
const APP_PFADE = new Set([...ROUTER.matchAll(/path:\s*'([^'/][^']*)'/g)].map((m) => m[1] ?? ''));

/** The routes that the Core administration factory builds — the same one `router.tsx` calls. */
const BESTANDTEIL_ROUTEN = bestandteilEintragRouten(createRootRoute()).map(
  (r) => (r.options as { path: string }).path
);

/** An app-less route (`path: '/admin-global/…'`) — directly under the sign-in (`_auth`). */
const appLos = (pfad: string) =>
  new RegExp(`getParentRoute: \\(\\) => authRoute,\\s*path: '/${pfad.replace(/\$/g, '\\$')}'`).test(
    ROUTER
  );

const schluessel = (ebene: string, sicht?: string) =>
  VERWALTUNG_REGISTER.filter((e) => e.ebene === ebene && (!sicht || e.sicht === sicht)).map(
    (e) => e.key
  );

function uebersetzung(bundle: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], bundle);
}

describe('Register der Verwaltung und Routen passen zusammen (ADR 0098, ADR 0432)', () => {
  it('jeder Eintrag zeigt auf eine deklarierte Route — die Instanz-Ebene app-los, unter `_auth`', () => {
    // The entries of the Core administration have their route from the factory (ADR 0452), checked below.
    const eigene = VERWALTUNG_REGISTER.filter((e) => !e.bestandteilSeiten);
    const tote = eigene.filter((e) => !ECHTE_PFADE.has(e.pfad)).map((e) => e.key);
    expect(tote).toEqual([]);
    for (const e of eigene) {
      if (e.ebene === 'instanz') expect(appLos(e.pfad), e.key).toBe(true);
      // The app level lies under `/$appSlug` (relative path without a slash).
      else expect(ROUTER, e.key).toContain(`path: '${e.pfad}'`);
    }
  });

  it('die Ebenen: „Diese App“ und „Instanz“ führen genau diese Einträge, in dieser Reihenfolge', () => {
    expect(schluessel('app', 'admin')).toEqual([
      'overview',
      'page-builder',
      'actions',
      'reports',
      'data',
      'integrations',
      'access',
    ]);
    // The app manager without instance admin (ADR 0333) has exactly one entry — on the app level.
    expect(schluessel('app', 'appVerwalter')).toEqual(['rollen', 'papierkorb']);
    expect(schluessel('instanz')).toEqual([
      'overview-global',
      'apps',
      'workflows',
      'connections',
      'building-blocks',
      'operations',
      // “Benachrichtigungen” (ADR 0465): mixed entry, replaces `ai-notifications`.
      'notifications',
      'settings',
      // Section “KI & Wissen” (ADR 0452): the Core administration, organized by task.
      'ai-operations',
      'ai-models',
      'ai-agents',
      'ai-extensions',
      'ai-knowledge',
      'ai-settings',
    ]);
  });

  it('die Core-Verwaltung: Einträge aus der einen Gliederung, geschlossen am Ende, je eine Route unter `_auth` (ADR 0452)', () => {
    const ki = VERWALTUNG_REGISTER.filter((e) => e.abschnitt === 'ki');
    // The pure entries: exactly those of the outline, in their order, with their tabs.
    const rein = ki.filter((e) => e.bestandteilSeiten);
    expect(rein.map((e) => [e.key, e.bestandteilSeiten?.seiten])).toEqual(
      BESTANDTEIL_EINTRAEGE.map((e) => [e.key, e.seiten])
    );
    // Plus exactly one mixed entry with a component of its own (ADR 0462): “KI-Modelle”, right
    // after “KI-Betrieb” — at the position and under the address of the former “Modelle & Kosten”.
    expect(ki.filter((e) => !e.bestandteilSeiten).map((e) => e.key)).toEqual(['ai-models']);
    expect(ki.map((e) => e.key).slice(0, 2)).toEqual(['ai-operations', 'ai-models']);
    expect(appLos('admin-global/ai-models')).toBe(true);
    expect(ROUTER).toMatch(/path: '\/admin-global\/ai-models',\s*component: AdminKiModellePage/);
    for (const e of ki) {
      expect(e.ebene, e.key).toBe('instanz');
      expect(e.sicht, e.key).toBe('admin'); // E4: instance admins only
      expect(e.pfad, e.key).toBe(`admin-global/${e.key}`);
      if (e.bestandteilSeiten)
        expect(e.bestandteilSeiten.schluessel, e.key).toBe('core-verwaltung');
    }
    // Only the section carries built-in-part pages, and it stands contiguously at the end.
    expect(VERWALTUNG_REGISTER.filter((e) => e.bestandteilSeiten)).toEqual(rein);
    const instanz = VERWALTUNG_REGISTER.filter((e) => e.ebene === 'instanz');
    expect(instanz.slice(-ki.length)).toEqual(ki);
    // The factory builds exactly the addresses of the pure entries …
    expect(BESTANDTEIL_ROUTEN).toEqual(rein.map((e) => `/${e.pfad}`));
    // … and `router.tsx` mounts them under the sign-in, together with the redirect from
    // `/core-console` — both before `/$appSlug`.
    expect(ROUTER).toMatch(/const bestandteilRouten = bestandteilEintragRouten\(authRoute\);/);
    expect(ROUTER).toMatch(/const coreConsoleWeiterleitung = coreConsoleRouten\(authRoute\);/);
    const kinder = ROUTER.slice(ROUTER.indexOf('authRoute.addChildren(['));
    const pos = (s: string) => kinder.indexOf(s);
    expect(pos('...bestandteilRouten,')).toBeGreaterThan(0);
    expect(pos('...coreConsoleWeiterleitung,')).toBeGreaterThan(0);
    expect(pos('...bestandteilRouten,')).toBeLessThan(pos('appSlugRoute.addChildren'));
    expect(pos('...coreConsoleWeiterleitung,')).toBeLessThan(pos('appSlugRoute.addChildren'));
  });

  it('jede Ebene beginnt mit genau einer Übersicht — nur für Instanz-Admins, auch ohne App erreichbar (ADR 0433)', () => {
    for (const ebene of ['app', 'instanz'] as const) {
      const eintraege = VERWALTUNG_REGISTER.filter((e) => e.ebene === ebene);
      const uebersichten = eintraege.filter((e) => e.uebersicht);
      expect(uebersichten, ebene).toHaveLength(1);
      expect(eintraege[0]?.uebersicht, ebene).toBe(true);
      // The app manager without instance admin (ADR 0333) gets no overview.
      expect(uebersichten[0]?.sicht, ebene).toBe('admin');
      expect(uebersichten[0]?.editor, ebene).toBeUndefined();
    }
    // The instance overview carries no app in the address (setup, E3).
    expect(appLos('admin-global/overview')).toBe(true);
  });

  it('die Adresse verrät die Ebene — ohne Ausnahme, auch der Workflow-Editor (ADR 0434)', () => {
    for (const e of VERWALTUNG_REGISTER) {
      const instanzAdresse = e.pfad.startsWith('admin-global/');
      expect(instanzAdresse, e.key).toBe(e.ebene === 'instanz');
    }
    expect(VERWALTUNG_REGISTER.find((e) => e.key === 'workflows')?.pfad).toBe(
      'admin-global/workflows'
    );
  });

  it('Schlüssel sind eindeutig, Titel und Intro gibt es in beiden Sprachen, jeder Eintrag hat ein Icon', () => {
    const keys = VERWALTUNG_REGISTER.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const e of VERWALTUNG_REGISTER) {
      for (const bundle of [DE, EN]) {
        expect(typeof uebersetzung(bundle, e.titelKey), e.titelKey).toBe('string');
        expect(typeof uebersetzung(bundle, e.introKey), e.introKey).toBe('string');
      }
      expect(e.icon, e.key).toBeTruthy();
    }
  });

  it('das Menü der App führt keine Verwaltung mehr (E1: Seiten oder Verwaltung, nie beides)', () => {
    expect(APP_NAV).not.toMatch(/to="\/\$appSlug\/admin/);
    expect(APP_NAV).not.toContain('admin-global');
    expect(APP_NAV).not.toContain('page-builder');
  });

  it('die Instanz-Ebene liegt vollständig und nur unter `/admin-global/` — keine App in der Adresse', () => {
    const instanz = VERWALTUNG_REGISTER.filter((e) => e.ebene === 'instanz');
    expect(instanz.map((e) => e.pfad.replace('admin-global/', ''))).toEqual([
      'overview',
      'apps',
      'workflows',
      'connections',
      'building-blocks',
      'operations',
      'notifications',
      'settings',
      'ai-operations',
      'ai-models',
      'ai-agents',
      'ai-extensions',
      'ai-knowledge',
      'ai-settings',
    ]);
    // No app-embedded component route any more (`path: 'admin-global/…'` under `/$appSlug`),
    // not even for the workflow editor — the old addresses are redirects.
    expect(ROUTER).not.toMatch(/path: 'admin-global\//);
    expect(ROUTER).not.toMatch(/path: 'admin\/workflows/);
    // The workflow editor: list and `$workflowId` under the app-less route.
    expect(ROUTER).toMatch(
      /getParentRoute: \(\) => adminGlobalWorkflowsRoute,\s*path: '\$workflowId'/
    );
  });

  it('jede entfallene Adresse leitet direkt auf ein Ziel weiter, das es gibt (kein Doppelsprung)', () => {
    expect(UMGEZOGEN.length).toBeGreaterThanOrEqual(14);
    const alte = new Set(UMGEZOGEN.map((w) => w.von));
    for (const { von, nach } of UMGEZOGEN) {
      // The old address no longer carries a component under `/$appSlug` …
      expect(APP_PFADE.has(von), von).toBe(false);
      // … its target is app-less …
      expect(nach.startsWith('/admin-global/'), nach).toBe(true);
      // … a real route, not another redirect …
      const ziel = nach.replace(/^\//, '').replace(/\/\$workflowId$/, '');
      expect(ECHTE_PFADE.has(ziel), nach).toBe(true);
      // A double hop would arise if the target itself looked like `/<app>/<old address>`.
      expect(
        UMGEZOGEN.some((a) => nach === `/admin-global/${a.von}`),
        nach
      ).toBe(false);
    }
    // … and every earlier app-embedded instance address is included. (The entries of the
    // Core administration had none — their earlier address `/core-console/<page>` redirects via a
    // route of its own, `verwaltung-weiterleitungen.test.tsx`.)
    // “KI-Modelle” (ADR 0462) stands in the section “KI & Wissen” and never had such an address.
    // “Benachrichtigungen” (ADR 0465) came into being after ADR 0434 — its earlier address is the removed
    // entry `/admin-global/ai-notifications` (`ENTFALLENE_EINTRAEGE`, checked in
    // `verwaltung-weiterleitungen.test.tsx`), not an app-embedded one.
    for (const e of VERWALTUNG_REGISTER.filter(
      (x) => x.ebene === 'instanz' && !x.abschnitt && x.key !== 'notifications'
    )) {
      const vorher = e.key === 'workflows' ? 'admin/workflows' : e.pfad;
      expect(alte.has(vorher), vorher).toBe(true);
    }
    expect(alte.has('admin/workflows/$workflowId')).toBe(true);
  });

  it('die entfallenen Menüpunkte sind wirklich weg', () => {
    const pfade = VERWALTUNG_REGISTER.map((e) => e.pfad);
    for (const alt of [
      'admin/monitoring',
      'admin/retention',
      'admin/db-console',
      'admin/instance-settings',
      'admin/appearance',
      'admin/building-blocks',
      'admin/workflows',
    ]) {
      expect(pfade).not.toContain(alt);
    }
  });
});

/** All source texts (without tests) under a directory. */
function quellen(dir: string, treffer: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e !== '__tests__' && e !== 'node_modules') quellen(p, treffer);
    } else if (/\.(ts|tsx)$/.test(e)) treffer.push(p);
  }
  return treffer;
}

describe('Verweise zeigen auf die heutigen Adressen (ADR 0434)', () => {
  /**
   * An instance page with an app in front (`/<app>/admin-global/…`, as route `'/$appSlug/admin-global…'`
   * or as template `${…}/admin-global`) and the workflow editor under `admin/workflows` — both
   * only redirect now. The API paths `/api/admin/workflows` are not page addresses.
   */
  const ALT = [
    /\$appSlug\/admin-global/,
    /\}\/admin-global/,
    /(\$appSlug|\}|['"`]\/(?!api\/)[a-z0-9-]+)\/admin\/workflows/,
  ];
  const AUSGENOMMEN = ['features/verwaltung/weiterleitungen.ts'];

  it('Frontend und Backend verlinken nie auf eine alte Adresse', () => {
    const dateien = [...quellen(SRC), ...quellen(resolve(SRC, '../../backend/src'))].filter(
      (p) => !AUSGENOMMEN.some((a) => p.endsWith(a))
    );
    expect(dateien.length).toBeGreaterThan(500);
    const funde = dateien.flatMap((p) =>
      readFileSync(p, 'utf8')
        .split('\n')
        .filter((zeile) => !/^\s*(\*|\/\/)/.test(zeile) && ALT.some((re) => re.test(zeile)))
        .map((zeile) => `${p.replace(`${SRC}/`, '')}: ${zeile.trim()}`)
    );
    expect(funde).toEqual([]);
  });
});

/** All `.tsx` under `features/admin`. */
function adminDateien(dir = resolve(SRC, 'features/admin'), treffer: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) adminDateien(p, treffer);
    else if (e.endsWith('.tsx')) treffer.push(p);
  }
  return treffer;
}

/** The pages under `features/verwaltung` (the overviews render their frame themselves). */
const VERWALTUNG_SEITEN = readdirSync(resolve(SRC, 'features/verwaltung'))
  .filter((d) => d.endsWith('.tsx'))
  .map((d) => readFileSync(resolve(SRC, 'features/verwaltung', d), 'utf8'));

describe('Zielseiten tragen den Rahmen ihres Registereintrags (ADR 0432)', () => {
  /** `bereich` of every rendered `<AdminTabs …>` — as a literal or as `cond ? 'a' : 'b'`. */
  const bereiche = adminDateien().flatMap((p) => {
    const q = readFileSync(p, 'utf8');
    return [...q.matchAll(/<AdminTabs\b([^>]*)\/>/g)].map((m) => {
      const attribut = /bereich=(?:"([^"]+)"|\{([^}]*)\})/.exec(m[1] ?? '');
      const ausdruck = attribut?.[1] ? `'${attribut[1]}'` : (attribut?.[2] ?? '');
      return {
        datei: p.replace(`${SRC}/`, ''),
        werte: [...ausdruck.matchAll(/'([^']+)'/g)].map((w) => w[1] ?? ''),
      };
    });
  });

  it('findet die Bündel-Seiten (sonst prüft der Wächter nichts)', () => {
    expect(bereiche.length).toBeGreaterThanOrEqual(7);
  });

  it('jede Bündel-Seite gibt `AdminTabs` einen `bereich` aus dem Register mit', () => {
    const ohne = bereiche.filter((b) => b.werte.length === 0).map((b) => b.datei);
    expect(ohne).toEqual([]);
    const keys = new Set(VERWALTUNG_REGISTER.map((e) => e.key));
    const unbekannt = bereiche.flatMap((b) => b.werte.filter((w) => !keys.has(w)));
    expect(unbekannt).toEqual([]);
  });

  it('jeder Eintrag außer den Editoren hat genau eine Seite mit Rahmen', () => {
    // The entries of the Core administration share **one** page (ADR 0452), which carries the frame via
    // `AdminTabs bereich={eintrag.key}` — and in the notice case itself; one route per entry.
    // The tab rule (no foreign parameters) has stood on the tab, not on the bar, since ADR 0461.
    const seite = readFileSync(
      resolve(SRC, 'features/verwaltung/BestandteilEintragSeite.tsx'),
      'utf8'
    );
    expect(seite).toMatch(/<AdminTabs tabs=\{tabs\} bereich=\{eintrag\.key\} \/>/);
    expect(seite).toMatch(/<VerwaltungRahmen bereich=\{eintrag\.key\} \/>/);
    for (const e of VERWALTUNG_REGISTER.filter((x) => x.bestandteilSeiten)) {
      expect(
        BESTANDTEIL_ROUTEN.filter((p) => p === `/${e.pfad}`),
        e.key
      ).toHaveLength(1);
    }
    const genutzt = [
      ...bereiche.flatMap((b) => b.werte),
      // The single page of the app manager (`router.tsx`) and the overviews (ADR 0433) render
      // the frame themselves.
      ...[ROUTER, ...VERWALTUNG_SEITEN].flatMap((q) =>
        [...q.matchAll(/<VerwaltungRahmen\s+bereich="([^"]+)"/g)].map((m) => m[1] ?? '')
      ),
    ];
    for (const e of VERWALTUNG_REGISTER.filter((x) => !x.editor && !x.bestandteilSeiten)) {
      expect(
        genutzt.filter((g) => g === e.key),
        e.key
      ).toHaveLength(1);
    }
  });
});
