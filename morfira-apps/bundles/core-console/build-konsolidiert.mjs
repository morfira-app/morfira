#!/usr/bin/env node
/**
 * Builds the **consolidated** core-console bundle from two source exports.
 *
 * Why a script and not a one-off manual step: merging is error-prone in three places
 * (nav order, connector references, dead base URLs), and it will
 * repeat — with the next state of the Knowledge pages as well as with a re-derivation of the
 * factory state. A script can be checked, a manual step cannot.
 *
 *   node build-konsolidiert.mjs <console-export.json> <wissen-export.json> <ziel.json>
 *
 * The inputs are raw `GET /api/admin/apps/:id/export` responses (with a `data` envelope or without).
 */
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const fuerRepo = args.includes('--fuer-repo');
const pos = args.filter((a) => !a.startsWith('--'));
// Two call forms. The merge is needed exactly once; after that the app is consolidated and the
// recurring task is only the change of form instance→repo when playing back the actual state.
// Building a second path for that would mean duplicating the host check — the place where one
// least wants to have it twice.
const [consoleFile, wissenFile, outFile] = pos.length === 2 ? [pos[0], null, pos[1]] : pos;
if (!consoleFile || !outFile) {
  console.error('Usage: build-konsolidiert.mjs [--fuer-repo] <console.json> [wissen.json] <ziel.json>');
  console.error('  drei Dateien: Merge Konsole + Wissen');
  console.error('  zwei Dateien: nur Formwechsel (die Quelle ist bereits konsolidiert)');
  console.error('  ohne --fuer-repo: Ist-Form der Instanz (Host bleibt, wie er ist) — zum Einspielen');
  console.error('  mit  --fuer-repo: Dev-Form (Prod-Host → localhost) — zum Einchecken');
  process.exit(1);
}

const load = (f) => {
  const raw = JSON.parse(readFileSync(f, 'utf8'));
  return raw.data ?? raw;
};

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

/**
 * Writes the internal Compose host back to the dev host — the **opposite direction** of the
 * seed rewrite. Only for the checked-in source: there `localhost` belongs, because otherwise source and
 * seed result diverge (`core-console-bundle.test.ts`).
 */
const devHost = (s) =>
  s.replace(/https?:\/\/core-backend:8000/g, 'http://localhost:8000').replace(/^core-backend$/, 'localhost');

function zuDevHost(node) {
  // Strings are replaced at **every** place, also as bare array entries: the hostname stands
  // not only in `baseUrl` but also in `allowPrivateHosts: ["core-backend"]`. A variant
  // that touches only object values overlooks exactly this list.
  if (typeof node === 'string') return devHost(node);
  if (Array.isArray(node)) return node.map(zuDevHost);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, zuDevHost(v)]));
}

/**
 * Checks the **host neutrality** of the result — it deliberately corrects NOTHING.
 *
 * The checked-in bundle is intentionally a **dev bundle** with `localhost:8000`; the internal
 * Compose host is set only by the seed rewrite when it is imported. If `core-backend` stood in the source,
 * it would diverge from the seed result — exactly what `core-console-bundle.test.ts` guards. A
 * "healing" at this point would therefore be no fix but a breach of the convention.
 */
function pruefeHostNeutral(node, funde, pfad = '') {
  // Same traversal as `zuDevHost` — checker and correction must see the same places,
  // otherwise the checker reports "clean" for places the correction never reached.
  if (typeof node === 'string') {
    if (node.includes('core-backend')) funde.push(pfad || '<wurzel>');
    return;
  }
  if (Array.isArray(node))
    return node.forEach((n, i) => pruefeHostNeutral(n, funde, `${pfad}[${i}]`));
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) pruefeHostNeutral(v, funde, `${pfad}.${k}`);
}

const con = load(consoleFile);
const wis = wissenFile ? load(wissenFile) : {};
const stats = [];

// ── Pages: Knowledge behind the console pages, its own sort block ───────────────
// The Knowledge pages form a block of their own in the menu. `sortOrder` gets an offset beyond
// all console pages, so that the existing order stays untouched.
const maxSort = Math.max(
  0,
  ...(con.pages ?? []).map((p) => Number(p.sortOrder ?? p.sort_order ?? 0))
);
// Only `sortOrder` — the import reads it; a second key `sort_order` on the page would drift
// unnoticed (ADR 0455).
const wissenPages = (wis.pages ?? []).map(({ sort_order: _alt, ...p }, i) => ({
  ...p,
  sortOrder: maxSort + 100 + i,
}));

const merged = {
  ...con,
  pages: [...(con.pages ?? []), ...wissenPages],
  actions: [...(con.actions ?? []), ...(wis.actions ?? [])],
  httpConnectors: [...(con.httpConnectors ?? []), ...(wis.httpConnectors ?? [])],
  variables: [...(con.variables ?? []), ...(wis.variables ?? [])],
  fragments: [...(con.fragments ?? []), ...(wis.fragments ?? [])],
};

// Two purposes, two forms: what goes into the instance keeps its host; what goes into the repo carries
// the dev host — and is checked for it instead of relying on it.
const healed = fuerRepo ? zuDevHost(merged) : merged;
if (fuerRepo) {
  pruefeHostNeutral(healed, stats);
  if (stats.length > 0) {
    console.error('✗ Prod-Host in der Repo-Form — der Rückschrieb hat etwas übersehen:');
    for (const f of stats) console.error(`    ${f}`);
    process.exit(1);
  }
}

writeFileSync(outFile, JSON.stringify(sortDeep(healed), null, 2) + '\n', 'utf8');

console.log(`konsolidiert → ${outFile}`);
console.log(
  `  Seiten:      ${healed.pages.length} (${con.pages?.length ?? 0} Konsole + ${wissenPages.length} Wissen)`
);
console.log(`  Aktionen:    ${healed.actions.length}`);
console.log(`  Connectoren: ${healed.httpConnectors.length}`);
console.log(`  Variablen:   ${healed.variables.length}`);
console.log(`  Fragmente:   ${healed.fragments.length}`);
console.log(`  Form: ${fuerRepo ? 'Repo (Dev-Host, host-neutral geprüft)' : 'Instanz (Host unverändert)'}`);
