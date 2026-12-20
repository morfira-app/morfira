import { describe, it, expect } from 'vitest';
import {
  ABSCHNITTSKARTE_TYPEN,
  abschnittBauform,
  abschnittskarteAktiv,
  containerHatFlaeche,
} from '../abschnittskarte.js';
import {
  APPEARANCE_PRESETS,
  appearanceToCssVars,
  contrastRatio,
  presetToAppearance,
  toComparableHex,
} from '../appearance.js';

/**
 * ADR 0479 — when an element carries the section card, and whether it stands out from the page
 * background. Every exclusion rule has a good case next to it, so the guard does not only test "never".
 */

const aktiv = (
  typ: string,
  config: Record<string, unknown> = {},
  generation = 2,
  innerhalbFlaeche = false
) => abschnittskarteAktiv({ typ, config, generation, innerhalbFlaeche });

describe('abschnittskarteAktiv', () => {
  it('gilt ab Generation 2 für jeden Typ der Liste — und nie in Generation 1', () => {
    for (const typ of Object.keys(ABSCHNITTSKARTE_TYPEN)) {
      expect(aktiv(typ), typ).toBe(true);
      expect(aktiv(typ, {}, 1), `${typ} in Generation 1`).toBe(false);
    }
  });

  it('gilt nicht für Typen außerhalb der Liste — Text, Knopf, Verweis, Container, Dialog', () => {
    for (const typ of [
      'text',
      'markdown',
      'button',
      'link',
      'container',
      'dialog',
      'form',
      'input',
    ]) {
      expect(aktiv(typ), typ).toBe(false);
    }
  });

  it('lässt sich je Element abwählen — nur ein ausdrückliches `false` wählt ab', () => {
    expect(aktiv('table', { sectionCard: false })).toBe(false);
    expect(aktiv('table', { sectionCard: true })).toBe(true);
    expect(aktiv('table', { sectionCard: 'nein' })).toBe(true);
  });

  it('keine Karte in der Karte: innerhalb einer Fläche nie', () => {
    expect(aktiv('kpi', {}, 2, true)).toBe(false);
    expect(aktiv('kpi', {}, 2, false)).toBe(true);
  });

  it('eine Tabelle als Karten-Liste trägt keine Karte — ihre Zeilen sind schon welche', () => {
    expect(aktiv('table', { options: { cards: true } })).toBe(false);
    expect(aktiv('table', { options: { cards: false, look: 'card' } })).toBe(true);
  });

  it('nennt die Bauform je Typ, für Unbekanntes nichts', () => {
    expect(abschnittBauform('table')).toBe('buendig');
    expect(abschnittBauform('chart')).toBe('innen');
    expect(abschnittBauform('kpi')).toBe('eigen');
    expect(abschnittBauform('metric-group')).toBe('kacheln');
    expect(abschnittBauform('text')).toBeNull();
    expect(abschnittBauform('toString')).toBeNull();
  });
});

describe('containerHatFlaeche', () => {
  it('nur mit Hintergrund oder Rahmen — ein schlichter Container ist durchsichtig', () => {
    expect(containerHatFlaeche({ layout: 'row', gap: 8 })).toBe(false);
    expect(containerHatFlaeche({ background: '#ffffff' })).toBe(true);
    expect(containerHatFlaeche({ border: '1px solid #ddd' })).toBe(true);
    expect(containerHatFlaeche({ border: 'none', background: '' })).toBe(false);
    expect(containerHatFlaeche(undefined)).toBe(false);
  });
});

/**
 * Does the card stand out from the page background? In the “sachlich” style the card is `--surface`,
 * the background `--surface-sunken`, the border `--edge`. In light mode card and background are almost
 * the same (1.04–1.05:1) — the border carries the edge; in dark mode the card is lighter than the
 * background. Not a WCAG measure (a card is not a control), but a lower bound: if a neutral series moves
 * border and background together, the card disappears — then this test should say so, not a screenshot.
 */
describe('die Karte hebt sich vom Seitengrund ab (sechs Presets, hell und dunkel)', () => {
  const faelle = [
    { name: 'ohne Erscheinungsbild', appearance: { neutral: 'gray' as const } },
    ...APPEARANCE_PRESETS.map((p) => ({ name: p.key, appearance: presetToAppearance(p.key) })),
  ];
  for (const { name, appearance } of faelle) {
    for (const scheme of ['light', 'dark'] as const) {
      it(`${name}, ${scheme}`, () => {
        const v = appearanceToCssVars(appearance, scheme) as Record<string, string>;
        const hex = (k: string) => toComparableHex(v[k]!)!;
        const karte = hex('--surface');
        const grund = hex('--surface-sunken');
        const rand = hex('--edge');
        expect(contrastRatio(rand, grund)!, 'Rahmen gegen Grund').toBeGreaterThanOrEqual(1.15);
        expect(contrastRatio(rand, karte)!, 'Rahmen gegen Karte').toBeGreaterThanOrEqual(1.2);
        if (scheme === 'dark') {
          expect(contrastRatio(karte, grund)!, 'Karte heller als Grund').toBeGreaterThanOrEqual(
            1.1
          );
        }
        // The card's title (`--content`) stays readable on both card and background.
        expect(contrastRatio(hex('--content'), karte)!).toBeGreaterThanOrEqual(7);
      });
    }
  }
});
