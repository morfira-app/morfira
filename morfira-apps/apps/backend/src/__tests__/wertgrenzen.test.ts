import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { validateAndCoerce, RecordValidationError } =
  await import('../services/records/record-schema.js');
const { limitCheckSql } = await import('../services/records/ddl.js');
const { constraintName, toRecordError } = await import('../services/records/collection-table.js');

/**
 * Value limits (ADR 0300) on the write path and in the database condition. The rule itself
 * (`field-limits.ts`) is tested in `zod-schemas`; what counts here is that every path applies it.
 */

const schema = {
  fields: [
    { name: 'fortschritt', type: 'number' as const, min: 0, max: 100 },
    { name: 'kuerzel', type: 'text' as const, maxLength: 3 },
    { name: 'abnahme', type: 'date' as const, min: '2020-01-01' },
  ],
};

function befunde(data: Record<string, unknown>, isInsert = true) {
  try {
    validateAndCoerce(schema, data, { isInsert });
    return [];
  } catch (err) {
    expect(err).toBeInstanceOf(RecordValidationError);
    return (err as InstanceType<typeof RecordValidationError>).issues;
  }
}

describe('validateAndCoerce prüft die Grenzen — vor der Datenbank, mit der Grenze im Befund', () => {
  it('Zahl über dem Höchstwert, nach der Umwandlung aus Text', () => {
    expect(befunde({ fortschritt: '140' })).toEqual([
      {
        field: 'fortschritt',
        code: 'above_max',
        message: 'fortschritt: above the maximum 100',
        bound: '100',
      },
    ]);
  });

  it('alle Verstöße auf einmal, auch beim Ändern', () => {
    const codes = befunde({ fortschritt: -3, kuerzel: 'ABCD', abnahme: '2019-05-01' }, false).map(
      (i) => i.code
    );
    expect(codes).toEqual(['below_min', 'too_long', 'below_min']);
  });

  it('ein Typfehler wird nicht zusätzlich als Grenzverstoß gemeldet', () => {
    expect(befunde({ fortschritt: 'viel' }).map((i) => i.code)).toEqual(['not_a_number']);
  });

  it('gültige Werte kommen umgewandelt durch', () => {
    expect(
      validateAndCoerce(schema, { fortschritt: '55', kuerzel: 'ABC' }, { isInsert: true })
    ).toEqual({ fortschritt: 55, kuerzel: 'ABC' });
  });
});

describe('limitCheckSql — die Bedingung, die jeden Schreibweg hält', () => {
  it('Zahl, Datum, Zeitpunkt und Text', () => {
    expect(limitCheckSql({ name: 'fortschritt', type: 'number', min: 0, max: 100 })).toBe(
      `CHECK ("fortschritt" >= '0'::numeric AND "fortschritt" <= '100'::numeric)`
    );
    expect(limitCheckSql({ name: 'abnahme', type: 'date', min: '2020-01-01' })).toBe(
      `CHECK ("abnahme" >= '2020-01-01'::date)`
    );
    expect(limitCheckSql({ name: 'beginn', type: 'datetime', max: '2030-01-01T00:00:00Z' })).toBe(
      `CHECK ("beginn" <= '2030-01-01T00:00:00Z'::timestamptz)`
    );
    expect(limitCheckSql({ name: 'kuerzel', type: 'text', maxLength: 3 })).toBe(
      `CHECK (char_length("kuerzel") <= 3)`
    );
  });

  it('ohne Grenzen keine Bedingung; ein Wert ist immer ein Literal, nie SQL', () => {
    expect(limitCheckSql({ name: 'x', type: 'number' })).toBeNull();
    expect(limitCheckSql({ name: 'x', type: 'date', min: "2020-01-01'; DROP TABLE t; --" })).toBe(
      `CHECK ("x" >= '2020-01-01''; DROP TABLE t; --'::date)`
    );
  });
});

describe('toRecordError — eine Grenze, an der die Schreibprüfung vorbeiging (Konsole)', () => {
  it('Bedingung `grenze` → Befund am Feld mit den Grenzen', () => {
    const t = {
      appId: 1,
      collection: 'berichte',
      dbSchema: 'dach',
      ident: '"dach"."berichte"',
      schema: { collection: 'berichte', fields: schema.fields },
    };
    const err = toRecordError(
      { code: '23514', constraint: constraintName('berichte', 'fortschritt', 'grenze') },
      t
    ) as InstanceType<typeof RecordValidationError>;
    expect(err.issues).toEqual([
      expect.objectContaining({ field: 'fortschritt', code: 'out_of_range', bound: '0–100' }),
    ]);
  });
});
