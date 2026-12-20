// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AKZENT_ROLLEN,
  AKZENT_STELLEN,
  akzentKlasse,
  akzentStelle,
} from '../features/elements/akzent.js';

/**
 * ADR 0543 — borders, rings, outlines, checkmarks and graphics in the accent color read `--accent-linie` (3:1
 * computed), not the raw accent. The only exception is the generation-1 column in `akzent.ts`: it keeps
 * the existing data literally.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function quellen(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : quellen(pfad);
    return /\.tsx?$/.test(name) ? [pfad] : [];
  });
}

const ROHE_LINIE =
  /(?:^|[\s'"`:])(?:border|ring|outline|accent|divide|inset-ring)(?:-[a-z]+)?-\[(?:color:)?var\(--app-accent/;

describe('Akzent als Linie nur über --accent-linie', () => {
  it('keine Datei außer akzent.ts setzt den rohen Akzent als Rand, Ring, Umriss oder Häkchen', () => {
    const funde = quellen(SRC)
      .filter((p) => !p.endsWith('features/elements/akzent.ts'))
      .filter((p) =>
        readFileSync(p, 'utf8')
          .split('\n')
          .some((z) => ROHE_LINIE.test(z))
      );
    expect(funde.map((p) => p.slice(SRC.length + 1))).toEqual([]);
  });

  it('in akzent.ts trägt nur Generation 1 den rohen Akzent als Linie — Rollen und Stellen', () => {
    const zweite = [
      ...AKZENT_ROLLEN.map((r) => [r, akzentKlasse(r, 2)] as const),
      ...AKZENT_STELLEN.map((r) => [r, akzentStelle(r, 2)] as const),
    ];
    for (const [rolle, klasse] of zweite) {
      const g2 = klasse.split(' ');
      expect(
        g2.filter((k) => ROHE_LINIE.test(` ${k}`)),
        rolle
      ).toEqual([]);
    }
  });

  it('Generation 1 bleibt wörtlich: Fokusring des Knopfs und Kante wie vorher', () => {
    expect(akzentStelle('knopfFokus', 1)).toBe('focus:ring-[var(--app-accent,#2563eb)]');
    expect(akzentStelle('kante', 1)).toBe('');
    expect(akzentStelle('kante', 2)).toContain('inset-ring-[var(--accent-kante,transparent)]');
  });

  it('die Instanz-Ebene setzt die Linie auf ihr Blau', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    const block = css.slice(css.indexOf("[data-verwaltung-ebene='instanz'] {"));
    expect(block.slice(0, block.indexOf('}'))).toContain('--accent-linie: var(--instance-accent);');
  });
});

describe('Verweise ohne Akzent der App (ADR 0544, WCAG 1.4.1)', () => {
  it('index.css: hell ohne Strich (blau-600 hält 3:1), dunkel mit (blau-400 nicht)', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    const hell = css.slice(css.indexOf('--accent-text: var(--color-blue-600);'));
    expect(hell.slice(0, hell.indexOf('}'))).toContain('--verweis-unterstrich: none;');
    const dunkel = css.slice(css.indexOf('--accent-text: var(--color-blue-400);'));
    expect(dunkel.slice(0, dunkel.indexOf('}'))).toContain('--verweis-unterstrich: underline;');
  });
});
