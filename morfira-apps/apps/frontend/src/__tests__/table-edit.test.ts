// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  buildRowParams,
  fromDatetimeLocal,
  optionsFromValue,
  toDatetimeLocal,
  validateEditValue,
} from '../features/elements/table/table-edit.js';

describe('validateEditValue', () => {
  it('enforces required only on empty values', () => {
    expect(validateEditValue({ required: true }, '')).toBe('required');
    expect(validateEditValue({ required: true }, '  ')).toBe('required');
    expect(validateEditValue({ required: true }, 'x')).toBeNull();
    expect(validateEditValue({}, '')).toBeNull();
  });

  it('validates number ranges', () => {
    const edit = { inputType: 'number' as const, min: 1, max: 10 };
    expect(validateEditValue(edit, 'abc')).toBe('number');
    expect(validateEditValue(edit, '0')).toBe('min');
    expect(validateEditValue(edit, '11')).toBe('max');
    expect(validateEditValue(edit, '5')).toBeNull();
  });

  it('validates full-match patterns and tolerates broken regexes', () => {
    expect(validateEditValue({ pattern: '[A-Z]{3}' }, 'ABC')).toBeNull();
    expect(validateEditValue({ pattern: '[A-Z]{3}' }, 'ABCD')).toBe('pattern');
    expect(validateEditValue({ pattern: '[' }, 'x')).toBeNull();
  });
});

describe('buildRowParams', () => {
  it('prefixes fields with row_ and stringifies values', () => {
    expect(buildRowParams({ id: 7, name: 'A', active: true, meta: { a: 1 }, nil: null })).toEqual({
      row_id: '7',
      row_name: 'A',
      row_active: 'true',
      row_meta: '{"a":1}',
      row_nil: '',
    });
  });
});

describe('optionsFromValue (T4 dynamic select options)', () => {
  const rows = [
    { id: 1, name: 'Alice' },
    { id: 2, name: 'Bob' },
  ];

  it('maps row arrays via value/label fields', () => {
    expect(optionsFromValue(rows, { ref: 'x', valueField: 'id', labelField: 'name' })).toEqual([
      { value: '1', label: 'Alice' },
      { value: '2', label: 'Bob' },
    ]);
  });

  it('unwraps an ElementValue-shaped { value: rows } payload', () => {
    expect(optionsFromValue({ value: rows }, { ref: 'x', valueField: 'name' })).toEqual([
      { value: 'Alice', label: 'Alice' },
      { value: 'Bob', label: 'Bob' },
    ]);
  });

  it('falls back to value when label field is missing and dedupes', () => {
    const dupe = [{ k: 'a' }, { k: 'a' }, { k: 'b' }, { other: 1 }];
    expect(optionsFromValue(dupe, { ref: 'x', valueField: 'k' })).toEqual([
      { value: 'a', label: 'a' },
      { value: 'b', label: 'b' },
    ]);
  });

  it('tolerates non-array / empty values', () => {
    expect(optionsFromValue(null, { ref: 'x', valueField: 'k' })).toEqual([]);
    expect(optionsFromValue('nope', { ref: 'x', valueField: 'k' })).toEqual([]);
  });
});

/**
 * Date with time of day (ADR 0200): The field speaks local time, an ISO timestamp is stored.
 * Edited via a date field, a `datetime` field silently lost its time of day so far.
 */
describe('toDatetimeLocal / fromDatetimeLocal', () => {
  it('Hin- und Rückweg treffen denselben Zeitpunkt (auf die Minute)', () => {
    const iso = '2026-10-02T08:45:00.000Z';
    expect(new Date(fromDatetimeLocal(toDatetimeLocal(iso))).toISOString()).toBe(iso);
  });

  // ADR 0408 (physio demo PH4): without an offset the database read 10:00 as UTC — the appointment stood at 11:00.
  it('sendet die eingegebene Uhrzeit mit dem Versatz des Browsers — die Uhr bleibt, wie getippt', () => {
    const vorher = process.env['TZ'];
    process.env['TZ'] = 'Europe/Berlin';
    try {
      expect(fromDatetimeLocal('2026-11-06T10:00')).toBe('2026-11-06T10:00:00+01:00');
      expect(fromDatetimeLocal('2026-07-06T10:00')).toBe('2026-07-06T10:00:00+02:00');
      expect(new Date(fromDatetimeLocal('2026-11-06T10:00')).toISOString()).toBe(
        '2026-11-06T09:00:00.000Z'
      );
    } finally {
      if (vorher === undefined) delete process.env['TZ'];
      else process.env['TZ'] = vorher;
    }
  });

  it('zeigt Ortszeit im Format des Feldes', () => {
    expect(toDatetimeLocal('2026-10-02T08:45:00Z')).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it('hält das Jahr vierstellig, damit sich die Jahreszahl zu Ende tippen lässt', () => {
    expect(toDatetimeLocal('0202-11-26T10:00')).toBe('0202-11-26T10:00');
  });

  it('macht Leeres und Unlesbares leer — statt „Invalid Date"', () => {
    expect(toDatetimeLocal('')).toBe('');
    expect(toDatetimeLocal('kein Datum')).toBe('');
    expect(fromDatetimeLocal('')).toBe('');
  });
});
