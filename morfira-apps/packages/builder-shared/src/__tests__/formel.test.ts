import { describe, expect, it } from 'vitest';
import {
  FORMEL_ALIASE,
  FormelSyntaxFehler,
  evaluateFormula,
  listFormulaFunctions,
  parseFormula,
  rechneFormel,
  type CellResult,
  type FormulaValue,
} from '../formel.js';

/** Calculates in the context `werte` and returns the value; a syntax error throws. */
function w(src: string, werte: Record<string, FormulaValue> = {}): CellResult {
  const r = rechneFormel(src, werte);
  if (!r.ok) throw new Error(`Syntaxfehler: ${r.meldung} @${r.stelle}`);
  return r.wert;
}

/** Calculates in the context `zellen` against a sheet of values (without formula cells). */
function z(src: string, blatt: CellResult[][] = []): CellResult {
  return evaluateFormula(parseFormula(src, 'zellen'), {
    kontext: 'zellen',
    getCell: (r, c) => blatt[r]?.[c] ?? null,
  });
}

describe('Formelsprache, Kontext werte (ADR 0310)', () => {
  it('rechnet mit Referenznamen als Variablen', () => {
    expect(w('preis * menge', { preis: 10, menge: 5 })).toBe(50);
    expect(w('(2 + 3) * 4')).toBe(20);
    expect(w('2 ^ 3 ^ 2')).toBe(512);
  });

  it('nimmt ein führendes = wie in Excel', () => {
    expect(w('=netto * 1,19', { netto: 100 })).toBeCloseTo(119);
  });

  it('kennt deutsche und englische Funktionsnamen (E1)', () => {
    expect(w('WENN(x > 0; "ja"; "nein")', { x: 1 })).toBe('ja');
    expect(w('IF(x > 0; "ja"; "nein")', { x: 0 })).toBe('nein');
    expect(w('RUNDEN(3,14159; 2)')).toBe(3.14);
    expect(w('SUMME(1; 2; 3)')).toBe(6);
    expect(w('wenn(wahr; 1; 2)')).toBe(1);
    expect(listFormulaFunctions()).toEqual(expect.arrayContaining(['AND', 'OR', 'NOT', 'ISBLANK']));
    for (const ziel of Object.values(FORMEL_ALIASE)) {
      expect(['IF', ...listFormulaFunctions()], `Alias auf ${ziel}`).toContain(ziel);
    }
  });

  it('trennt Argumente nur mit ; und liest das Komma als Dezimalzeichen (E2)', () => {
    expect(w('MAX(1,5; 2)')).toBe(2);
    expect(w('MAX(2,5; 2)')).toBe(2.5);
    expect(w('0,5 + .5')).toBe(1);
    expect(rechneFormel('MAX(1, 2)', {}).ok, 'ein Komma vor einem Leerzeichen trennt nicht').toBe(
      false
    );
    expect(
      rechneFormel('MAX(a, b)', { a: 1, b: 2 }).ok,
      'ein Komma zwischen Namen trennt nicht'
    ).toBe(false);
  });

  it('lässt leer leer bleiben (E3)', () => {
    expect(w('netto * 1,19', { netto: null })).toBeNull();
    expect(w('-x', { x: null })).toBeNull();
    expect(w('x > 3', { x: '' })).toBeNull();
    expect(w('a / b', { a: 1, b: 0 }), 'Teilen durch 0 ergibt leer').toBeNull();
    expect(w('"Nr. " & x', { x: null }), 'Verkettung behandelt leer als leeren Text').toBe('Nr. ');
    expect(w('ISTLEER(x)', { x: null })).toBe(true);
    expect(w('ISTLEER(x)', { x: 0 })).toBe(false);
    expect(
      w('WENN(x > 3; "groß"; "klein")', { x: null }),
      'leere Bedingung wählt den Sonst-Zweig'
    ).toBe('klein');
    expect(w('RUNDEN(x; 2)', { x: null })).toBeNull();
    expect(w('SUMME(a; b)', { a: 2, b: null }), 'Summen übergehen Leeres').toBe(2);
  });

  it('rechnet Logik in drei Werten wie SQL', () => {
    expect(w('UND(a > 1; b > 1)', { a: 2, b: 0 })).toBe(false);
    expect(w('UND(a > 1; b > 1)', { a: 2, b: null })).toBeNull();
    expect(w('UND(a > 1; b > 1)', { a: 0, b: null }), 'falsch schlägt unbekannt').toBe(false);
    expect(w('ODER(a > 1; b > 1)', { a: 2, b: null }), 'wahr schlägt unbekannt').toBe(true);
    expect(w('ODER(a > 1; b > 1)', { a: 0, b: null })).toBeNull();
    expect(w('NICHT(a > 1)', { a: 0 })).toBe(true);
    expect(w('NICHT(a)', { a: null })).toBeNull();
  });

  it('vergleicht Text ohne Groß/klein (E4)', () => {
    expect(w('status = "Erledigt"', { status: 'erledigt' })).toBe(true);
    expect(w('status <> "ERLEDIGT"', { status: 'erledigt' })).toBe(false);
    expect(w('name < "b"', { name: 'Anna' })).toBe(true);
  });

  it('meldet unbekannte Namen als #NAME?, nicht als Syntaxfehler', () => {
    expect(w('unbekannt * 2')).toEqual({ error: '#NAME?' });
    expect(w('GIBTSNICHT(1)')).toEqual({ error: '#NAME?' });
    expect(w('toString', {}), 'geerbte Eigenschaften sind keine Werte').toEqual({
      error: '#NAME?',
    });
  });

  it('meldet Text in einer Rechnung als #VALUE!', () => {
    expect(w('x * 2', { x: 'abc' })).toEqual({ error: '#VALUE!' });
    expect(w('10 ^ 400'), 'unendlich ist kein Ergebnis').toEqual({ error: '#VALUE!' });
  });

  it('kennt keine Zellbezüge und keine Bereiche', () => {
    expect(w('A1 + 1', { A1: 4 }), 'A1 ist hier ein Name').toBe(5);
    expect(rechneFormel('A1:B2', {}).ok).toBe(false);
  });

  it('lehnt die Schreibweisen von expr-eval ab, statt sie umzudeuten', () => {
    for (const alt of ['a == b', 'a ? 1 : 2', 'a and b', 'a || b', 'a % 2', 'obj.constructor']) {
      expect(rechneFormel(alt, { a: 1, b: 1, obj: 1 }).ok, alt).toBe(false);
    }
  });

  it('nennt die Stelle eines Syntaxfehlers', () => {
    const r = rechneFormel('preis * (menge + 1', { preis: 1, menge: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.stelle).toBe(18);
    expect(() => parseFormula('"offen', 'werte')).toThrow(FormelSyntaxFehler);
  });

  it('liest "" in Text als Anführungszeichen', () => {
    expect(w('"Er sagte ""ja"""')).toBe('Er sagte "ja"');
  });
});

describe('Datumsrechnung in werte (ADR 0411)', () => {
  const r = (f: string, w: Record<string, string | number | null>) => {
    const e = rechneFormel(f, w);
    return e.ok ? e.wert : e.meldung;
  };
  it('Datum ± Tage ist ein Datum — über Monats-, Jahres- und Schaltjahresgrenzen', () => {
    expect(r('d + 28', { d: '2026-11-06' })).toBe('2026-12-04');
    expect(r('d + 1', { d: '2024-02-28' })).toBe('2024-02-29');
    expect(r('d - 1', { d: '2026-01-01' })).toBe('2025-12-31');
    expect(r('28 + d', { d: '2026-11-06' })).toBe('2026-12-04');
    // Whole days: the fraction is dropped, like `trunc` in the database.
    expect(r('d + 1,9', { d: '2026-11-06' })).toBe('2026-11-07');
    expect(r('d + n', { d: '2026-03-28', n: 2 })).toBe('2026-03-30');
  });

  it('Datum − Datum sind die Tage dazwischen, auch über die Zeitumstellung', () => {
    expect(r('e - b', { e: '2026-11-06', b: '2026-10-09' })).toBe(28);
    expect(r('e - b', { e: '2026-03-30', b: '2026-03-28' })).toBe(2);
  });

  it('die Frist der Physio-Praxis: erste Behandlung binnen 28 Tagen', () => {
    const f = 'ODER(ISTLEER(erste); erste <= ausgestellt + 28)';
    expect(r(f, { erste: '2026-12-04', ausgestellt: '2026-11-06' })).toBe(true);
    expect(r(f, { erste: '2026-12-05', ausgestellt: '2026-11-06' })).toBe(false);
    expect(r(f, { erste: null, ausgestellt: '2026-11-06' })).toBe(true);
  });

  it('leer bleibt leer; Datum + Datum ist kein Wert', () => {
    expect(r('d + 28', { d: null })).toBeNull();
    expect(r('d + e', { d: '2026-11-06', e: '2026-11-07' })).toEqual({ error: '#VALUE!' });
  });
});

describe('Formelsprache, Kontext zellen (ADR 0049 unverändert)', () => {
  it('zählt leere Zellen als 0 und teilt nicht durch 0', () => {
    expect(z('A1 + 1')).toBe(1);
    expect(z('1 / A1')).toEqual({ error: '#DIV/0!' });
  });

  it('trennt mit , und ; und rechnet Bereiche', () => {
    const blatt = [[1], [2], [3]];
    expect(z('SUM(A1:A3)', blatt)).toBe(6);
    expect(z('MAX(A1,A3)', blatt)).toBe(3);
    expect(z('SUMME(A1;A2)', blatt), 'deutsche Namen auch hier').toBe(3);
  });

  it('lässt IF ohne Sonst-Zweig leer, wie bisher', () => {
    expect(z('IF(1=2, 5)')).toBeNull();
  });
});
