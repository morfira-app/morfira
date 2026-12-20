import { describe, it, expect } from 'vitest';
import { neutralizeCsvFormula } from '../csv-formel-schutz.js';

/** ADR 0173 — a CSV cell is read, not executed; a number stays a number. */
describe('CSV-Zellen mit Formel-Anfang werden neutralisiert', () => {
  it('setzt ein Hochkomma vor jeden gefährlichen Anfang', () => {
    expect(neutralizeCsvFormula('=HYPERLINK("https://example.test";"Klick")')).toBe(
      `'=HYPERLINK("https://example.test";"Klick")`
    );
    expect(neutralizeCsvFormula('+SUMME(A1:A2)')).toBe(`'+SUMME(A1:A2)`);
    expect(neutralizeCsvFormula('-1+2')).toBe(`'-1+2`);
    expect(neutralizeCsvFormula('@SUM(1)')).toBe(`'@SUM(1)`);
    expect(neutralizeCsvFormula('\t=1')).toBe(`'\t=1`);
    expect(neutralizeCsvFormula('\r=1')).toBe(`'\r=1`);
  });

  it('lässt Zahlen, auch mit Vorzeichen und formatiert, unverändert', () => {
    for (const zahl of [
      '-5',
      '+3',
      '-2,5',
      '-1.234,56',
      '-1.234,56 €',
      '-12 %',
      '-1e5',
      '+49 30 1234',
    ]) {
      expect(neutralizeCsvFormula(zahl)).toBe(zahl);
    }
  });

  it('lässt gewöhnlichen Text unverändert', () => {
    expect(neutralizeCsvFormula('Rechnung 12')).toBe('Rechnung 12');
    expect(neutralizeCsvFormula('a=b')).toBe('a=b');
    expect(neutralizeCsvFormula('')).toBe('');
  });
});
