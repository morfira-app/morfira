import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { recordFieldTypes } from '@morfira/zod-schemas';

import {
  getRecordFieldType,
  listRecordFieldTypes,
  registerRecordFieldType,
} from '../services/records/field-types/index.js';
import { validateAndCoerce } from '../services/records/record-schema.js';

/**
 * Guard of the field type seam (coding rules, anti-pattern “switch in the core”):
 *  1. **Coverage** — every type of the Zod union has a registered handler; otherwise a
 *     valid schema would fall into the pass-through case and be stored unchecked.
 *  2. **Dispatch** — `record-schema.ts` no longer branches on the field type itself.
 *  3. **Effectiveness** — the registry is the actual path, not just a parallel store.
 */

const sourceOf = (relPath: string): string =>
  readFileSync(fileURLToPath(new URL(`../${relPath}`, import.meta.url)), 'utf8');

const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('record field type registry', () => {
  it('deckt jeden Feldtyp der Zod-Union ab', () => {
    expect(listRecordFieldTypes()).toEqual([...recordFieldTypes].sort());
    for (const type of recordFieldTypes) {
      expect(getRecordFieldType(type), `no handler for '${type}'`).toBeDefined();
    }
  });

  it('lässt den Schema-Kern nicht mehr über den Feldtyp verzweigen', () => {
    const code = stripComments(sourceOf('services/records/record-schema.ts'));
    expect(code).not.toMatch(/\bswitch\s*\(/);
    expect(code).not.toMatch(/field\.type\s*===\s*'/);
    // Positive: the core gets its handler from the registry.
    expect(code).toMatch(/getRecordFieldType\(/);
  });

  it('benutzt den registrierten Handler wirklich (Registry ist der Dispatch)', () => {
    const original = getRecordFieldType('text')!;
    try {
      registerRecordFieldType('text', {
        coerce: () => ({ ok: true, value: 'ERSETZT' }),
      });
      const result = validateAndCoerce(
        { fields: [{ name: 'titel', type: 'text' }] },
        { titel: 'egal' },
        { isInsert: true }
      );
      expect(result['titel']).toBe('ERSETZT');
    } finally {
      registerRecordFieldType('text', original);
    }
  });

  it('reicht einen unbekannten Typ unverändert durch, statt den Schreibvorgang zu kippen', () => {
    // A schema from a newer version must not make every write fail here.
    const result = validateAndCoerce(
      { fields: [{ name: 'wert', type: 'kommt-noch' as never }] },
      { wert: { beliebig: true } },
      { isInsert: true }
    );
    expect(result['wert']).toEqual({ beliebig: true });
  });

  it('speichert eine Referenz als Schlüssel des Ziel-Datensatzes', () => {
    const schema = {
      fields: [
        {
          name: 'kunde',
          type: 'reference' as const,
          reference: { collection: 'kunden', display: 'name' },
        },
      ],
    };
    expect(validateAndCoerce(schema, { kunde: 'K-42' }, { isInsert: true })).toEqual({
      kunde: 'K-42',
    });
    // Deliberately NO existence check of the target: it would be a DB query in a pure function
    // and would make an import in the “wrong” order (orders before customers) fail.
    expect(validateAndCoerce(schema, { kunde: 'gibt-es-nicht' }, { isInsert: true })).toEqual({
      kunde: 'gibt-es-nicht',
    });
    expect(() => validateAndCoerce(schema, { kunde: '   ' }, { isInsert: false })).toThrowError(
      /empty reference/
    );
  });

  it('behält das Verhalten der ausgelieferten Typen bei (Umbau war verhaltensneutral)', () => {
    const schema = {
      fields: [
        { name: 'zahl', type: 'number' as const },
        { name: 'flag', type: 'boolean' as const },
        { name: 'tag', type: 'date' as const },
        { name: 'wahl', type: 'select' as const, options: ['a', 'b'] },
      ],
    };
    const ok = validateAndCoerce(
      schema,
      { zahl: '42', flag: '1', tag: '2026-07-31', wahl: 'a' },
      { isInsert: true }
    );
    expect(ok).toEqual({ zahl: 42, flag: true, tag: '2026-07-31', wahl: 'a' });

    expect(() =>
      validateAndCoerce(schema, { zahl: 'x', wahl: 'c' }, { isInsert: false })
    ).toThrowError(/not a number|not an allowed option/);
  });

  it('nimmt TRUE/FALSE ohne Groß/klein an, wie der Schema-Vorschlag (Befund V2-B1)', () => {
    const schema = { fields: [{ name: 'flag', type: 'boolean' as const }] };
    for (const [roh, wert] of [
      ['TRUE', true],
      ['False', false],
      [' true ', true],
    ] as const) {
      expect(validateAndCoerce(schema, { flag: roh }, { isInsert: true }), roh).toEqual({
        flag: wert,
      });
    }
    expect(
      () => validateAndCoerce(schema, { flag: 'ja' }, { isInsert: true }),
      'ja nur über de-boolean'
    ).toThrowError(/not a boolean/);
  });
});
