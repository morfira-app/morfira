import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  constraintName,
  prepareRow,
  recordSource,
  tableIdent,
  toRecordError,
  type CollectionTable,
} from '../services/records/collection-table.js';
import { columnType } from '../services/records/ddl.js';
import { RecordValidationError } from '../services/records/record-schema.js';

/**
 * GUARD for ADR 0211 — collection = real table.
 *
 * The building blocks that every read and write site relies on: identifiers only arise
 * validated, constraint names are the same in TypeScript and SQL (otherwise `toRecordError` would not find the
 * field for a violation), `''` means "no value" except for text, and the read projection
 * keeps the previous row shape.
 */

const MIGRATION = readFileSync(
  join(import.meta.dirname, '../../../../db/migrations/170_collection_tabellen.sql'),
  'utf8'
);

function table(fields: CollectionTable['schema']['fields']): CollectionTable {
  return {
    appId: 1,
    collection: 'filme',
    dbSchema: 'kino',
    ident: '"kino"."filme"',
    schema: { collection: 'filme', fields },
  };
}

describe('Bedingungsnamen: TypeScript = SQL', () => {
  // Measured with `app.collection_constraint_name` from migration 170 (Postgres 16).
  it.each([
    ['filme', 'nr', 'eindeutig', 'c_a5a2ca7b32d2a1423585831e'],
    ['ausleihen', 'film', 'verweis', 'c_e8a60ccbc73bce855441b6b3'],
    ['a', 'b', 'auswahl', 'c_227d71f748ad4a796a4a58f7'],
  ])('%s.%s.%s', (collection, field, kind, erwartet) => {
    expect(constraintName(collection, field, kind)).toBe(erwartet);
  });

  it('die SQL-Funktion bildet den Namen aus derselben Formel', () => {
    expect(MIGRATION).toContain(
      "SELECT 'c_' || left(md5(collection || '.' || field || '.' || kind), 24)"
    );
  });

  it('bleibt unter der Bezeichner-Grenze von 63 Byte', () => {
    expect(constraintName('x'.repeat(63), 'y'.repeat(63), 'eindeutig')).toHaveLength(26);
  });
});

describe('Spaltentypen: TypeScript = SQL', () => {
  it.each([
    ['number', 'numeric'],
    ['boolean', 'boolean'],
    ['date', 'date'],
    ['datetime', 'timestamptz'],
    ['text', 'text'],
    ['select', 'text'],
    ['reference', 'text'],
  ])('%s → %s', (feldtyp, spaltentyp) => {
    expect(columnType(feldtyp)).toBe(spaltentyp);
    if (spaltentyp !== 'text') {
      expect(MIGRATION).toContain(`WHEN '${feldtyp}' THEN '${spaltentyp}'`);
    }
  });
});

describe('Bezeichner entstehen nur geprüft (O4)', () => {
  it('quotet gültige Namen', () => {
    expect(tableIdent('kino', 'filme')).toBe('"kino"."filme"');
  });

  it.each([
    ['kino', 'Filme'],
    ['kino', 'filme"; DROP TABLE x; --'],
    ['kino', '1filme'],
    ['Kino', 'filme'],
    ['kino; --', 'filme'],
  ])('weist %s.%s ab', (schema, collection) => {
    expect(() => tableIdent(schema, collection)).toThrow(RecordValidationError);
  });

  it('weist undefined ab, statt den Text „undefined" durchzulassen', () => {
    // `RegExp.test(undefined)` checks the string "undefined" — and that matches the rule.
    expect(() => tableIdent(undefined as unknown as string, 'filme')).toThrow(/invalid/);
    expect(() => tableIdent('kino', undefined as unknown as string)).toThrow(/invalid/);
  });
});

describe('prepareRow', () => {
  const t = table([
    { name: 'titel', type: 'text' },
    { name: 'kategorie', type: 'select', options: ['Kinder'] },
    { name: 'regie', type: 'reference', reference: { collection: 'personen' } },
    { name: 'nr', type: 'number' },
    { name: 'gekauft', type: 'date' },
  ]);

  it('nennt unbekannte Felder mit Namen (O1)', () => {
    expect(() => prepareRow(t, { titel: 'x', iban: 'DE00' })).toThrow(
      /iban: unknown field in collection 'filme'/
    );
  });

  it("macht '' zu NULL — außer bei Text", () => {
    // A form sends empty fields as ''. In a select that violated the options list,
    // in a reference the foreign key, in a number the type.
    expect(prepareRow(t, { titel: '', kategorie: '', regie: '', nr: '', gekauft: '' })).toEqual({
      titel: '',
      kategorie: null,
      regie: null,
      nr: null,
      gekauft: null,
    });
  });

  it('lässt Werte sonst unverändert', () => {
    expect(prepareRow(t, { titel: 'Ada', nr: 3, kategorie: 'Kinder' })).toEqual({
      titel: 'Ada',
      nr: 3,
      kategorie: 'Kinder',
    });
  });
});

describe('recordSource — die bisherige Zeilenform', () => {
  it('liefert record_key, data ohne feste Spalten und die Zeitstempel', () => {
    const sql = recordSource(table([]));
    expect(sql).toContain('FROM "kino"."filme" x');
    expect(sql).toContain(
      "jsonb_strip_nulls(to_jsonb(x) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert') AS data"
    );
    expect(sql).toContain('x._erstellt AS created_at');
    expect(sql).toContain('x._geaendert AS updated_at');
    expect(sql).toContain('x._anonymisiert AS anonymized_at');
  });
});

describe('toRecordError — die Datenbank ist die Grenze, die Meldung nennt das Feld', () => {
  const t = table([
    { name: 'nr', type: 'number', unique: true },
    { name: 'kategorie', type: 'select', options: ['Kinder'] },
    { name: 'regie', type: 'reference', reference: { collection: 'personen' } },
  ]);

  it('Eindeutigkeit → Feld und Wert', () => {
    const err = toRecordError(
      {
        code: '23505',
        constraint: constraintName('filme', 'nr', 'eindeutig'),
        detail: 'Key (nr)=(7) already exists.',
      },
      t
    ) as RecordValidationError;
    expect(err).toBeInstanceOf(RecordValidationError);
    expect(err.errors).toEqual(["nr: '7' must be unique"]);
  });

  it('Auswahl → Feld', () => {
    const err = toRecordError(
      { code: '23514', constraint: constraintName('filme', 'kategorie', 'auswahl') },
      t
    ) as RecordValidationError;
    expect(err.errors[0]).toMatch(/^kategorie: value is not one of the options/);
  });

  it('Verweis ins Leere → Feld; Löschen eines noch referenzierten Datensatzes → Hinweis', () => {
    const insVerweis = toRecordError(
      { code: '23503', constraint: constraintName('filme', 'regie', 'verweis') },
      t
    ) as RecordValidationError;
    expect(insVerweis.errors[0]).toBe('regie: the referenced record does not exist');

    const gehalten = toRecordError(
      { code: '23503', constraint: 'c_fremd', detail: 'Key (record_key)=(1) is still referenced' },
      t
    ) as RecordValidationError;
    expect(gehalten.errors[0]).toMatch(/still referenced/);
  });

  it('nennt die Beschriftung des Feldes, wie die Seite sie zeigt (ADR 0641)', () => {
    const beschriftet = {
      ...table([
        { name: 'ma', label: 'Mitarbeiter', type: 'text', unique: true },
        { name: 'datum', type: 'date' },
      ]),
    };
    const befund = (err: unknown) =>
      (toRecordError(err, beschriftet) as RecordValidationError).issues[0];
    expect(
      befund({ code: '23505', constraint: constraintName('filme', 'ma', 'eindeutig') })
    ).toMatchObject({ field: 'ma', label: 'Mitarbeiter', code: 'unique' });
    // The sentence about a combination lists its fields itself — a field without a label by its name.
    expect(
      befund({
        code: '23505',
        constraint: 'c_gruppe',
        detail: 'Key (ma, datum)=(M1, 2026-12-01) already exists.',
      })
    ).toMatchObject({ fields: ['ma', 'datum'], bound: 'Mitarbeiter, datum' });
  });

  it('ein Verweis auf die eigene Tabelle: der Detailtext sagt, in welche Richtung er hält', () => {
    const personal = table([
      { name: 'chef', type: 'reference', reference: { collection: 'filme' } },
    ]);
    const code = (detail: string) =>
      (
        toRecordError(
          { code: '23503', constraint: constraintName('filme', 'chef', 'verweis'), detail },
          personal
        ) as RecordValidationError
      ).issues[0]?.code;
    expect(code('Key (chef)=(9) is not present in table "filme".')).toBe('reference');
    expect(code('Key (record_key)=(1) is still referenced from table "filme".')).toBe('referenced');
  });

  it('jeder Befund trägt seinen Code — die Oberfläche übersetzt danach (R5)', () => {
    const eindeutig = toRecordError(
      { code: '23505', constraint: constraintName('filme', 'nr', 'eindeutig'), detail: '(nr)=(7)' },
      t
    ) as RecordValidationError;
    expect(eindeutig.issues).toEqual([
      { field: 'nr', code: 'unique', message: 'nr: must be unique' },
    ]);

    const auswahl = toRecordError(
      { code: '23514', constraint: constraintName('filme', 'kategorie', 'auswahl') },
      t
    ) as RecordValidationError;
    expect(auswahl.issues[0]).toMatchObject({
      field: 'kategorie',
      code: 'option',
      allowed: ['Kinder'],
    });

    const gehalten = toRecordError(
      { code: '23503', constraint: 'c_fremd', detail: 'x' },
      t
    ) as RecordValidationError;
    // Finding of the whole record: no invented field `record_key` in front of it.
    expect(gehalten.issues).toEqual([expect.objectContaining({ code: 'referenced' })]);
    expect(gehalten.issues[0]).not.toHaveProperty('field');
  });

  it('eine fremde Prüfbedingung gehört keinem Feld — statt `?` nennt der Befund die Bedingung', () => {
    const err = toRecordError(
      { code: '23514', constraint: 'handgemacht' },
      t
    ) as RecordValidationError;
    expect(err.issues).toEqual([expect.objectContaining({ code: 'check' })]);
    expect(err.issues[0]).not.toHaveProperty('field');
    expect(err.errors[0]).toContain('handgemacht');
    expect(err.errors[0]).not.toMatch(/^\?:/);
  });

  it('Pflicht → Spalte', () => {
    const err = toRecordError({ code: '23502', column: 'nr' }, t) as RecordValidationError;
    expect(err.errors).toEqual(['nr: required']);
  });

  it('reicht fremde Fehler unverändert durch', () => {
    const fremd = new Error('connection reset');
    expect(toRecordError(fremd, t)).toBe(fremd);
  });
});

describe('Typwechsel deuten nie nach Postgres-Nachsicht', () => {
  // Under `DateStyle MDY`, `pg_input_is_valid`/`::date` reads `03.08.2014` as 8 March — a
  // type change would have silently garbled German date values (acceptance 2026-10-02). Only the
  // conversion in `type-conversion.ts` (ADR 0267) may decide — preview and execution through the same one.
  const quelle = (datei: string) =>
    readFileSync(join(import.meta.dirname, '../services/records', datei), 'utf8');

  it.each(['ddl.ts', 'schema-impact.ts'])('%s wandelt über type-conversion.ts', (datei) => {
    const src = quelle(datei);
    expect(src).toContain("from './type-conversion.js'");
    expect(src).toContain('analyseConversion(');
    expect(src).toContain('readDistinctValues(');
    expect(src).not.toMatch(/pg_input_is_valid\(/);
    expect(src).not.toMatch(/::text::\$\{/);
  });

  it('die Umwandlung liest Spalten unabhängig von DateStyle und Zeitzone der Sitzung', () => {
    const src = quelle('type-conversion.ts');
    expect(src).toContain(`to_char(\${col} AT TIME ZONE 'UTC'`);
    expect(src).toContain(`to_char(\${col}, 'YYYY-MM-DD')`);
    expect(src).not.toMatch(/pg_input_is_valid\(/);
  });

  it('die SQL-Funktion der Bestandsübernahme verlangt für Datum die ISO-Form', () => {
    expect(MIGRATION).toContain(
      "v ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND pg_input_is_valid(v, 'date')"
    );
    expect(MIGRATION).toContain('NOT app.collection_value_fits(');
  });
});
