#!/usr/bin/env node
/**
 * The factory templates in two languages — the translators' tool (Mehrsprachigkeit AP5d, ADR 0026, 0640).
 *
 *   node db/templates/vorlagen-texte.mjs extract <dir>
 *       writes per template what is not translated yet, and prints the counts:
 *       <dir>/<slug>-de.json          { "<json pointer>": "<German>" } — page texts, labels of the data
 *                                     model, free-text sample values
 *       <dir>/<slug>-content-de.json  { "<German>": ["<place>", …] } — what the app compares, stores and
 *                                     says: select values, messages of actions, words in queries. The
 *                                     places tell what a word is; one entry holds for all of them
 *   node db/templates/vorlagen-texte.mjs merge <dir>
 *       <dir>/<slug>-en.json          { "<json pointer>": "<English>" }, same pointers as the extraction
 *                                     next to it: adds the pairs to i18n/<slug>.json
 *       <dir>/<slug>-content-en.json  { "<German>": "<English>" }: adds them to i18n/content/<slug>.json
 *                                     and drops what the template no longer contains. A word that stays —
 *                                     a name, a unit, a key — is its own translation
 *       Nothing is written for a template with a refused entry (German changed since the extraction,
 *       token lost, no such text).
 *
 * What counts is decided by `templateTexts` and `contentStrings` in `@morfira/builder-shared` — the same
 * functions the seed script and the guards `vorlagen-zweisprachig.test.ts` and
 * `template-content-shipped.test.ts` use. Build the packages first
 * (`pnpm turbo run build --filter='./packages/*'`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES, contentPath, overlayPath, readContent, readOverlay } from './katalog.mjs';

const { applyTemplateOverlay, checkContentTable, contentStrings, templateTexts } = await import(
  new URL('../../packages/builder-shared/dist/index.js', import.meta.url).href
).catch((err) => {
  console.error(
    '✗ @morfira/builder-shared ist nicht gebaut — vorher die Pakete bauen (',
    err.message,
    ')'
  );
  process.exit(1);
});

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const write = (f, d) => writeFileSync(f, JSON.stringify(d, null, 2) + '\n', 'utf8');
const words = (texts) => texts.join(' ').split(/\s+/).filter(Boolean).length;
/** The bundle with its texts laid over: what is a text there is no content (`contentStrings`). */
const withTexts = (t) => applyTemplateOverlay(t.bundle, readOverlay(t.slug)).bundle;

function extract(dir) {
  const sum = { texts: 0, words: 0, content: 0 };
  for (const t of TEMPLATES) {
    const bundle = withTexts(t);
    const open = templateTexts(bundle).filter((x) => typeof x.value === 'string');
    write(
      join(dir, `${t.slug}-de.json`),
      Object.fromEntries(open.map((x) => [x.pointer, x.value]))
    );
    const content = checkContentTable(bundle, readContent(t.slug) ?? {}).missing;
    write(
      join(dir, `${t.slug}-content-de.json`),
      Object.fromEntries(content.map((c) => [c.text, c.places]))
    );
    const part = (kind) => {
      const texts = open.filter((x) => x.kind === kind).map((x) => x.value);
      return `${kind} ${texts.length}/${words(texts)}/${new Set(texts).size}`;
    };
    const all = open.map((x) => x.value);
    sum.texts += all.length;
    sum.words += words(all);
    sum.content += content.length;
    console.log(
      `${t.slug.padEnd(24)} ${String(all.length).padStart(5)} Texte ${String(words(all)).padStart(6)} Wörter  (Texte/Wörter/verschieden: ${part('page')}, ${part('model')}, ${part('sample')})  Inhalt ${content.length}`
    );
  }
  console.log(
    `${'gesamt'.padEnd(24)} ${String(sum.texts).padStart(5)} Texte ${String(sum.words).padStart(6)} Wörter  Inhalt ${sum.content}`
  );
}

/** Page texts, data model, sample texts → `i18n/<slug>.json`. Returns whether all entries fit. */
function mergeTexts(t, dir) {
  const enFile = join(dir, `${t.slug}-en.json`);
  if (!existsSync(enFile)) return true;
  const de = read(join(dir, `${t.slug}-de.json`));
  const overlay = { ...readOverlay(t.slug) };
  for (const [pointer, en] of Object.entries(read(enFile))) {
    overlay[pointer] = { de: de[pointer], en };
  }
  const { refused } = applyTemplateOverlay(t.bundle, overlay);
  for (const r of refused) console.error(`✗ ${t.slug} ${r.pointer} (${r.reason})`);
  if (refused.length) return false;
  write(overlayPath(t.slug), overlay);
  console.log(`✓ ${t.slug}: ${Object.keys(overlay).length} Übersetzungen`);
  return true;
}

/** Select values, messages, words in queries → `i18n/content/<slug>.json`, in the order of the template. */
function mergeContent(t, dir) {
  const enFile = join(dir, `${t.slug}-content-en.json`);
  if (!existsSync(enFile)) return true;
  const added = read(enFile);
  const bundle = withTexts(t);
  const { unused, broken } = checkContentTable(bundle, added);
  for (const text of unused) console.error(`✗ ${t.slug} „${text}“ (kein Inhalt der Vorlage)`);
  for (const text of broken)
    console.error(`✗ ${t.slug} „${text}“ (leer oder Platzhalter verloren)`);
  if (unused.length || broken.length) return false;
  const known = { ...readContent(t.slug), ...added };
  const table = Object.fromEntries(
    contentStrings(bundle)
      .filter((c) => Object.hasOwn(known, c.text))
      .map((c) => [c.text, known[c.text]])
  );
  write(contentPath(t.slug), table);
  console.log(`✓ ${t.slug}: ${Object.keys(table).length} Inhalte`);
  return true;
}

function merge(dir) {
  for (const t of TEMPLATES) {
    if (!mergeTexts(t, dir) || !mergeContent(t, dir)) process.exitCode = 1;
  }
}

const [cmd, dir] = process.argv.slice(2);
if (cmd === 'extract' && dir) extract(dir);
else if (cmd === 'merge' && dir) merge(dir);
else {
  console.error('Aufruf: vorlagen-texte.mjs extract|merge <dir>');
  process.exitCode = 2;
}
