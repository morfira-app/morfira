import { describe, it, expect } from 'vitest';
import {
  OPTIK_GENERATIONEN,
  optikGenerationGruppen,
  OPTIK_GENERATION_AKTUELL,
  OPTIK_GENERATION_GRUND,
  appearanceToCssVars,
  optikGeneration,
  optikGenerationSichtbar,
  resolveAppearance,
} from '../appearance.js';

/**
 * GUARD for ADR 0474 — how the appearance generation is read.
 *
 * Every place that later depends on the generation reads it through `optikGeneration`. Without a
 * value (existing data, import without the field, broken value) it must yield 1 there — otherwise an
 * existing app would take the new path without anyone having chosen it (E2).
 */

describe('optikGeneration — ohne Angabe der alte Pfad', () => {
  it('fehlt das Theme oder das Feld, gilt 1', () => {
    expect(optikGeneration(undefined)).toBe(OPTIK_GENERATION_GRUND);
    expect(optikGeneration(null)).toBe(OPTIK_GENERATION_GRUND);
    expect(optikGeneration({})).toBe(OPTIK_GENERATION_GRUND);
    expect(OPTIK_GENERATION_GRUND).toBe(1);
  });

  it('ein Wert, der keine ganze Zahl ≥ 1 ist, gilt als fehlend', () => {
    for (const kaputt of ['2', 0, -1, 1.5, Number.NaN, null, true, { n: 2 }]) {
      expect(optikGeneration({ generation: kaputt }), String(kaputt)).toBe(OPTIK_GENERATION_GRUND);
    }
  });

  it('eine bekannte Generation gilt, wie sie ist', () => {
    for (const { nummer } of OPTIK_GENERATIONEN) {
      expect(optikGeneration({ generation: nummer })).toBe(nummer);
    }
  });

  it('eine neuere als die bekannte (Bündel einer neueren Fassung) wird auf die aktuelle begrenzt', () => {
    expect(optikGeneration({ generation: OPTIK_GENERATION_AKTUELL + 3 })).toBe(
      OPTIK_GENERATION_AKTUELL
    );
  });

  it('die Liste ist lückenlos ab 1 und endet bei der aktuellen', () => {
    expect(OPTIK_GENERATIONEN.map((g) => g.nummer)).toEqual(
      Array.from({ length: OPTIK_GENERATIONEN.length }, (_, i) => i + 1)
    );
    expect(OPTIK_GENERATION_AKTUELL).toBe(OPTIK_GENERATIONEN.at(-1)!.nummer);
  });

  it('jede sichtbare Änderung steht in genau einer Gruppe der Maske (ADR 0495)', () => {
    for (const { nummer, sichtbar } of OPTIK_GENERATIONEN) {
      const gruppen = optikGenerationGruppen(nummer);
      const verteilt = gruppen.flatMap((g) => g.schluessel);
      expect([...verteilt].sort(), `Generation ${nummer}`).toEqual([...sichtbar].sort());
      expect(new Set(verteilt).size).toBe(verteilt.length);
    }
  });

  it('die Maske bleibt knapp: höchstens sechs Gruppen je Generation', () => {
    for (const { nummer } of OPTIK_GENERATIONEN) {
      expect(optikGenerationGruppen(nummer).length).toBeLessThanOrEqual(6);
    }
  });
});

describe('resolveAppearance — die Generation kaskadiert nicht', () => {
  it('kommt allein von der App', () => {
    expect(resolveAppearance({ accent: '#2563eb' }, { generation: 2 }).generation).toBe(2);
  });

  it('eine Instanz-Angabe erreicht keine App (sonst stellte sie den ganzen Bestand um)', () => {
    const instanz = { generation: 2, accent: '#2563eb' };
    expect(resolveAppearance(instanz, {})).not.toHaveProperty('generation');
    expect(resolveAppearance(instanz, undefined)).not.toHaveProperty('generation');
    expect(optikGeneration(resolveAppearance(instanz, { neutral: 'stone' }))).toBe(1);
    // The app wins in both directions.
    expect(resolveAppearance(instanz, { generation: 1 }).generation).toBe(1);
  });
});

describe('Nullabweichung im Resolver', () => {
  it('Generation 1 erzeugt keine CSS-Variable; Generation 2 nur die Tabellen-Vorgaben der Reihe (ADR 0488)', () => {
    const basis = {
      accent: '#0d9488',
      neutral: 'stone' as const,
      table: { zebra: 'rows' as const },
    };
    for (const scheme of ['light', 'dark'] as const) {
      const ohne = appearanceToCssVars(basis, scheme);
      expect(appearanceToCssVars({ ...basis, generation: 1 }, scheme)).toEqual(ohne);
      // A style has no effect in generation 1 (E2).
      expect(appearanceToCssVars({ ...basis, generation: 1, stil: 'weich' }, scheme)).toEqual(ohne);
      // Generation 2 (“sachlich”) only sets line, hover and header of the table from the app's series —
      // everything else stays the same value for value.
      const zwei = appearanceToCssVars({ ...basis, generation: 2 }, scheme);
      const neu = Object.keys(zwei).filter((k) => zwei[k] !== ohne[k]);
      expect(neu.sort()).toEqual([
        '--table-col-shadow',
        '--table-header-bg',
        '--table-hover',
        '--table-row-line',
      ]);
      expect(appearanceToCssVars({ generation: 2 }, scheme)).toEqual(
        appearanceToCssVars({}, scheme)
      );
    }
  });

  it('eine unbekannte Generation bringt keine Änderungen mit', () => {
    expect(optikGenerationSichtbar(99)).toEqual([]);
    expect(optikGenerationSichtbar(OPTIK_GENERATION_GRUND)).toEqual([]);
  });
});
