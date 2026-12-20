// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import { STEP_TYPES } from '../../admin/action-steps.js';
import { WF_STEP_TYPES } from '../../admin/workflow-steps.js';
import { BLOCK_TYPES } from '../../admin/report-blocks.js';

/**
 * Coverage guard for the help system: for EVERY registered type of all four builder categories
 * a docs/help/<category>/<type>.md must exist. Fails as soon as a new element/step/block type is
 * added without a matching help file (see CLAUDE.md, rule on help documentation).
 * cwd = apps/frontend → repo root two levels up.
 */
const HELP_DIR = resolve(process.cwd(), '..', '..', 'docs', 'help');
const REGISTRY = resolve(process.cwd(), 'src', 'features', 'elements', 'registry.ts');
const ELEMENT_SPECS_FILE = resolve(process.cwd(), '..', '..', 'db', 'help-content', 'elements.ts');

/** Element types from registry.ts (only the `  type: '...'` lines at top-level indentation). */
function elementTypes(): string[] {
  const src = readFileSync(REGISTRY, 'utf8');
  const out: string[] = [];
  const re = /^ {2}type: '([^']+)',?$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) out.push(m[1]!);
  return out;
}

const DESIGN_SPECS_FILE = resolve(ELEMENT_SPECS_FILE, '..', 'design.ts');

const cases: Array<[string, readonly string[]]> = [
  ['element', elementTypes()],
  ['action_step', STEP_TYPES],
  ['workflow_step', WF_STEP_TYPES],
  ['report_block', BLOCK_TYPES],
];

describe('Hilfe-Dokumente decken alle Builder-Typen ab', () => {
  for (const [category, types] of cases) {
    it(`${category}: jede Datei existiert`, () => {
      expect(types.length).toBeGreaterThan(0);
      const missing = types.filter((t) => !existsSync(resolve(HELP_DIR, category, `${t}.md`)));
      expect(missing, `Fehlende Hilfe-Dateien in docs/help/${category}/`).toEqual([]);
    });

    // English lives in docs/help/en/ (Mehrsprachigkeit AP6), written by the generator from the
    // overlays in db/help-content/i18n/.
    it(`${category}: jede englische Datei existiert`, () => {
      const missing = types.filter(
        (t) => !existsSync(resolve(HELP_DIR, 'en', category, `${t}.md`))
      );
      expect(missing, `Fehlende Hilfe-Dateien in docs/help/en/${category}/`).toEqual([]);
    });
  }

  it('design: Leitfäden und Specs decken sich in beide Richtungen (ADR 0088)', () => {
    // As with the elements: the source is the specs (db/help-content/design.ts) — a file without a
    // spec does not survive the next generator run, a spec without a file was never generated.
    const src = readFileSync(DESIGN_SPECS_FILE, 'utf8');
    // With and without quotation marks — Prettier leaves them out for a name without a hyphen.
    const specKeys = [...src.matchAll(/^ {2}'?([a-z-]+)'?: \{$/gm)].map((m) => m[1]!);
    expect(specKeys.length).toBeGreaterThan(0);
    const ohneDatei = specKeys.filter((t) => !existsSync(resolve(HELP_DIR, 'design', `${t}.md`)));
    expect(ohneDatei, 'Design-Specs ohne generierte Datei — Generator laufen lassen').toEqual([]);
    const dateien = readdirSync(resolve(HELP_DIR, 'design'))
      .filter((f) => f.endsWith('.md'))
      .map((f) => f.replace(/\.md$/, ''));
    const ohneSpec = dateien.filter((t) => !specKeys.includes(t));
    expect(ohneSpec, 'Design-Dateien ohne Spec in db/help-content/design.ts').toEqual([]);
  });

  it('element: jeder Typ hat auch eine Spec — sonst erzeugt der Generator ihn nie', () => {
    // The existence of a file says nothing about its currency: `generate-help-docs.ts` runs over
    // `ELEMENT_SPECS`, and whoever is missing there keeps for ever the table it was once created
    // with. On 2026-08-20 this was noticed when the switch to property groups (ADR 0082) updated
    // 54 of 60 files — the six without a spec kept claiming "(Gruppe: Allgemein)", a grouping
    // that no longer existed.
    const src = readFileSync(ELEMENT_SPECS_FILE, 'utf8');
    const ohneSpec = elementTypes().filter(
      (t) => !new RegExp(`^  '?${t.replace('-', '-')}'?: \\{$`, 'm').test(src)
    );
    expect(ohneSpec, `Element-Typen ohne Eintrag in db/help-content/elements.ts`).toEqual([]);
  });
});
