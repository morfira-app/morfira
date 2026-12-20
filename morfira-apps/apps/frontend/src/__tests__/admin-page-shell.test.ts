// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The administration pages have **one** form (ADR 0098): `AdminPageShell` carries title, intro,
 * level badge, primary actions and the width — the page itself no longer carries a header of its own.
 *
 * Before, every tab component rendered an `<h1>` with the same text as its tab, in three
 * font sizes and three shades of gray, and put its own `p-6` on top of the `p-6` of the `AppShell`. That
 * is not a state you clean up once: the next admin page builds the header itself again
 * if nobody objects.
 *
 * The guard follows the actual composition instead of a maintained list: it reads the
 * bundle pages (everything that renders `AdminTabs`), resolves their `Component:` entries and checks
 * every tab component found that way. A new tab is thereby checked automatically.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ADMIN_DIR = resolve(HERE, '../features/admin');

/**
 * Files that deliberately carry an `<h1>` of their own — each with a reason. Whoever adds something here
 * says: this page is not an administration page in the sense of ADR 0098.
 */
const H1_AUSNAHMEN: Record<string, string> = {
  'AdminPageShell.tsx': 'Die Shell selbst — hier steht das eine, kanonische <h1>.',
  'AdminPages.tsx':
    'Alt-Route /admin/apps/:id/pages: Vollbild ohne AppShell, kein Nav-Eintrag, kein Bündel-Reiter.',
  'WurzelAushang.tsx':
    'Aushang zum Drucken (/admin/aushang/wurzelzertifikat, ADR 0584): Blatt ohne AppShell, keine Verwaltungsseite.',
  'template-gallery/TemplateGalleryPage.tsx':
    'Vorlagen-Katalog für alle Rollen (/templates) — Schaufenster, keine Verwaltungsseite.',
};

/** Comments out: a guard that nags about running text on `<h1>` gets switched off. */
function ohneKommentare(quelle: string): string {
  return quelle.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function alleDateien(dir: string, treffer: string[] = []): string[] {
  for (const eintrag of readdirSync(dir)) {
    const pfad = join(dir, eintrag);
    if (statSync(pfad).isDirectory()) alleDateien(pfad, treffer);
    else if (eintrag.endsWith('.tsx')) treffer.push(pfad);
  }
  return treffer;
}

const DATEIEN = alleDateien(ADMIN_DIR);
const rel = (p: string) => relative(ADMIN_DIR, p);

/** Resolves `Component: Name` to the file that defines `Name` (import or local). */
function komponentenDatei(quelle: string, quellPfad: string, name: string): string | null {
  // `import Name from`, `import Name, { … } from`, `import { …Name… } from`, `import X, { …Name… } from`
  // — the second form was missing until ADR 0461, and so the guard never checked operations check and
  // setup.
  const importRe = new RegExp(
    `import\\s+(?:${name}(?:\\s*,\\s*\\{[^}]*\\})?|(?:\\w+\\s*,\\s*)?\\{[^}]*\\b${name}\\b[^}]*\\})\\s+from\\s+'([^']+)'`
  );
  const treffer = importRe.exec(quelle);
  if (!treffer?.[1]) return quelle.includes(`function ${name}(`) ? quellPfad : null;
  return resolve(dirname(quellPfad), treffer[1].replace(/\.js$/, '.tsx'));
}

/** All tab components of all bundle pages (file → tab key). */
function reiterKomponenten(): { datei: string; key: string; buendel: string }[] {
  const gefunden: { datei: string; key: string; buendel: string }[] = [];
  for (const pfad of DATEIEN) {
    const quelle = readFileSync(pfad, 'utf8');
    if (!quelle.includes("from './AdminTabs.js'")) continue;
    for (const m of quelle.matchAll(/key:\s*'([^']+)'[\s\S]{0,200}?Component:\s*(\w+)/g)) {
      const datei = komponentenDatei(quelle, pfad, m[2] ?? '');
      if (datei) gefunden.push({ datei, key: m[1] ?? '', buendel: rel(pfad) });
    }
    // Bundles with a list next to them (ADR 0461, “Betrieb”) assign the components in a
    // table `KOMPONENTEN` — `<key>: <component>` per line.
    const tabelle = /const KOMPONENTEN[^=]*=\s*\{([\s\S]*?)\};/.exec(quelle)?.[1] ?? '';
    for (const m of tabelle.matchAll(/^\s*'?([\w-]+)'?:\s*(\w+),?\s*$/gm)) {
      const datei = komponentenDatei(quelle, pfad, m[2] ?? '');
      if (datei) gefunden.push({ datei, key: m[1] ?? '', buendel: rel(pfad) });
    }
  }
  return gefunden;
}

describe('AdminPageShell ist die Bauform der Verwaltungsseiten (ADR 0098)', () => {
  const reiter = reiterKomponenten();

  it('findet die Reiter aller Bündel-Seiten (sonst prüft der Wächter nichts)', () => {
    expect(reiter.length).toBeGreaterThanOrEqual(15);
    expect(new Set(reiter.map((r) => r.buendel)).size).toBeGreaterThanOrEqual(4);
    // Also the tabs from a table (ADR 0461) — “Betrieb” has eleven (since ADR 0513 with
    // “Was sieht mein Betreuer?”, since ADR 0517 with the control center).
    expect(reiter.filter((r) => r.buendel === 'AdminOperationsHubPage.tsx')).toHaveLength(11);
  });

  it('jede Reiter-Komponente rendert in der Shell', () => {
    const ohne = reiter
      .filter(({ datei }) => !readFileSync(datei, 'utf8').includes('<AdminPageShell'))
      .map((r) => `${r.buendel} → ${r.key} (${rel(r.datei)})`);
    expect(ohne).toEqual([]);
  });

  it('keine Datei unter features/admin bringt ein eigenes <h1> mit', () => {
    const verstoesse = DATEIEN.filter((p) =>
      ohneKommentare(readFileSync(p, 'utf8')).includes('<h1')
    )
      .map(rel)
      .filter((p) => !(p in H1_AUSNAHMEN));
    expect(verstoesse).toEqual([]);
  });

  it('die Ausnahmeliste nennt nur Dateien, die es gibt und die wirklich ein <h1> tragen', () => {
    for (const [pfad, grund] of Object.entries(H1_AUSNAHMEN)) {
      expect(grund.length).toBeGreaterThan(20);
      expect(ohneKommentare(readFileSync(join(ADMIN_DIR, pfad), 'utf8'))).toContain('<h1');
    }
  });

  it('die Shell trägt genau ein <h1> — und der Titel bleibt optional', () => {
    const quelle = ohneKommentare(readFileSync(join(ADMIN_DIR, 'AdminPageShell.tsx'), 'utf8'));
    expect(quelle.match(/<h1/g)).toHaveLength(1);
    expect(quelle).toContain('title?:');
  });

  it('ein Bündel hat eine Inhaltsbreite — sonst springt die Spalte beim Reiterwechsel', () => {
    // `full` is the justified exception: tabs with a full-screen layout of their own (console, split
    // editor, live preview) have no text column at all that could jump.
    const proBuendel = new Map<string, Set<string>>();
    for (const { datei, buendel } of reiter) {
      const quelle = ohneKommentare(readFileSync(datei, 'utf8'));
      const breite = /width="(default|wide|full)"/.exec(quelle)?.[1] ?? 'default';
      if (breite === 'full') continue;
      if (!proBuendel.has(buendel)) proBuendel.set(buendel, new Set());
      proBuendel.get(buendel)!.add(breite);
    }
    const gemischt = [...proBuendel.entries()]
      .filter(([, breiten]) => breiten.size > 1)
      .map(([b, breiten]) => `${b}: ${[...breiten].join(' + ')}`);
    expect(gemischt).toEqual([]);
  });

  it('keine Reiter-Komponente legt ihr eigenes Wurzel-Padding auf das der AppShell', () => {
    // `p-6` comes from the <main> of the AppShell — exactly once. Modal dialogs sit above it
    // (their own window) and may keep theirs.
    const doppelt = reiter
      .filter(({ datei }) =>
        ohneKommentare(readFileSync(datei, 'utf8'))
          .split('\n')
          .some((z) => /className="[^"]*\bp-6\b/.test(z) && !z.includes('shadow-2xl'))
      )
      .map((r) => rel(r.datei));
    expect([...new Set(doppelt)]).toEqual([]);
  });
});

/**
 * **The one exception to “every tab renders in `AdminPageShell`”** (ADR 0452): the pages of the
 * Core administration. They are pages of a bundle with a grid of their own (tables, dialogs, filling
 * elements) — a text column of `max-w-5xl` would cut them off, and their intro lives in the
 * page help. They render in the frame of the Administration (title above the tab bar), without an
 * `<h1>` of their own (`hideHeading`), at full width, padding once from the shell's `<main>`.
 *
 * Since ADR 0461 the tab of such a page is a component of its own (`BestandteilReiter`), which also
 * appears in a mixed entry next to app tabs; the page of the pure entry
 * (`BestandteilEintragSeite`) now renders only the frame and the tab bar.
 *
 * An exception belongs in the guard, not silently in the code: every file outside of
 * `features/admin` that renders `AdminTabs` is listed here with a reason — and its form is checked.
 */
const AUSSERHALB: Record<string, string> = {
  'verwaltung/BestandteilEintragSeite.tsx':
    'Seiten der Core-Verwaltung: PageRenderer in voller Breite, Titel im Rahmen (ADR 0452).',
};

describe('AdminTabs außerhalb von features/admin nur mit begründeter Ausnahme (ADR 0452)', () => {
  const FEATURES = resolve(HERE, '../features');
  const ausserhalb = alleDateien(FEATURES)
    .filter((p) => !p.startsWith(`${ADMIN_DIR}/`))
    .filter((p) => /<AdminTabs\b/.test(ohneKommentare(readFileSync(p, 'utf8'))))
    .map((p) => relative(FEATURES, p));

  it('jede solche Datei steht in der Ausnahmeliste, und jeder Eintrag dort gibt es', () => {
    expect(ausserhalb.sort()).toEqual(Object.keys(AUSSERHALB).sort());
  });

  it('die Seite der Core-Verwaltung: ohne Überschrift der Seite, ohne Breitengrenze, Reiterwechsel ohne fremde Parameter', () => {
    const seite = ohneKommentare(
      readFileSync(join(FEATURES, 'verwaltung/BestandteilEintragSeite.tsx'), 'utf8')
    );
    const reiter = ohneKommentare(
      readFileSync(join(FEATURES, 'verwaltung/BestandteilReiter.tsx'), 'utf8')
    );
    expect(reiter).toMatch(/<PageRenderer[^>]*\bhideHeading\b/);
    expect(reiter).toMatch(/<PageRenderer[^>]*\bannounceHelp\b/);
    // The tab rule of the bundle pages (ADR 0461): no foreign parameters.
    expect(reiter).toMatch(/parameter:\s*'keine'/);
    expect(seite).toContain('bestandteilReiterTab(');
    for (const quelle of [seite, reiter]) {
      expect(quelle).not.toContain('<h1');
      expect(quelle).not.toContain('<AdminPageShell');
      // No width limit and no second padding around the page.
      expect(quelle).not.toMatch(
        /className="[^"]*\bmax-w-(4xl|5xl|6xl|7xl)\b[^"]*"[^>]*data-testid=\{`bestandteil-eintrag/
      );
      expect(quelle).not.toMatch(/className="[^"]*\bp-6\b/);
    }
  });
});
