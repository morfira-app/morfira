import { describe, it, expect } from 'vitest';
import {
  APPEARANCE_PRESETS,
  BUNTE_TOENE,
  NEUTRAL_RAMPS,
  TON_FARBEN,
  TON_STIL,
  contrastRatio,
  hexToOklch,
  TON_AKZENT_MIN_FARBTON,
  TON_AKZENT_MIN_HELLIGKEIT,
  geltenderTon,
  istTon,
  mischeOklab,
  tonAusSchwellen,
  tonKontrast,
  tonVomAkzentGetrennt,
  toComparableHex,
  zaehlerTon,
} from '../index.js';

/**
 * GUARD for ADR 0484 — the tones.
 *
 * 1. **Contrast:** the text of every tone reaches 4.5:1 on every tinted surface it sits on — for all
 *    six presets (their neutral series determines the card surface), light and dark, in both styles
 *    (tint of the tile, icon square, badge/counter, row format).
 * 2. **Warning ≠ accent:** the base color “warning” is separated from the accent in all six presets,
 *    light and dark (hue ≥ 25° or lightness ≥ 0.15 in OKLCH) — in the mockup it sat on amber with
 *    `warm-amber`.
 * 3. The rules: tone from thresholds, precedence, zero at the counter.
 */

/** The card surface of a neutral series — white in light mode, step 800 in dark mode (`rampVars`). */
function karte(neutral: keyof typeof NEUTRAL_RAMPS, schema: 'hell' | 'dunkel'): string {
  return schema === 'hell' ? '#ffffff' : toComparableHex(NEUTRAL_RAMPS[neutral][800])!;
}

/** The proportions in which a tone is mixed into the surface (frontend `ton.ts`). */
const ANTEILE = [
  ...new Set([
    TON_STIL.sachlich.toenung,
    TON_STIL.weich.toenung,
    TON_STIL.sachlich.zeichen,
    TON_STIL.weich.zeichen,
    TON_STIL.sachlich.plakette,
    8, // Zeilenformat
  ]),
];

describe('Ton-Kontrast: Schrift auf getönter Fläche ≥ 4,5:1', () => {
  const reihen = new Set(APPEARANCE_PRESETS.map((p) => p.neutral));
  // Without an appearance the series `gray` from index.css applies.
  reihen.add('gray');
  for (const neutral of reihen) {
    for (const schema of ['hell', 'dunkel'] as const) {
      for (const ton of BUNTE_TOENE) {
        it(`${ton} · ${neutral} · ${schema}`, () => {
          for (const anteil of ANTEILE) {
            const k = tonKontrast(ton, schema, karte(neutral, schema), anteil);
            expect(k, `${ton} ${anteil} %`).not.toBeNull();
            expect(k!, `${ton} auf ${anteil} % Tönung`).toBeGreaterThanOrEqual(4.5);
          }
        });
      }
      it(`Beschriftung und Zahl auf der getönten Kachel · ${neutral} · ${schema}`, () => {
        const r = NEUTRAL_RAMPS[neutral];
        const gedaempft = toComparableHex(schema === 'hell' ? r[600] : r[300])!;
        const zahl = toComparableHex(schema === 'hell' ? r[900] : r[100])!;
        for (const ton of BUNTE_TOENE) {
          const flaeche = mischeOklab(
            TON_FARBEN[ton][schema].grund,
            karte(neutral, schema),
            TON_STIL.weich.zeichen
          )!;
          expect(contrastRatio(gedaempft, flaeche)!).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(zahl, flaeche)!).toBeGreaterThanOrEqual(4.5);
        }
      });
      it(`neutral: Schrift auf --surface-muted · ${neutral} · ${schema}`, () => {
        const r = NEUTRAL_RAMPS[neutral];
        const schrift = toComparableHex(schema === 'hell' ? r[600] : r[300])!;
        const flaeche = toComparableHex(schema === 'hell' ? r[100] : r[700])!;
        expect(contrastRatio(schrift, flaeche)!).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it('Gegenprobe: eine zu helle Schrift fiele durch', () => {
    // Amber 500 as text on white with 7 % yellow — the mockup did not carry it that way, but that would be the bug.
    const flaeche = mischeOklab(TON_FARBEN.warnung.hell.grund, '#ffffff', 7)!;
    expect(contrastRatio(toComparableHex('oklch(76.9% 0.188 70.08)')!, flaeche)!).toBeLessThan(4.5);
  });
});

describe('Warnung ist vom Akzent unterscheidbar', () => {
  for (const p of APPEARANCE_PRESETS) {
    for (const schema of ['hell', 'dunkel'] as const) {
      it(`${p.key} · ${schema}`, () => {
        const akzent = schema === 'hell' ? p.accent : p.accentDark;
        const r = tonVomAkzentGetrennt('warnung', schema, akzent)!;
        expect(r.getrennt, JSON.stringify(r)).toBe(true);
      });
    }
  }

  it('Gegenprobe: der Bernstein des Mockups (amber-600) läge auf dem Akzent warm-amber', () => {
    // The same calculation as `tonVomAkzentGetrennt`, with the mockup's warning color instead of the chosen one.
    const akzent = hexToOklch('#b45309')!;
    const mockup = hexToOklch(toComparableHex('oklch(66.6% 0.179 58.318)')!)!;
    const farbton = Math.abs(akzent.h - mockup.h);
    const helligkeit = Math.abs(akzent.l - mockup.l);
    expect(farbton < TON_AKZENT_MIN_FARBTON && helligkeit < TON_AKZENT_MIN_HELLIGKEIT).toBe(true);
  });
});

describe('Ton-Regeln', () => {
  it('istTon kennt genau die fünf Töne', () => {
    expect(['neutral', 'info', 'gut', 'warnung', 'kritisch'].every(istTon)).toBe(true);
    expect(istTon('red')).toBe(false);
    expect(istTon(undefined)).toBe(false);
  });

  it('Ton aus Schwellen: höchste erreichte Schwelle mit tone, color-Schwellen zählen nicht', () => {
    const s = [
      { value: 0, tone: 'gut' },
      { value: 1, tone: 'kritisch' },
      { value: 5, color: '#f00' },
    ];
    expect(tonAusSchwellen(0, s)).toBe('gut');
    expect(tonAusSchwellen(3, s)).toBe('kritisch');
    expect(tonAusSchwellen(9, s)).toBe('kritisch');
    expect(tonAusSchwellen(-1, s)).toBeNull();
    expect(tonAusSchwellen(4, [{ value: 1, tone: 'rot' }])).toBeNull();
    expect(tonAusSchwellen(NaN, s)).toBeNull();
  });

  it('Schwellen gehen vor dem festen Ton, ein unbekannter fester Ton zählt nicht', () => {
    expect(geltenderTon(3, 'warnung', [{ value: 1, tone: 'kritisch' }])).toBe('kritisch');
    expect(geltenderTon(0, 'warnung', [{ value: 1, tone: 'kritisch' }])).toBe('warnung');
    expect(geltenderTon(0, 'grell', undefined)).toBeNull();
  });

  it('Zähler: Ton nur über 0, neutral ist kein Ton', () => {
    expect(zaehlerTon('8', 'kritisch')).toBe('kritisch');
    expect(zaehlerTon('0', 'kritisch')).toBeNull();
    expect(zaehlerTon('1.200+', 'warnung')).toBe('warnung');
    expect(zaehlerTon('3', 'neutral')).toBeNull();
    expect(zaehlerTon('3', 'lila')).toBeNull();
    expect(zaehlerTon('viele', 'info')).toBe('info');
  });

  it('mischeOklab rechnet wie color-mix: 0 % und 100 % sind die Endpunkte', () => {
    expect(mischeOklab('#ff0000', '#ffffff', 0)).toBe('#ffffff');
    expect(mischeOklab('#ff0000', '#ffffff', 100)).toBe('#ff0000');
  });
});
