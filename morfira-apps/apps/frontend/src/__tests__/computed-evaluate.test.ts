import { describe, it, expect } from 'vitest';
import {
  evaluateComputed,
  buildVars,
  sanitizeKey,
} from '../features/elements/computed/evaluate.js';

/** The `computed` element calculates over the platform's formula language (ADR 0310). */
describe('Computed field evaluator', () => {
  it('rechnet Grundrechenarten mit Referenznamen', () => {
    expect(evaluateComputed('2 + 3 * 4', {})).toEqual({ kind: 'value', value: 14 });
    expect(evaluateComputed('price * qty', { price: 10, qty: 5 })).toEqual({
      kind: 'value',
      value: 50,
    });
  });

  it('kennt Funktionen deutsch und englisch, Argumente mit ;', () => {
    expect(evaluateComputed('RUNDEN(3,7; 0)', {})).toEqual({ kind: 'value', value: 4 });
    expect(evaluateComputed('MAX(1; 9; 4)', {})).toEqual({ kind: 'value', value: 9 });
    expect(evaluateComputed('WENN(x = 10; 1; 0)', { x: 10 })).toEqual({ kind: 'value', value: 1 });
  });

  it('zeigt einen unbekannten Namen als Fehlerwert', () => {
    expect(evaluateComputed('unknownVar * 2', {})).toEqual({ kind: 'error', code: '#NAME?' });
  });

  it('meldet einen unlesbaren Ausdruck, statt ihn umzudeuten', () => {
    expect(evaluateComputed('2 +', {}).kind).toBe('invalid');
    expect(evaluateComputed('x == 10 ? 1 : 0', { x: 10 }).kind, 'alte expr-eval-Schreibweise').toBe(
      'invalid'
    );
    expect(evaluateComputed('obj.constructor', { obj: 1 }).kind, 'kein Eigenschaftszugriff').toBe(
      'invalid'
    );
    expect(evaluateComputed('x = 5', { x: 1 }), '= ist ein Vergleich, keine Zuweisung').toEqual({
      kind: 'value',
      value: false,
    });
  });

  it('lässt ein leeres Eingabefeld leer, statt mit 0 zu rechnen', () => {
    const vars = buildVars({ netto: { value: '' } });
    expect(evaluateComputed('netto * 1,19', vars)).toEqual({ kind: 'value', value: null });
  });

  describe('buildVars', () => {
    it('macht Zahlen und Zahl-Texte zu Zahlen', () => {
      const vars = buildVars({ price: { value: '42' }, qty: { value: 3 } });
      expect(vars['price']).toBe(42);
      expect(vars['qty']).toBe(3);
    });

    it('lässt Text Text und Leeres leer', () => {
      const vars = buildVars({
        name: { value: 'hello' },
        leer: { value: '' },
        nichts: {},
        an: { value: true },
        zeile: { value: { id: 1 } },
      });
      expect(vars).toEqual({ name: 'hello', leer: null, nichts: null, an: true, zeile: null });
    });

    it('bereinigt Referenznamen mit Sonderzeichen', () => {
      const vars = buildVars({ 'my-field.x': { value: 1 } });
      expect(vars['my_field_x']).toBe(1);
    });
  });

  describe('sanitizeKey', () => {
    it('ersetzt Zeichen außer Buchstaben, Ziffern und _ durch _', () => {
      expect(sanitizeKey('a.b-c')).toBe('a_b_c');
      expect(sanitizeKey('valid_name')).toBe('valid_name');
    });
  });
});
