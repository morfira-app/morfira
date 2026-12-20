// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guard: every fixed translation key in the source text is in **both** language files.
 *
 * If a key is missing, i18next displays the key itself — when starting from the clean tree every
 * template card carried “templates.use” as its button.
 * No type and no other test caught that; the language files are JSON, the call a string.
 *
 * Only what can be read without execution is checked: `t('a.b')`, `t("a.b")` and
 * `i18nKey="a.b"`. Composed keys (`t(\`elements.${typ}\`)`) are left out — they
 * need a `defaultValue` or their own check. Plural forms (`_one`/`_other` …) count
 * as present.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : dateien(pfad);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [pfad] : [];
  });
}

type Baum = { [k: string]: string | Baum };
const sprachen: Record<string, Baum> = {
  de: JSON.parse(readFileSync(resolve(SRC, 'locales/de.json'), 'utf8')) as Baum,
  en: JSON.parse(readFileSync(resolve(SRC, 'locales/en.json'), 'utf8')) as Baum,
};

function vorhanden(baum: Baum, schluessel: string): boolean {
  const teile = schluessel.split('.');
  const letzter = teile.pop()!;
  let knoten: string | Baum | undefined = baum;
  for (const teil of teile) {
    if (typeof knoten !== 'object') return false;
    knoten = knoten[teil];
  }
  if (typeof knoten !== 'object') return false;
  return Object.keys(knoten).some((k) => k === letzter || k.startsWith(`${letzter}_`));
}

const MUSTER = [
  /\bt\(\s*'([A-Za-z][\w-]*(?:\.[\w-]+)+)'/g,
  /\bt\(\s*"([A-Za-z][\w-]*(?:\.[\w-]+)+)"/g,
  /i18nKey="([A-Za-z][\w-]*(?:\.[\w-]+)+)"/g,
];

const verwendet = new Map<string, string>();
for (const datei of dateien(SRC)) {
  const text = readFileSync(datei, 'utf8');
  for (const muster of MUSTER) {
    for (const m of text.matchAll(muster)) {
      if (!verwendet.has(m[1]!)) verwendet.set(m[1]!, relative(SRC, datei));
    }
  }
}

describe('Übersetzungsschlüssel', () => {
  it('findet überhaupt Schlüssel (sonst prüft der Wächter nichts)', () => {
    expect(verwendet.size).toBeGreaterThan(1000);
  });

  for (const sprache of Object.keys(sprachen)) {
    it(`jeder verwendete Schlüssel steht in ${sprache}.json`, () => {
      const fehlend = [...verwendet]
        .filter(([k]) => !vorhanden(sprachen[sprache]!, k))
        .map(([k, datei]) => `${k} (${datei})`);
      expect(fehlend).toEqual([]);
    });
  }
});
