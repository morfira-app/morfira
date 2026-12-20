import { describe, it, expect } from 'vitest';
import {
  APPEARANCE_PRESETS,
  appearanceToCssVars,
  akzentAlsLinie,
  bestContrastOn,
  checkAppearanceContrast,
  contrastRatio,
  hexToOklch,
  oklchToHex,
  schriftAufAkzent,
  stilFlaechen,
  type Appearance,
} from '../appearance.js';

/** ADR 0543 — accent as a line, edge on accent surfaces, text on the accent. */

const BERNSTEIN = '#e8a33d';
const TINTE = '#1c2541';

// Spike V7: the six presets do not change — in no scheme, no style, no generation.
describe('V7: die kuratierten Presets bleiben bildgleich', () => {
  for (const p of APPEARANCE_PRESETS) {
    for (const scheme of ['light', 'dark'] as const) {
      for (const bild of [
        { preset: p.key, generation: 1 },
        { preset: p.key, generation: 2, stil: 'sachlich' as const },
        { preset: p.key, generation: 2, stil: 'weich' as const },
      ] as Appearance[]) {
        it(`${p.key} · ${scheme} · ${bild.stil ?? 'gen1'}`, () => {
          const app: Appearance = {
            ...bild,
            accent: p.accent,
            accentDark: p.accentDark,
            neutral: p.neutral,
          };
          const v = appearanceToCssVars(app, scheme);
          expect(v['--accent-linie']).toBe(v['--app-accent']);
          expect(v['--chart-1']).toBe(v['--app-accent']);
          expect(v['--accent-kante']).toBe('transparent');
          expect(v['--accent-contrast']).toBe(bestContrastOn(v['--app-accent']!));
        });
      }
    }
  }
});

describe('akzentAlsLinie', () => {
  it('Bernstein hell: dunkler, gleicher Farbton, 3:1 auf Karte und Seitengrund', () => {
    const app: Appearance = { accent: BERNSTEIN, neutral: 'slate' };
    const flaechen = stilFlaechen(app, 'light');
    const linie = akzentAlsLinie(BERNSTEIN, flaechen, 'light');
    expect(linie).not.toBe(BERNSTEIN);
    for (const f of flaechen) expect(contrastRatio(linie, f)!).toBeGreaterThanOrEqual(3);
    expect(Math.abs(hexToOklch(linie)!.h - hexToOklch(BERNSTEIN)!.h)).toBeLessThan(5);
  });
  it('Bernstein dunkel trägt ohne Anpassung', () => {
    const v = appearanceToCssVars(
      { accent: BERNSTEIN, accentDark: BERNSTEIN, neutral: 'slate' },
      'dark'
    );
    expect(v['--accent-linie']).toBe(BERNSTEIN);
  });
  it('jeder helle Akzent erreicht 3:1 — alle Farbtöne in 5°-Schritten, hell und dunkel', () => {
    for (let h = 0; h < 360; h += 5) {
      for (const [l, scheme] of [
        [0.86, 'light'],
        [0.35, 'dark'],
      ] as const) {
        const akzent = oklchToHex(`oklch(${l} 0.12 ${h})`)!;
        for (const stil of ['sachlich', 'weich'] as const) {
          const app: Appearance = {
            accent: akzent,
            accentDark: akzent,
            neutral: 'stone',
            generation: 2,
            stil,
          };
          const flaechen = stilFlaechen(app, scheme);
          const linie = appearanceToCssVars(app, scheme)['--accent-linie']!;
          for (const f of flaechen) {
            expect(contrastRatio(linie, f)!, `${h}°/${scheme}/${stil}`).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });
  it('Bernstein hell bekommt eine Kante in der Farbe der Linie, dunkel keine', () => {
    const hell = appearanceToCssVars({ accent: BERNSTEIN, neutral: 'slate' }, 'light');
    expect(hell['--accent-kante']).toBe(hell['--accent-linie']);
    const dunkel = appearanceToCssVars(
      { accent: BERNSTEIN, accentDark: BERNSTEIN, neutral: 'slate' },
      'dark'
    );
    expect(dunkel['--accent-kante']).toBe('transparent');
  });
  it('die erste Diagrammfarbe ist die Linie', () => {
    const v = appearanceToCssVars({ accent: BERNSTEIN, neutral: 'slate' }, 'light');
    expect(v['--chart-1']).toBe(v['--accent-linie']);
  });
});

describe('schriftAufAkzent', () => {
  it('die Wunschfarbe eines Presets gilt, wenn sie 4,5:1 hält (Tinte auf Bernstein 7,0:1)', () => {
    expect(schriftAufAkzent(BERNSTEIN, TINTE)).toBe(TINTE);
  });
  it('sonst die lesbarere von Weiß und #111827 — Tinte auf Blau trüge nicht', () => {
    expect(schriftAufAkzent('#2563eb', TINTE)).toBe('#ffffff');
    expect(schriftAufAkzent(BERNSTEIN, 'kein-hex')).toBe('#111827');
    expect(schriftAufAkzent(BERNSTEIN)).toBe('#111827');
  });
});

describe('Wächter: geprüft wird, was die App zeichnet', () => {
  const befund = (generation: number) =>
    checkAppearanceContrast({ accent: BERNSTEIN, neutral: 'slate', generation }).find(
      (b) => b.key === 'accentOnSurface' && b.scheme === 'light'
    )!;
  it('Generation 2: Ränder und Ringe tragen die Linie — kein Befund', () => {
    expect(befund(2).ok).toBe(true);
    expect(befund(2).ratio).toBeGreaterThanOrEqual(3);
  });
  it('Generation 1: der Fokusring trägt den rohen Akzent — der Befund bleibt', () => {
    expect(befund(1).ok).toBe(false);
    expect(befund(1).ratio).toBeLessThan(2.5);
  });
});
