import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { HELP_SPEC_CATEGORIES } from './help-content/build.js';
import {
  applyHelpOverlay,
  readHelpOverlay,
  specTexts,
  writeHelpOverlay,
  type HelpOverlay,
} from './help-content/i18n.js';

/**
 * The builder help in two languages — the translators' tool (Mehrsprachigkeit AP6, ADR 0060).
 *
 *   pnpm tsx db/help-texte.ts extract <dir>
 *       writes <dir>/help-de.json: { "<category>/<type>/<pointer>": "<German>" } for every spec text
 *       without a current translation, grouped by category in the order of the documents, and
 *       prints the counts (texts, words, distinct texts) per category
 *   pnpm tsx db/help-texte.ts merge <dir>
 *       reads <dir>/help-en.json (same keys as the extraction next to it, values English) and adds the
 *       pairs to db/help-content/i18n/<module>.json; nothing is written for a module with a refused
 *       entry (German changed since the extraction, token or code span lost, no such text)
 *
 * Then `pnpm help:generate --lang=en` writes docs/help/en/. A stale entry is translated anew from the
 * new German, not deleted.
 */

const words = (texts: string[]) => texts.join(' ').split(/\s+/).filter(Boolean).length;
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;

function extract(dir: string): void {
  const out: Record<string, string> = {};
  const all: string[] = [];
  for (const [category, module, specs] of HELP_SPEC_CATEGORIES) {
    const overlay = readHelpOverlay(module);
    const open = Object.entries(specs).flatMap(([typeKey, spec]) =>
      specTexts(category, typeKey, spec).filter((t) => overlay[t.key]?.de !== t.value)
    );
    for (const t of open) out[t.key] = t.value;
    const texts = open.map((t) => t.value);
    all.push(...texts);
    console.log(
      `${category.padEnd(14)} ${String(texts.length).padStart(6)} texts ${String(words(texts)).padStart(7)} words ${String(new Set(texts).size).padStart(6)} distinct`
    );
  }
  writeFileSync(join(dir, 'help-de.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(
    `${'total'.padEnd(14)} ${String(all.length).padStart(6)} texts ${String(words(all)).padStart(7)} words ${String(new Set(all).size).padStart(6)} distinct (${words([...new Set(all)])} words)`
  );
}

function merge(dir: string): void {
  const enFile = join(dir, 'help-en.json');
  if (!existsSync(enFile)) throw new Error(`${enFile} missing`);
  const de = read(join(dir, 'help-de.json'));
  const en = read(enFile);
  let failed = false;
  for (const [category, module, specs] of HELP_SPEC_CATEGORIES) {
    const overlay: HelpOverlay = { ...readHelpOverlay(module) };
    for (const [key, text] of Object.entries(en)) {
      const german = de[key];
      if (key.startsWith(`${category}/`) && german !== undefined) {
        overlay[key] = { de: german, en: text };
      }
    }
    const refused = Object.entries(specs).flatMap(
      ([typeKey, spec]) => applyHelpOverlay(category, typeKey, spec, overlay).refused
    );
    const known = new Set(
      Object.entries(specs).flatMap(([typeKey, spec]) =>
        specTexts(category, typeKey, spec).map((t) => t.key)
      )
    );
    const orphans = Object.keys(overlay).filter((k) => !known.has(k));
    if (refused.length || orphans.length) {
      failed = true;
      for (const r of refused) console.error(`✗ ${r.key} (${r.reason})`);
      for (const k of orphans) console.error(`✗ ${k} (no such text)`);
      continue;
    }
    // Stable order: the order of the texts in the documents.
    const ordered: HelpOverlay = {};
    for (const [typeKey, spec] of Object.entries(specs)) {
      for (const t of specTexts(category, typeKey, spec)) {
        const entry = overlay[t.key];
        if (entry) ordered[t.key] = entry;
      }
    }
    writeHelpOverlay(module, ordered);
    console.log(`✓ ${module}: ${Object.keys(ordered).length} translations`);
  }
  if (failed) process.exitCode = 1;
}

const [cmd, dir] = process.argv.slice(2);
if (cmd === 'extract' && dir) extract(dir);
else if (cmd === 'merge' && dir) merge(dir);
else {
  console.error('Usage: help-texte.ts extract|merge <dir>');
  process.exitCode = 2;
}
