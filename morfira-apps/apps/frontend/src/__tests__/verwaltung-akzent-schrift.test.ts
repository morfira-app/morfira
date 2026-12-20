// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APPEARANCE_PRESETS,
  NEUTRAL_RAMPS,
  appearanceToCssVars,
  contrastRatio,
  oklchToHex,
} from '@morfira/builder-shared';

/**
 * ADR 0542 — The administration sets the accent as text only via `--accent-text`. The raw accent
 * is chosen for surfaces and checked at 3:1; as text it appeared in
 * nine files without darkening (`clear-teal`/`fresh-green` 3.4–3.8:1, amber 2.2:1).
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function quellen(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : quellen(pfad);
    return /\.(tsx?|css)$/.test(name) ? [pfad] : [];
  });
}

describe('Akzent als Schrift nur über --accent-text', () => {
  it('keine Datei setzt den rohen Akzent als Textfarbe', () => {
    const funde = quellen(SRC).filter((p) =>
      /text-\[(?:color:)?var\(--app-accent/.test(readFileSync(p, 'utf8'))
    );
    expect(funde.map((p) => p.slice(SRC.length + 1))).toEqual([]);
  });

  it('die Instanz-Ebene setzt --accent-text auf ihre eigene Farbe', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    const block = css.slice(css.indexOf("[data-verwaltung-ebene='instanz'] {"));
    expect(block.slice(0, block.indexOf('}'))).toContain('--accent-text: var(--instance-accent);');
  });

  it('jedes Preset und Bernstein halten als Schrift 4,5:1 auf Karte und Seitengrund', () => {
    const faelle = [
      ...APPEARANCE_PRESETS.map((p) => ({ name: p.key, bild: p })),
      {
        name: 'bernstein',
        bild: { accent: '#e8a33d', accentDark: '#e8a33d', neutral: 'slate' as const },
      },
    ];
    for (const { name, bild } of faelle) {
      const n = NEUTRAL_RAMPS[bild.neutral];
      for (const scheme of ['light', 'dark'] as const) {
        const schrift = appearanceToCssVars(bild, scheme)['--accent-text']!;
        const flaechen =
          scheme === 'light'
            ? ['#ffffff', oklchToHex(n[50]!)!]
            : [oklchToHex(n[800]!)!, oklchToHex(n[900]!)!];
        for (const f of flaechen) {
          expect(contrastRatio(schrift, f)!, `${name}/${scheme}/${f}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
