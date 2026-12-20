#!/usr/bin/env node
/**
 * Sets title and order of the pages of the Core administration in the bundle.
 *
 *   node menue-struktur.mjs [bundle.json]
 *
 * **Since ADR 0452 there is no app menu of the Core administration anymore.** Its pages are tabs of the
 * entries in the section “KI & Wissen” (AI & Knowledge) of the Administration (instance level) — or tabs of a mixed
 * entry such as “KI-Modelle” (AI models) and “Betrieb” (operations) (ADR 0461, 0462). Which page stands in which entry at which place
 * is stated by **one** outline: `BESTANDTEIL_SEITEN_ORTE` in `@morfira/zod-schemas` (read from
 * the built package — run `pnpm build` first). From it this script maintains only what someone reads:
 *
 * - `meta.title` — the name of the tab (the tab bar reads it from `/nav`), of the page help and
 *   of the quick search hit. The names stand here because they are content of the bundle.
 * - `sortOrder` — in the order of the outline (the quick search sorts by it).
 *
 * Groups (`parentSlug`) and collapse behavior (`meta.collapseMode`) it no longer sets, it **removes**
 * them: only the menu of the app read both (`AppNav.tsx`), and the shell no longer shows that for this
 * built-in part — `/core-console/<page>` redirects into the Administration. A leftover that stayed behind
 * would look like an outline that applies. Guard: `core-console-bundle.test.ts`.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const datei = process.argv[2] ?? new URL('./core-console.json', import.meta.url).pathname;

let orte;
try {
  ({ BESTANDTEIL_SEITEN_ORTE: orte } = await import(
    new URL('../../packages/zod-schemas/dist/index.js', import.meta.url).href
  ));
} catch (err) {
  console.error(
    '✗ @morfira/zod-schemas ist nicht gebaut — vorher `pnpm build` (',
    err.message,
    ')'
  );
  process.exit(1);
}

/**
 * Title per page, as [German, English]: the title is written as an `$i18n` node (ADR 0026).
 */
const TITEL = {
  // AI operations
  dashboard: ['Übersicht', 'Overview'],
  monitoring: ['Agenten-Läufe', 'Agent runs'],
  traces: ['Traces', 'Traces'],
  autonomie: ['Autonomie', 'Autonomy'],
  audit: ['Änderungsprotokoll', 'Change log'],
  betrieb: ['Zustand', 'Health'],
  // Agents — the workplace first (ADR 0510): forms instead of JSON, test run, runs.
  arbeitsplatz: ['Agenten-Arbeitsplatz', 'Agent workspace'],
  agents: ['Agenten', 'Agents'],
  skills: ['Agenten-Skills', 'Agent skills'],
  prompts: ['Prompt-Vorlagen', 'Prompt templates'],
  'council-runs': ['Gremium-Läufe', 'Council runs'],
  eval: ['Eval-Datensätze', 'Eval datasets'],
  'eval-runs': ['Eval-Läufe', 'Eval runs'],
  // Extensions
  plugins: ['Plugins', 'Plugins'],
  tools: ['Werkzeuge', 'Tools'],
  'mcp-servers': ['MCP-Server', 'MCP servers'],
  // Knowledge base
  collections: ['Collections', 'Collections'],
  sources: ['Quellen', 'Sources'],
  dokumente: ['Dokumente', 'Documents'],
  rules: ['Verarbeitungsregeln', 'Processing rules'],
  notes: ['Notiz-Verwaltung', 'Note management'],
  'tools-rag': ['Retrieval-Test', 'Retrieval test'],
  // Notifications — mixed entry of the whole instance (ADR 0465); “Kontakte” (contacts) was dropped (F4).
  channels: ['Kanäle im Core', 'Channels in Core'],
  'event-rules': ['Event-Regeln', 'Event rules'],
  // AI settings
  settings: ['Einstellungen', 'Settings'],
  'api-keys': ['API-Schlüssel', 'API keys'],
  anbindung: ['Anbindung an Core', 'Connection to Core'],
  sitzungen: ['Gesprächsverlauf', 'Conversation history'],
  // AI models — mixed entry with tabs of the apps (ADR 0462). “Assistenten” (assistants): a Core setup is
  // not a model but model, knowledge and tools put together.
  models: ['Modelle im Core', 'Models in Core'],
  setups: ['Assistenten', 'Assistants'],
  playground: ['Playground', 'Playground'],
  // Operations › AI costs — next to the AI usage of the apps (ADR 0462)
  budgets: ['Budgets im Core', 'Budgets in Core'],
};

const reihenfolge = orte.filter((o) => o.bestandteil === 'core-verwaltung').map((o) => o.seite);

const bundle = JSON.parse(readFileSync(datei, 'utf8'));
const bekannt = new Map(bundle.pages.map((p) => [p.slug, p]));

// Check all directions: a page without an entry would have no tab, an entry without a page would be
// a tab into nothing, a title without a page a typo.
const inListe = new Set(reihenfolge);
const fehler = [
  ...[...bekannt.keys()].filter((s) => !inListe.has(s)).map((s) => `Seite ohne Eintrag: ${s}`),
  ...reihenfolge.filter((s) => !bekannt.has(s)).map((s) => `Reiter ohne Seite: ${s}`),
  ...reihenfolge.filter((s) => !TITEL[s]).map((s) => `Reiter ohne Titel: ${s}`),
  ...Object.keys(TITEL)
    .filter((s) => !inListe.has(s))
    .map((s) => `Titel ohne Reiter: ${s}`),
];
if (fehler.length) {
  for (const f of fehler) console.error('✗', f);
  process.exit(1);
}

reihenfolge.forEach((slug, index) => {
  const seite = bekannt.get(slug);
  const { collapseMode: _klappen, ...meta } = seite.meta ?? {};
  const [de, en] = TITEL[slug];
  seite.meta = { ...meta, title: { $i18n: { de, en } } };
  seite.parentSlug = null;
  seite.sortOrder = index;
  // Only `sortOrder` (ADR 0455, N1): a duplicate snake key once drifted apart.
  delete seite.sort_order;
});

/** Canonical form like `git-sync.canonicalJson` — stable sorting ⇒ readable git diffs. */
const sortDeep = (v) =>
  Array.isArray(v)
    ? v.map(sortDeep)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, sortDeep(v[k])])
        )
      : v;

writeFileSync(datei, JSON.stringify(sortDeep(bundle), null, 2) + '\n', 'utf8');

console.log(`Titel und Reihenfolge gesetzt → ${datei}`);
console.log(
  `  ${reihenfolge.length} Seiten in ${new Set(orte.map((o) => o.eintrag)).size} Einträgen`
);
