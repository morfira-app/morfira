import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HELP_CATEGORIES } from '@morfira/zod-schemas';
import { SYSTEM_PROMPT } from '../services/ai/system-prompt.js';
import { AGENT_TOOLS } from '../services/ai/tools.js';

/**
 * A help category lives in six places (industry guides U17, ADR 0398): Zod list, seed,
 * CHECK of the table, generator output, Help center and translation. If it is missing in one, it fails
 * silently — the seed skips the folder, the table rejects it, or the Help center shows
 * `helpCenter.category.branche` as a raw key. That is how it was with `design` (migration 127 came later).
 */

const APPS = join(import.meta.dirname, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(APPS, p), 'utf8');

/** The list from the most recent migration that sets the CHECK of the help table. */
function checkListe(): string[] {
  const dir = join(APPS, 'db', 'migrations');
  const letzte = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .filter((f) => readFileSync(join(dir, f), 'utf8').includes('help_doc_category_check'))
    .at(-1)!;
  const sql = readFileSync(join(dir, letzte), 'utf8');
  const inListe = /CHECK \(category IN \(([^)]*)\)\)/.exec(sql)![1]!;
  return [...inListe.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
}

describe('Hilfe-Kategorien sind überall dieselben', () => {
  it.each([...HELP_CATEGORIES])('%s: Seed, CHECK, Ordner, Hilfe-Center, Übersetzung', (kat) => {
    expect(read('db/help-seed.ts')).toContain(`'${kat}'`);
    expect(checkListe()).toContain(kat);
    const ordner = join(APPS, 'docs', 'help', kat);
    expect(existsSync(ordner) && readdirSync(ordner).some((f) => f.endsWith('.md'))).toBe(true);
    expect(read('apps/frontend/src/features/help/HelpCenterPage.tsx')).toContain(`'${kat}'`);
    for (const lang of ['de', 'en']) {
      const de = JSON.parse(read(`apps/frontend/src/locales/${lang}.json`)) as {
        helpCenter: { category: Record<string, string> };
      };
      expect(de.helpCenter.category[kat]).toBeTruthy();
    }
  });
});

describe('Branchen-Leitfäden (U17)', () => {
  const guide = (n: string) => read(`docs/help/branche/${n}.md`);

  it('tragen das Deutungswissen, das in den Demo-Läufen fehlte', () => {
    // Village shop: an "Ablaufdatum" (expiry date) without a type, allergens as free text, HACCP overridable.
    expect(guide('lebensmittel')).toMatch(/Verbrauchsdatum[\s\S]*darf nicht mehr verkauft werden/);
    expect(guide('lebensmittel')).toContain('Sesam');
    // HACCP immutable (since ADR 0406 as `appendOnly`) and the measure as a rule (ADR 0405).
    expect(guide('lebensmittel')).toContain('"appendOnly": true');
    expect(guide('lebensmittel')).toContain('"check": "NOT(ISBLANK(massnahme))"');
    expect(guide('handwerk')).toContain('§ 35a EStG');
    // Architecture firm: HOAI shares, the sum must come to 100 %.
    const lph = [...guide('planungsbuero').matchAll(/LPH \d [^%]*?(\d+) %/g)].map((m) =>
      Number(m[1])
    );
    expect(lph).toHaveLength(9);
    expect(lph.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('der Assistent kennt sie: Prompt und get_config_help nennen die Scopes', () => {
    expect(SYSTEM_PROMPT).toContain("'branche.lebensmittel'");
    const hilfe = AGENT_TOOLS.find((t) => t.definition.name === 'get_config_help')!;
    for (const n of ['lebensmittel', 'handwerk', 'planungsbuero']) {
      expect(hilfe.definition.description).toContain(`'branche.${n}'`);
    }
  });

  it('create_app nennt sie im Ergebnis — der letzte Text vor dem Datenmodell (Demo-Lauf 908)', () => {
    const aufbau = read('apps/backend/src/services/ai/tools-aufbau.ts');
    const note = aufbau.slice(
      aufbau.indexOf("'New empty app created."),
      aufbau.indexOf("name: 'set_navigation'")
    );
    for (const n of ['lebensmittel', 'handwerk', 'planungsbuero']) {
      expect(note).toContain(`'branche.${n}'`);
    }
  });
});
