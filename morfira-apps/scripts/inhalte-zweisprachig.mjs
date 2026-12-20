#!/usr/bin/env node
/**
 * Shipped app content in two languages (Mehrsprachigkeit AP5c, ADR 0026).
 *
 * The bundles in `bundles/` (and the templates) carry the visible texts of their pages — page titles,
 * page help, element labels, help texts, empty texts — as German strings. A text becomes bilingual as
 * an `$i18n` node (`{ "$i18n": { "de": "…", "en": "…" } }`); `loadPage` and the menu flatten it to the
 * reader's language.
 *
 *   node scripts/inhalte-zweisprachig.mjs extract <bundle.json> <out.json>
 *       writes every visible text that is still a plain string: { "<json pointer>": "<German>" }
 *   node scripts/inhalte-zweisprachig.mjs apply <bundle.json> <en.json>
 *       turns each listed string into { "$i18n": { "de": <current>, "en": <given> } }; a pointer whose
 *       German changed since the extraction is refused (the translation would be of another text)
 *   node scripts/inhalte-zweisprachig.mjs check <bundle.json>
 *       lists visible German texts that are still plain strings (exit 1 if any)
 *
 * Which strings are visible text is decided by `visibleTexts` in `@morfira/builder-shared`
 * (`sichtbare-texte.ts`) — the same function the guard `buendel-zweisprachig.test.ts` uses. Build the
 * packages first (`pnpm build`).
 */
import { readFileSync, writeFileSync } from 'node:fs';

const shared = await import(
  new URL('../packages/builder-shared/dist/index.js', import.meta.url).href
).catch((err) => {
  console.error(
    '✗ @morfira/builder-shared ist nicht gebaut — vorher `pnpm build` (',
    err.message,
    ')'
  );
  process.exit(1);
});
const { visibleTexts } = shared;

function getAt(obj, ptr) {
  return ptr
    .split('/')
    .slice(1)
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function setAt(obj, ptr, value) {
  const parts = ptr
    .split('/')
    .slice(1)
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  const last = parts.pop();
  const parent = parts.reduce((o, k) => o[k], obj);
  parent[last] = value;
}

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const write = (f, d) => writeFileSync(f, JSON.stringify(d, null, 2) + '\n', 'utf8');

async function main() {
  const [cmd, file, other] = process.argv.slice(2);
  const bundle = file ? read(file) : null;
  if (cmd === 'extract' && bundle && other) {
    const plain = Object.fromEntries(visibleTexts(bundle).filter(([, v]) => typeof v === 'string'));
    write(other, plain);
    const words = Object.values(plain).join(' ').split(/\s+/).length;
    console.warn(`${Object.keys(plain).length} Texte, ${words} Wörter → ${other}`);
  } else if (cmd === 'apply' && bundle && other) {
    const en = read(other);
    const source = other.replace(/en\.json$/, 'de.json');
    let de = null;
    try {
      de = read(source);
    } catch {
      // no extraction file next to it — the current text is taken as the German source
    }
    let n = 0;
    const refused = [];
    for (const [ptr, english] of Object.entries(en)) {
      const current = getAt(bundle, ptr);
      if (typeof current !== 'string' || (de && de[ptr] !== current)) {
        refused.push(ptr);
        continue;
      }
      setAt(bundle, ptr, { $i18n: { de: current, en: english } });
      n++;
    }
    write(file, bundle);
    console.warn(`${n} Texte zweisprachig, ${refused.length} abgelehnt`);
    for (const p of refused) console.warn(`  ✗ ${p}`);
    if (refused.length) process.exitCode = 1;
  } else if (cmd === 'check' && bundle) {
    const plain = visibleTexts(bundle).filter(([, v]) => typeof v === 'string');
    for (const [p, v] of plain) console.warn(`  ${p}: ${String(v).slice(0, 80)}`);
    console.warn(`${plain.length} einsprachige Texte`);
    if (plain.length) process.exitCode = 1;
  } else {
    console.error('Usage: inhalte-zweisprachig.mjs extract|apply|check <bundle.json> [file]');
    process.exitCode = 2;
  }
}

await main();
