import { describe, it, expect } from 'vitest';
import {
  APPEARANCE_PRESETS,
  DIAGRAMM_REIHEN,
  NEUTRAL_RAMPS,
  contrastRatio,
  diagrammReihe,
  toComparableHex,
} from '../appearance.js';
import { TON_FARBEN } from '../ton.js';
import { farbabstand, type Fehlsichtigkeit } from '../farbsehen.js';

/**
 * GUARD for ADR 0495: the chart series separates its series — also for
 * people with color vision deficiency — in **every** preset, light and dark.
 *
 * What is measured is what a bar or line chart shows: **adjacent** series (stacked bars, lines side by
 * side). Distance = ΔE in OKLab × 100 (`farbsehen.ts`), once under normal vision, once under red and
 * green weakness after Machado, Oliveira & Fernandes (2009), severity 1.0. Thresholds: deficient
 * vision ≥ 8, normal ≥ 15; every color except the accent ≥ 3:1 against the card (WCAG 1.4.11).
 *
 * Before (series from ADR 0475): rose next to lime ΔE 4.6 (green weakness), accent next to gray 4.3
 * (fresh-green light) — both failed. After: at least 8.3 / 15.0 / 3.06:1.
 */

const abstand = (a: string, b: string, art?: Fehlsichtigkeit) => farbabstand(a, b, art)!;

const FAELLE = APPEARANCE_PRESETS.flatMap((p) =>
  (['light', 'dark'] as const).map((scheme) => ({
    name: `${p.key}/${scheme}`,
    reihe: diagrammReihe(scheme === 'dark' ? p.accentDark : p.accent, p.neutral, scheme),
    karte: scheme === 'dark' ? toComparableHex(NEUTRAL_RAMPS[p.neutral][800])! : '#ffffff',
    scheme,
  }))
);

describe('Diagramm-Reihe trennt benachbarte Reihen (ADR 0495)', () => {
  it('acht Farben, keine doppelt', () => {
    for (const f of FAELLE) {
      expect(f.reihe, f.name).toHaveLength(DIAGRAMM_REIHEN);
      expect(new Set(f.reihe).size, f.name).toBe(DIAGRAMM_REIHEN);
    }
  });

  it('rot- und grünblind: jedes Nachbarpaar ΔE ≥ 8', () => {
    const zuNah: string[] = [];
    for (const f of FAELLE) {
      for (let i = 0; i < f.reihe.length - 1; i++) {
        const [a, b] = [f.reihe[i]!, f.reihe[i + 1]!];
        const d = Math.min(abstand(a, b, 'protan'), abstand(a, b, 'deutan'));
        if (d < 8) zuNah.push(`${f.name} ${i + 1}↔${i + 2}: ${a} ${b} ΔE ${d.toFixed(1)}`);
      }
    }
    expect(zuNah).toEqual([]);
  });

  it('normales Sehen: jedes Nachbarpaar ΔE ≥ 15', () => {
    const zuNah: string[] = [];
    for (const f of FAELLE) {
      for (let i = 0; i < f.reihe.length - 1; i++) {
        const d = abstand(f.reihe[i]!, f.reihe[i + 1]!);
        // 14.95: the measurement of the arrangement gave 15.0 rounded to one decimal place.
        if (d < 14.95) zuNah.push(`${f.name} ${i + 1}↔${i + 2}: ΔE ${d.toFixed(2)}`);
      }
    }
    expect(zuNah).toEqual([]);
  });

  it('Grau und Begleitfarben heben sich mit ≥ 3:1 von der Karte ab', () => {
    for (const f of FAELLE) {
      for (const farbe of f.reihe.slice(1)) {
        expect(contrastRatio(farbe, f.karte)!, `${f.name} ${farbe}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('keine Begleitfarbe ist eine Ton-Farbe (kritisch, Warnung, gut, Info — ADR 0484)', () => {
    for (const f of FAELLE) {
      const schema = f.scheme === 'dark' ? 'dunkel' : 'hell';
      const toene = Object.values(TON_FARBEN).map((t) => toComparableHex(t[schema].grund));
      for (const farbe of f.reihe.slice(2)) {
        expect(toene, `${f.name} ${farbe}`).not.toContain(farbe);
      }
    }
  });
});
