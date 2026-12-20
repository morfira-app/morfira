#!/usr/bin/env node
/**
 * The factory templates in two languages — the translators' tool (Mehrsprachigkeit AP5d, ADR 0026).
 *
 *   node db/templates/vorlagen-texte.mjs extract <dir>
 *       writes <dir>/<slug>-de.json per template: { "<json pointer>": "<German>" } for every text that
 *       is not translated yet — page texts, labels of the data model, free-text sample values — and
 *       prints the counts
 *   node db/templates/vorlagen-texte.mjs merge <dir>
 *       for every <dir>/<slug>-en.json ({ "<json pointer>": "<English>" }, same pointers as the
 *       extraction next to it): adds the pairs to i18n/<slug>.json; nothing is written for a template
 *       with a refused entry (German changed since the extraction, token lost, no text there)
 *
 * What counts as a text is decided by `templateTexts` in `@morfira/builder-shared`
 * (`vorlagen-texte.ts`) — the same function the seed script and the guard
 * `vorlagen-zweisprachig.test.ts` use. Build the packages first (`pnpm turbo run build --filter='./packages/*'`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES, overlayPath, readOverlay } from './katalog.mjs';

const { applyTemplateOverlay, templateTexts } = await import(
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

function extract(dir) {
  const sum = { texts: 0, words: 0 };
  for (const t of TEMPLATES) {
    const { bundle } = applyTemplateOverlay(t.bundle, readOverlay(t.slug));
    const open = templateTexts(bundle).filter((x) => typeof x.value === 'string');
    write(
      join(dir, `${t.slug}-de.json`),
      Object.fromEntries(open.map((x) => [x.pointer, x.value]))
    );
    const part = (kind) => {
      const texts = open.filter((x) => x.kind === kind).map((x) => x.value);
      return `${kind} ${texts.length}/${words(texts)}/${new Set(texts).size}`;
    };
    const all = open.map((x) => x.value);
    sum.texts += all.length;
    sum.words += words(all);
    console.log(
      `${t.slug.padEnd(24)} ${String(all.length).padStart(5)} Texte ${String(words(all)).padStart(6)} Wörter  (Texte/Wörter/verschieden: ${part('page')}, ${part('model')}, ${part('sample')})`
    );
  }
  console.log(
    `${'gesamt'.padEnd(24)} ${String(sum.texts).padStart(5)} Texte ${String(sum.words).padStart(6)} Wörter`
  );
}

function merge(dir) {
  let failed = false;
  for (const t of TEMPLATES) {
    const enFile = join(dir, `${t.slug}-en.json`);
    if (!existsSync(enFile)) continue;
    const de = read(join(dir, `${t.slug}-de.json`));
    const overlay = { ...readOverlay(t.slug) };
    for (const [pointer, en] of Object.entries(read(enFile))) {
      overlay[pointer] = { de: de[pointer], en };
    }
    const { refused } = applyTemplateOverlay(t.bundle, overlay);
    if (refused.length) {
      failed = true;
      for (const r of refused) console.error(`✗ ${t.slug} ${r.pointer} (${r.reason})`);
      continue;
    }
    write(overlayPath(t.slug), overlay);
    console.log(`✓ ${t.slug}: ${Object.keys(overlay).length} Übersetzungen`);
  }
  if (failed) process.exitCode = 1;
}

const [cmd, dir] = process.argv.slice(2);
if (cmd === 'extract' && dir) extract(dir);
else if (cmd === 'merge' && dir) merge(dir);
else {
  console.error('Aufruf: vorlagen-texte.mjs extract|merge <dir>');
  process.exitCode = 2;
}
