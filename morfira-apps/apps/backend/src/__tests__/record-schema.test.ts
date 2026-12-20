import { describe, it, expect } from 'vitest';
import type { CollectionSchemaInput } from '@morfira/zod-schemas';
import { RecordValidationError, validateAndCoerce } from '../services/records/record-schema.js';

const schema: CollectionSchemaInput = {
  fields: [
    { name: 'name', type: 'text', required: true },
    { name: 'age', type: 'number' },
    { name: 'active', type: 'boolean', default: true },
    { name: 'tier', type: 'select', options: ['free', 'pro'] },
    { name: 'born', type: 'date' },
  ],
};

describe('validateAndCoerce', () => {
  it('coerces field types (numeric/boolean strings)', () => {
    const out = validateAndCoerce(schema, { name: 'Ada', age: '42', active: 'false' }, { isInsert: true });
    expect(out.age).toBe(42);
    expect(out.active).toBe(false);
  });

  it('applies defaults on insert for missing fields', () => {
    const out = validateAndCoerce(schema, { name: 'Ada' }, { isInsert: true });
    expect(out.active).toBe(true);
  });

  it('does not apply defaults / required on patch update', () => {
    const out = validateAndCoerce(schema, { age: 30 }, { isInsert: false });
    expect(out).not.toHaveProperty('active'); // default not injected on update
    expect(out.age).toBe(30);
  });

  it('rejects a missing required field on insert', () => {
    expect(() => validateAndCoerce(schema, { age: 1 }, { isInsert: true })).toThrow(
      RecordValidationError
    );
  });

  it('rejects a non-numeric number and a value outside select options', () => {
    expect(() => validateAndCoerce(schema, { name: 'A', age: 'abc' }, { isInsert: true })).toThrow(
      /age: not a number/
    );
    expect(() =>
      validateAndCoerce(schema, { name: 'A', tier: 'enterprise' }, { isInsert: true })
    ).toThrow(/not an allowed option/);
  });

  it('rejects a malformed date', () => {
    expect(() =>
      validateAndCoerce(schema, { name: 'A', born: '01.01.2020' }, { isInsert: true })
    ).toThrow(/YYYY-MM-DD/);
  });

  it('passes through unknown fields (additive schema, not a whitelist)', () => {
    const out = validateAndCoerce(schema, { name: 'Ada', extra: 'keep' }, { isInsert: true });
    expect(out.extra).toBe('keep');
  });

  it('collects all errors at once', () => {
    try {
      validateAndCoerce(schema, { age: 'x', tier: 'nope' }, { isInsert: true });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(RecordValidationError);
      expect((err as RecordValidationError).errors.length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('validateAndCoerce: Auto-Wert (ADR 0259)', () => {
  const mitAuto: CollectionSchemaInput = {
    fields: [
      { name: 'nummer', type: 'text', required: true, auto: { kind: 'sequence' } },
      { name: 'titel', type: 'text' },
    ],
  };

  it('verlangt beim Anlegen keinen Wert — die Datenbank vergibt ihn', () => {
    expect(validateAndCoerce(mitAuto, { titel: 'x' }, { isInsert: true })).toEqual({ titel: 'x' });
  });

  it('nimmt ein leer mitgeschicktes Auto-Feld heraus, statt es leer zu schreiben', () => {
    expect(validateAndCoerce(mitAuto, { nummer: '', titel: 'x' }, { isInsert: true })).toEqual({
      titel: 'x',
    });
  });

  it('lässt einen eingegebenen Wert stehen — er zieht den Zähler nach', () => {
    expect(
      validateAndCoerce(mitAuto, { nummer: 'R-7', titel: 'x' }, { isInsert: true })
    ).toEqual({ nummer: 'R-7', titel: 'x' });
  });
});
