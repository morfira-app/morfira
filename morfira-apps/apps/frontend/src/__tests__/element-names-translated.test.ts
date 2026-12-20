// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAllElements } from '../features/elements/registry.js';

/**
 * Guard: every element type of the registry has its name in `elements.<type>` in de.json and en.json.
 *
 * `elementLabel()` falls back to the German `label` of the registry when the key is missing. On
 * 2026-12-08 that was the case for 23 of 71 types, so an English editor showed a mixed palette
 * (“Textfeld”, “Zahlenfeld”, “Umschalter” next to “Button”, “Table”).
 */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (lang: string) =>
  (JSON.parse(readFileSync(resolve(SRC, `locales/${lang}.json`), 'utf8')) as {
    elements: Record<string, unknown>;
  }).elements;

describe('element type names are translated', () => {
  const types = getAllElements().map((e) => e.type);

  it('the registry is loaded', () => {
    expect(types.length).toBeGreaterThan(50);
  });

  for (const lang of ['de', 'en']) {
    it(`every registered type has elements.<type> in ${lang}.json`, () => {
      const names = read(lang);
      const missing = types.filter((t) => typeof names[t] !== 'string' || names[t] === '');
      expect(missing).toEqual([]);
    });
  }
});
