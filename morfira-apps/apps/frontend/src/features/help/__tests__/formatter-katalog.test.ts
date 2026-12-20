// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Every formatter of the table is in the catalog of the table help (demo finding A3, U22).
 *
 * The help showed only `money`. A build assistant therefore never found `number` and `percent`,
 * built hours and percentages with the money formatting ("6,50 €", "100,0 €") and then formatted
 * the numbers as text in SQL — three runs, about 8 €. If a formatter is added, it must show up
 * here, otherwise only whoever reads the source knows it.
 */
const FORMATTERS = resolve(process.cwd(), 'src', 'features', 'elements', 'table', 'formatters.tsx');
const SPEC = resolve(process.cwd(), '..', '..', 'db', 'help-content', 'elements.ts');
const DOC = resolve(process.cwd(), '..', '..', 'docs', 'help', 'element', 'table.md');

function formatterArten(): string[] {
  const src = readFileSync(FORMATTERS, 'utf8');
  const start = src.indexOf('switch (formatter.type)');
  expect(start).toBeGreaterThan(-1);
  const rumpf = src.slice(start);
  return [...rumpf.matchAll(/case '([a-zA-Z]+)':/g)].map((m) => m[1]!);
}

describe('Formatter-Katalog der Tabellen-Hilfe', () => {
  const arten = formatterArten();

  it('findet die Formatter überhaupt (sonst prüfte der Wächter nichts)', () => {
    expect(arten).toEqual(expect.arrayContaining(['money', 'number', 'percent', 'datetime']));
  });

  it.each([
    ['Quelle (db/help-content/elements.ts)', SPEC],
    ['erzeugte Hilfe (docs/help/element/table.md)', DOC],
  ])('nennt jeden Formatter in der %s', (_name, datei) => {
    const text = readFileSync(datei, 'utf8');
    const fehlend = arten.filter((a) => !text.includes(`| \`${a}\` |`));
    expect(fehlend).toEqual([]);
  });
});
