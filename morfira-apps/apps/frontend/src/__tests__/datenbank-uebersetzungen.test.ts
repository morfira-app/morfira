// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Guard: every fixed translation key of the “Datenbank” workbench and the console is in
 * `de.json` **and** `en.json`. If one is missing, the UI shows the raw key
 * (`database.truncate`) — that is how “Leeren”/“Duplizieren” (empty/duplicate) almost went live; no other test saw it, only
 * the browser acceptance (ADR 0234). Plural forms count via `_other`.
 */

const SRC = join(import.meta.dirname, '..');
const ORDNER = ['features/admin/database', 'features/admin/db-console'];

function keysIn(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/\bt\(\s*'([a-zA-Z]+(?:\.[a-zA-Z_]+)+)'/g)].map((m) => m[1]!);
}

function has(dict: Record<string, unknown>, key: string): boolean {
  let cur: unknown = dict;
  for (const part of key.split('.')) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else if (
      cur &&
      typeof cur === 'object' &&
      `${part}_other` in (cur as Record<string, unknown>)
    ) {
      cur = (cur as Record<string, unknown>)[`${part}_other`];
    } else {
      return false;
    }
  }
  return typeof cur === 'string';
}

const keys = [
  ...new Set(
    ORDNER.flatMap((dir) =>
      readdirSync(join(SRC, dir))
        .filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'))
        .flatMap((f) => keysIn(join(SRC, dir, f)))
    )
  ),
].sort();

describe('Übersetzungen des Arbeitsplatzes „Datenbank"', () => {
  it('findet überhaupt Schlüssel (sonst prüfte der Wächter nichts)', () => {
    expect(keys.length).toBeGreaterThan(50);
  });

  for (const lang of ['de', 'en'] as const) {
    it(`alle Schlüssel stehen in ${lang}.json`, () => {
      const dict = JSON.parse(readFileSync(join(SRC, 'locales', `${lang}.json`), 'utf8')) as Record<
        string,
        unknown
      >;
      expect(keys.filter((k) => !has(dict, k))).toEqual([]);
    });
  }
});
