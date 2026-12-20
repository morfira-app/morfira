// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  parseCellRef,
  cellRefName,
  isFormula,
  computeSheet,
  formatResult,
  listFormulaFunctions,
  isFormulaError,
} from '../formula.js';

/** Build a small sheet and read a target cell, calculated. */
function calc(cells: string[][], ref: string): string {
  const { display } = computeSheet(cells);
  const pos = parseCellRef(ref)!;
  return display[pos.row]![pos.col]!;
}

describe('parseCellRef / cellRefName', () => {
  it('round-trips single and multi letter columns', () => {
    expect(parseCellRef('A1')).toEqual({ row: 0, col: 0 });
    expect(parseCellRef('B7')).toEqual({ row: 6, col: 1 });
    expect(parseCellRef('AA10')).toEqual({ row: 9, col: 26 });
    expect(cellRefName(6, 1)).toBe('B7');
    expect(cellRefName(9, 26)).toBe('AA10');
    expect(parseCellRef('1A')).toBeNull();
    expect(parseCellRef('A0')).toBeNull();
  });
});

describe('formula evaluation', () => {
  it('does arithmetic with precedence and parentheses', () => {
    expect(calc([['=1+2*3']], 'A1')).toBe('7');
    expect(calc([['=(1+2)*3']], 'A1')).toBe('9');
    expect(calc([['=2^3^2']], 'A1')).toBe('512'); // right-associative
    expect(calc([['=-5+10']], 'A1')).toBe('5');
  });

  it('resolves cell references and ranges', () => {
    const cells = [
      ['1', '2', '=A1+B1'],
      ['3', '4', '=SUM(A1:B2)'],
    ];
    expect(calc(cells, 'C1')).toBe('3');
    expect(calc(cells, 'C2')).toBe('10');
  });

  it('supports chained formula dependencies', () => {
    const cells = [['2'], ['=A1*10'], ['=A2+1']];
    expect(calc(cells, 'A3')).toBe('21');
  });

  it('ships the aggregate and scalar functions', () => {
    expect(listFormulaFunctions()).toEqual(
      expect.arrayContaining([
        'SUM',
        'AVERAGE',
        'MIN',
        'MAX',
        'COUNT',
        'COUNTA',
        'ROUND',
        'ABS',
        'CONCAT',
      ])
    );
    const cells = [
      ['1', '2', 'x'],
      ['3', '', ''],
    ];
    expect(calc([...cells, ['=AVERAGE(A1:B2)']], 'A3')).toBe('2');
    expect(calc([...cells, ['=COUNT(A1:C2)']], 'A3')).toBe('3');
    expect(calc([...cells, ['=COUNTA(A1:C2)']], 'A3')).toBe('4');
    expect(calc([['=ROUND(2.345;2)']], 'A1')).toBe('2.35');
    expect(calc([['=CONCAT("a";"b";1)']], 'A1')).toBe('ab1');
  });

  it('accepts comma and semicolon as argument separators', () => {
    expect(calc([['=ROUND(2.5,0)']], 'A1')).toBe('3');
    expect(calc([['=ROUND(2.5;0)']], 'A1')).toBe('3');
  });

  it('evaluates IF lazily (unchosen branch must not fail)', () => {
    const cells = [['0', '=IF(A1=0;"leer";1/A1)']];
    expect(calc(cells, 'B1')).toBe('leer');
    const cells2 = [['4', '=IF(A1=0;"leer";10/A1)']];
    expect(calc(cells2, 'B1')).toBe('2.5');
  });

  it('compares numbers and strings, concatenates with &', () => {
    expect(calc([['3', '=A1>2']], 'B1')).toBe('TRUE');
    expect(calc([['abc', '=A1="ABC"']], 'B1')).toBe('TRUE');
    expect(calc([['Netto', '="Preis: "&A1']], 'B1')).toBe('Preis: Netto');
  });

  it('produces spreadsheet error values', () => {
    expect(calc([['=1/0']], 'A1')).toBe('#DIV/0!');
    expect(calc([['=NOPE(1)']], 'A1')).toBe('#NAME?');
    expect(calc([['="a"*2']], 'A1')).toBe('#VALUE!');
    expect(calc([['=1+']], 'A1')).toBe('#ERROR!');
  });

  it('detects reference cycles instead of hanging', () => {
    const cells = [['=B1', '=A1']];
    expect(calc(cells, 'A1')).toBe('#CYCLE!');
    expect(calc(cells, 'B1')).toBe('#CYCLE!');
    // Self-reference likewise.
    expect(calc([['=A1+1']], 'A1')).toBe('#CYCLE!');
  });

  it('propagates errors through dependent cells and aggregates', () => {
    const cells = [['=1/0', '=A1+1', '=SUM(A1:B1)']];
    expect(calc(cells, 'B1')).toBe('#DIV/0!');
    expect(calc(cells, 'C1')).toBe('#DIV/0!');
  });

  it('treats out-of-grid references as empty, not as errors', () => {
    expect(calc([['=Z99+5']], 'A1')).toBe('5');
  });
});

describe('computeSheet output for the element', () => {
  it('keeps non-formula cells verbatim in display', () => {
    const { display } = computeSheet([['hello', '=1+1']]);
    expect(display[0]).toEqual(['hello', '2']);
  });

  it('exposes non-empty cells by Excel name for tokens', () => {
    const { byName } = computeSheet([
      ['1', '', '=A1*3'],
      ['text', '', ''],
    ]);
    expect(byName['A1']).toBe(1);
    expect(byName['C1']).toBe(3);
    expect(byName['A2']).toBe('text');
    expect(byName).not.toHaveProperty('B1');
  });

  it('is safe against huge ranges', () => {
    expect(calc([['=SUM(A1:ZZ99999)']], 'A1')).toBe('#ERROR!');
  });
});

describe('helpers', () => {
  it('isFormula only matches a leading equals sign', () => {
    expect(isFormula('=1')).toBe(true);
    expect(isFormula(' 1=1')).toBe(false);
  });

  it('formatResult renders errors, booleans and rounded floats', () => {
    expect(formatResult({ error: '#REF!' })).toBe('#REF!');
    expect(formatResult(true)).toBe('TRUE');
    expect(formatResult(0.1 + 0.2)).toBe('0.3');
    expect(isFormulaError({ error: '#REF!' })).toBe(true);
    expect(isFormulaError('x')).toBe(false);
  });
});
