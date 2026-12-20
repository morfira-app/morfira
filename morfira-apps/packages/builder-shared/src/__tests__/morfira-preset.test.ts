import { describe, it, expect } from 'vitest';
import {
  APPEARANCE_PRESETS,
  appearanceToCssVars,
  checkAppearanceContrast,
  contrastRatio,
  findAppearancePreset,
  resolveAppearance,
  toComparableHex,
  verweisUnterstrichen,
} from '../appearance.js';
import { TON_FARBEN, BUNTE_TOENE } from '../ton.js';
import { farbabstand, FEHLSICHTIG_MINDESTABSTAND, NORMAL_MINDESTABSTAND } from '../farbsehen.js';

/** ADR 0544 — the app preset “Morfira”. */

const MORFIRA = findAppearancePreset('morfira')!;
const SCHEMATA = [
  ['light', 'hell'],
  ['dark', 'dunkel'],
] as const;

describe('Preset Morfira', () => {
  it('Tinte hell, helle Tinte dunkel, Neutral-Reihe slate — kein Bernstein im Inhalt', () => {
    expect(MORFIRA).toMatchObject({ accent: '#1c2541', accentDark: '#99aad8', neutral: 'slate' });
    expect(APPEARANCE_PRESETS.map((p) => p.key)).toContain('morfira');
  });

  it('ohne Kontrast-Befund — in Generation 1 und 2, hell und dunkel', () => {
    for (const generation of [1, 2]) {
      const bild = resolveAppearance(undefined, { preset: 'morfira', generation });
      expect(checkAppearanceContrast(bild).filter((b) => !b.ok)).toEqual([]);
    }
  });

  it('Schrift auf der Fläche: Weiß auf Tinte, dunkel auf heller Tinte, je ≥ 4,5:1', () => {
    for (const [scheme] of SCHEMATA) {
      const v = appearanceToCssVars(resolveAppearance(undefined, { preset: 'morfira' }), scheme);
      expect(contrastRatio(v['--accent-contrast']!, v['--app-accent']!)!).toBeGreaterThanOrEqual(
        4.5
      );
    }
  });
});

// Spike V9 for variant E: the accent surface (and the line) differs from the full color of every
// tone — normal ΔE ≥ 15, with red/green weakness ≥ 8. Amber failed here (light ΔE 4.8 to the warning).
describe('V9: Morfira neben den Tönen', () => {
  for (const [scheme, schema] of SCHEMATA) {
    it(scheme, () => {
      const v = appearanceToCssVars(
        resolveAppearance(undefined, { preset: 'morfira', generation: 2 }),
        scheme
      );
      for (const farbe of [v['--app-accent']!, v['--accent-linie']!]) {
        for (const ton of BUNTE_TOENE) {
          const grund = toComparableHex(TON_FARBEN[ton][schema].grund)!;
          const wo = `${scheme}/${ton}/${farbe}`;
          expect(farbabstand(farbe, grund)!, wo).toBeGreaterThanOrEqual(NORMAL_MINDESTABSTAND);
          for (const art of ['protan', 'deutan'] as const) {
            expect(farbabstand(farbe, grund, art)!, `${wo}/${art}`).toBeGreaterThanOrEqual(
              FEHLSICHTIG_MINDESTABSTAND
            );
          }
        }
      }
    });
  }
});

describe('Verweise mit Strich, wenn ihre Farbe gegen den Fließtext unter 3:1 liegt (WCAG 1.4.1)', () => {
  it('Morfira: hell Tinte neben dem Fließtext (1,18:1), dunkel helle Tinte (2,1:1) — beide mit Strich', () => {
    const bild = resolveAppearance(undefined, { preset: 'morfira' });
    expect(appearanceToCssVars(bild, 'light')['--verweis-unterstrich']).toBe('underline');
    expect(appearanceToCssVars(bild, 'dark')['--verweis-unterstrich']).toBe('underline');
  });
  it('die sechs übrigen Presets: hell ohne Strich (3,0–3,7:1), dunkel mit (1,6–2,6:1)', () => {
    for (const p of APPEARANCE_PRESETS.filter((x) => x.key !== 'morfira')) {
      const bild = resolveAppearance(undefined, { preset: p.key });
      expect(appearanceToCssVars(bild, 'light')['--verweis-unterstrich'], p.key).toBe('none');
      expect(appearanceToCssVars(bild, 'dark')['--verweis-unterstrich'], p.key).toBe('underline');
    }
  });
  it('die Regel ist der Kontrast zur Stufe 900 bzw. 100 der Reihe', () => {
    expect(verweisUnterstrichen('#1c2541', 'slate', 'light')).toBe(true);
    expect(verweisUnterstrichen('#2563eb', 'slate', 'light')).toBe(false);
    expect(verweisUnterstrichen('#51a2ff', 'slate', 'dark')).toBe(true);
    expect(verweisUnterstrichen('#1d4ed8', 'slate', 'dark')).toBe(false);
  });
});
