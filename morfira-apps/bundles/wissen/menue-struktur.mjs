#!/usr/bin/env node
/**
 * Sets title and menu hierarchy of the app “Wissen” (Knowledge) in the bundle.
 *
 *   node menue-struktur.mjs [bundle.json]
 *
 * The same design as `../core-console/menue-struktur.mjs` (the detailed reasoning is there):
 * the menu knows no pure folders, so the most important page of a section carries its name; every
 * section is collapsible and starts closed, the section of the open page opens the menu by itself. The
 * structure stands here and not by hand in the JSON, because it affects four fields per page
 * (`meta.title`, `meta.collapseMode`, `parentSlug`, `sortOrder`) — until 2026-10 all 13 pages hung
 * flat under one header, and two pairs had the same `sortOrder`, so that the database decided the
 * order. Guard: `wissen-bundle.test.ts`.
 *
 * Unlike there, the script writes the bundle back **in its key order**: the
 * Knowledge bundle is not canonically sorted, and a run should change only the structure, not every
 * line of the file.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const datei = process.argv[2] ?? new URL('./wissen.json', import.meta.url).pathname;

/**
 * The structure: [slug, [German title, English title], parent or null, extra meta] — the title is
 * written as an `$i18n` node (ADR 0026, Mehrsprachigkeit AP5c).
 *
 * Order in this list = order in the menu; sorted by frequency: what one needs daily
 * stands at the top, maintenance at the bottom.
 */
const STRUKTUR = [
  // ── Today: what you open the app for in the morning ───────────────────────
  ['tag', ['Heute', 'Today'], null],
  // The share target of the phone (`manifest.webmanifest` → `/wissen/teilen`). Opened
  // via the menu it showed an empty field — there is nothing to take over as long as nothing was shared.
  ['teilen', ['Geteiltes', 'Shared'], 'tag', { showInMenu: false }],

  // ── Notes: write and organize ──────────────────────────────────────────────
  // “Meine Notizen” (my notes) and “Gemeinsam” (shared) were two pages with the same list under a different filter;
  // since P3 it is a choice “Anzeigen” (show) on the workplace.
  // Since ADR 0385 “Notizen” (notes) is the notebook element; `note_id`
  // as an address parameter keeps the references from search, suggestions and “Wissen am Arbeitsort” (knowledge at the workplace) valid.
  ['notizen', ['Notizen', 'Notes'], null],
  ['vorlagen', ['Vorlagen', 'Templates'], 'notizen'],
  // The AI asks, the human answers (M8, Apps ADR 0351).
  ['interview', ['Interview', 'Interview'], 'notizen'],

  // ── Find: characters, meaning, properties, context ─────────────────────────
  ['suche', ['Suchen', 'Search'], null],
  ['fragen', ['Fragen', 'Ask'], 'suche'],
  ['sichten', ['Sichten', 'Views'], 'suche'],
  ['graph', ['Wissensnetz', 'Knowledge graph'], 'suche'],

  // ── Maintenance: what someone should look at, approve or clear away ───────
  ['pflege', ['Pflege', 'Maintenance'], null],
  ['eingang', ['Eingang', 'Inbox'], 'pflege'],
  // Change proposals to existing notes (M1, Core ADR-057) — a page of its own next to the inbox,
  // because the menu counter counts exactly one list; the review page is reached only from the list.
  ['vorschlaege', ['Vorschläge', 'Suggestions'], 'pflege'],
  ['vorschlag', ['Vorschlag prüfen', 'Review suggestion'], 'vorschlaege', { showInMenu: false }],
  ['papierkorb', ['Papierkorb', 'Trash'], 'pflege'],
  // Responsibility and review deadline (M5, Core ADR-061).
  ['zustaendigkeit', ['Zuständigkeit', 'Responsibility'], 'pflege'],
  // Knowledge per table and anchors without a target (M4b, Apps ADR 0350).
  ['abdeckung', ['Abdeckung', 'Coverage'], 'pflege'],
];

const bundle = JSON.parse(readFileSync(datei, 'utf8'));
const bekannt = new Map(bundle.pages.map((p) => [p.slug, p]));

// Check both directions: a page without an entry would stay without a place in the menu, an entry without a
// page is a typo that silently does nothing.
const inListe = new Set(STRUKTUR.map(([slug]) => slug));
const fehlenInListe = [...bekannt.keys()].filter((s) => !inListe.has(s));
const fehlenImBundle = [...inListe].filter((s) => !bekannt.has(s));
if (fehlenInListe.length || fehlenImBundle.length) {
  if (fehlenInListe.length)
    console.error('✗ Seite ohne Eintrag in STRUKTUR:', fehlenInListe.join(', '));
  if (fehlenImBundle.length)
    console.error('✗ Eintrag ohne Seite im Bündel:', fehlenImBundle.join(', '));
  process.exit(1);
}

// Only whoever has visible children in the menu is collapsible — a hidden subpage does not turn
// “Heute” (Today) into a section, otherwise the entry would carry an arrow that opens nothing.
const gruppenKoepfe = new Set(
  STRUKTUR.filter(([, , elternteil, extra]) => elternteil && extra?.showInMenu !== false).map(
    ([, , elternteil]) => elternteil
  )
);

STRUKTUR.forEach(([slug, titel, elternteil, extraMeta], index) => {
  const seite = bekannt.get(slug);
  const { collapseMode: _alt, showInMenu: _sichtbar, ...meta } = seite.meta ?? {};
  const klappen = gruppenKoepfe.has(slug) ? { collapseMode: 'collapsed' } : {};
  const [de, en] = titel;
  seite.meta = { ...meta, title: { $i18n: { de, en } }, ...klappen, ...(extraMeta ?? {}) };
  seite.parentSlug = elternteil;
  seite.sortOrder = index;
  seite.sort_order = index;
});

// Store the pages in menu order — then the bundle reads like the menu.
bundle.pages.sort((a, b) => a.sortOrder - b.sortOrder);

writeFileSync(datei, JSON.stringify(bundle, null, 2) + '\n', 'utf8');

const oben = STRUKTUR.filter(([, , e]) => e === null).length;
console.log(`Menü-Struktur gesetzt → ${datei}`);
console.log(
  `  ${STRUKTUR.length} Seiten · ${oben} Rubriken · ${STRUKTUR.length - oben} eingerückt`
);
console.log(`  klappbar, starten zu: ${[...gruppenKoepfe].join(', ')}`);
