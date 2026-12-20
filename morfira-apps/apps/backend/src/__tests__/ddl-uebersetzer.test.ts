import { describe, it, expect } from 'vitest';
import type { CollectionSchemaInput } from '@morfira/zod-schemas';

import {
  schemaToDdl,
  splitStatements,
  translateDdl,
  type DdlContext,
  type DdlOp,
} from '../services/records/ddl-translate.js';

/**
 * GUARD for ADR 0237 — the DDL translator. Three promises:
 *  1. The subset (spike V4) is translated — with exactly the meaning Postgres would give it.
 *  2. What the translator does not know is **rejected** and explained — never executed with a part
 *     left out (trigger, partition, `COLLATE`, expression index, type without a field type …).
 *  3. Round trip: the definition that the “SQL” tab shows reads as the **same** table.
 */

const KUNDEN: CollectionSchemaInput = {
  fields: [
    { name: 'kdnr', type: 'text' },
    { name: 'name', type: 'text' },
    { name: 'umsatz', type: 'number' },
    { name: 'ort', type: 'text' },
  ],
  keyField: 'kdnr',
};
const ctx: DdlContext = {
  dbSchema: 'kino',
  schemaOf: (c) =>
    c === 'kunden' ? structuredClone(KUNDEN) : c === 'orte' ? { fields: [] } : null,
  isView: (n) => n === 'krimis',
};
const one = (sql: string): DdlOp => {
  const r = translateDdl(sql, ctx);
  expect(r.ops).toHaveLength(1);
  return r.ops[0]!;
};
const fields = (sql: string) => {
  const op = one(sql);
  if (op.kind !== 'schema') throw new Error(op.kind);
  return op;
};
const field = (sql: string, name: string) => fields(sql).schema.fields.find((f) => f.name === name);

describe('Teilmenge: übersetzt mit der Bedeutung von Postgres', () => {
  it('CREATE TABLE: Typen, Pflicht, Vorgabe, eindeutig, Schlüssel, Auswahl, Verweis', () => {
    const op = fields(`CREATE TABLE vertraege (
      nr text PRIMARY KEY,
      titel text NOT NULL DEFAULT '',
      betrag numeric UNIQUE,
      aktiv boolean DEFAULT true,
      beginn date,
      erfasst timestamptz,
      status text CHECK (status IN ('neu', 'aktiv')),
      kunde text REFERENCES kunden ON DELETE SET NULL,
      ort text REFERENCES orte(record_key) ON DELETE CASCADE
    )`);
    expect(op).toMatchObject({ collection: 'vertraege', created: true, renames: [] });
    expect(op.schema).toEqual({
      keyField: 'nr',
      fields: [
        { name: 'nr', type: 'text' },
        { name: 'titel', type: 'text', required: true, default: '' },
        { name: 'betrag', type: 'number', unique: true },
        { name: 'aktiv', type: 'boolean', default: true },
        { name: 'beginn', type: 'date' },
        { name: 'erfasst', type: 'datetime' },
        { name: 'status', type: 'select', options: ['neu', 'aktiv'] },
        {
          name: 'kunde',
          type: 'reference',
          reference: { collection: 'kunden', onDelete: 'set_null' },
        },
        { name: 'ort', type: 'reference', reference: { collection: 'orte', onDelete: 'cascade' } },
      ],
    });
  });

  it('Tabellen-Bedingungen: PRIMARY KEY, UNIQUE, CHECK, FOREIGN KEY', () => {
    const op = fields(`CREATE TABLE t (a text, b text, c text, d text,
      PRIMARY KEY (a), UNIQUE (b), CHECK (c IN ('x')), FOREIGN KEY (d) REFERENCES orte (record_key))`);
    expect(op.schema.keyField).toBe('a');
    expect(op.schema.fields.map((f) => f.type)).toEqual(['text', 'text', 'select', 'reference']);
    expect(op.schema.fields[1]?.unique).toBe(true);
  });

  it.each([
    [
      'ALTER TABLE kunden ADD COLUMN email text NOT NULL',
      'email',
      { name: 'email', type: 'text', required: true },
    ],
    [
      'ALTER TABLE kunden ALTER COLUMN name SET NOT NULL',
      'name',
      { name: 'name', type: 'text', required: true },
    ],
    [
      "ALTER TABLE kunden ALTER COLUMN ort SET DEFAULT 'Bonn'",
      'ort',
      { name: 'ort', type: 'text', default: 'Bonn' },
    ],
    [
      'ALTER TABLE kunden ALTER COLUMN umsatz TYPE text',
      'umsatz',
      { name: 'umsatz', type: 'text' },
    ],
    [
      "ALTER TABLE kunden ADD CONSTRAINT c CHECK (ort IN ('Köln', 'Bonn'))",
      'ort',
      { name: 'ort', type: 'select', options: ['Köln', 'Bonn'] },
    ],
    ['ALTER TABLE kunden ADD UNIQUE (name)', 'name', { name: 'name', type: 'text', unique: true }],
    [
      'ALTER TABLE kunden ADD FOREIGN KEY (ort) REFERENCES orte(record_key)',
      'ort',
      { name: 'ort', type: 'reference', reference: { collection: 'orte' } },
    ],
    ['CREATE INDEX ON kunden (ort)', 'ort', { name: 'ort', type: 'text', indexed: true }],
    [
      'CREATE UNIQUE INDEX x ON kunden USING btree (name)',
      'name',
      { name: 'name', type: 'text', unique: true },
    ],
    [
      "COMMENT ON COLUMN kunden.name IS 'Firma'",
      'name',
      { name: 'name', type: 'text', label: 'Firma' },
    ],
  ])('%s', (sql, name, expected) => {
    expect(field(sql, name)).toEqual(expected);
  });

  it('DROP COLUMN, RENAME COLUMN (der Parser kann es nicht — eigener Erkenner), RENAME TO', () => {
    expect(fields('ALTER TABLE kunden DROP COLUMN ort').schema.fields.map((f) => f.name)).toEqual([
      'kdnr',
      'name',
      'umsatz',
    ]);
    const r = fields('ALTER TABLE kunden RENAME COLUMN name TO firma');
    expect(r.renames).toEqual([{ from: 'name', to: 'firma' }]);
    expect(r.schema.fields[1]?.name).toBe('firma');
    expect(fields('ALTER TABLE kunden RENAME kdnr TO nr').schema.keyField).toBe('nr');
    expect(one('ALTER TABLE kunden RENAME TO kundschaft')).toEqual({
      kind: 'rename_table',
      collection: 'kunden',
      to: 'kundschaft',
    });
  });

  it('ein Skript, mehrere Anweisungen: wirken zusammen; Semikolon im Text trennt nicht', () => {
    const r = translateDdl(
      `CREATE TABLE orte2 (name text);
       ALTER TABLE kunden ADD COLUMN notiz text DEFAULT 'a;b';
       CREATE INDEX ON kunden (notiz);`,
      ctx
    );
    expect(r.ops.map((o) => (o.kind === 'schema' ? o.collection : o.kind))).toEqual([
      'orte2',
      'kunden',
    ]);
    const k = r.ops[1];
    expect(k?.kind === 'schema' && k.schema.fields.at(-1)).toEqual({
      name: 'notiz',
      type: 'text',
      default: 'a;b',
      indexed: true,
    });
    expect(splitStatements("SELECT ';'; -- ;\nSELECT 2")).toEqual(["SELECT ';'", '-- ;\nSELECT 2']);
  });

  it('Sichten und Löschen stehen für sich', () => {
    expect(
      one("CREATE OR REPLACE VIEW krimis AS SELECT * FROM filme WHERE genre = 'Krimi'")
    ).toEqual({
      kind: 'create_view',
      name: 'krimis',
      sql: "SELECT * FROM filme WHERE genre = 'Krimi'",
      replace: true,
    });
    expect(one('DROP VIEW krimis')).toEqual({ kind: 'drop_view', name: 'krimis', ifExists: false });
    expect(one('DROP TABLE kunden')).toEqual({
      kind: 'drop_table',
      collection: 'kunden',
      ifExists: false,
    });
  });

  it('ungenauere Abbildung steht als Hinweis da, nie still', () => {
    const r = translateDdl('CREATE TABLE t (a varchar(80), b integer, c timestamp)', ctx);
    expect(r.notes).toHaveLength(3);
  });
});

describe('nicht übersetzbar ⇒ abgelehnt mit Grund (nie mit weggelassenem Teil)', () => {
  it.each([
    ['CREATE TABLE p (id text) PARTITION BY RANGE (id)', /table_options/],
    ['CREATE TEMP TABLE x (a text)', /temporary/],
    ['CREATE TABLE x (a text COLLATE "de_DE")', /collate/],
    ['CREATE TABLE x (a money)', /money has no field type/],
    ['CREATE TABLE x (a jsonb)', /jsonb has no field type/],
    ['CREATE TABLE x (a text[])', /has no field type/],
    ['CREATE TABLE x (a text DEFAULT now())', /constant/],
    ['CREATE TABLE x (a text CHECK (length(a) > 3))', /IN/],
    ['CREATE TABLE x (a text, b text, PRIMARY KEY (a, b))', /one column/],
    ['CREATE TABLE x (a text REFERENCES orte (name))', /record_key/],
    ['CREATE TABLE stammdaten.x (a text)', /another app/],
    ['CREATE INDEX ON kunden (lower(name))', /plain column/],
    ['CREATE INDEX ON kunden (ort) WHERE ort IS NOT NULL', /where/],
    ['CREATE INDEX ON kunden USING gin (ort)', /gin/i],
    ['ALTER TABLE kunden ALTER COLUMN umsatz TYPE integer USING round(umsatz)', /USING/],
    ['ALTER TABLE kunden RENAME COLUMN name TO ort', /exists already/],
    ['ALTER TABLE kunden DROP COLUMN kdnr', /key field/],
    ['ALTER TABLE kunden OWNER TO jemand', /not supported/],
    ['CREATE TRIGGER t BEFORE INSERT ON kunden FOR EACH ROW EXECUTE FUNCTION f()', /TRIGGER/],
    ['GRANT SELECT ON kunden TO public', /GRANT/],
    ['CREATE SEQUENCE s', /SEQUENCE/],
    ["CREATE TABLE x (a text DEFAULT E'zeile\\n')", /E'/],
    ['DROP TABLE kunden; DROP TABLE orte', /stand alone/],
    ['ALTER TABLE kunden RENAME name TO firma; CREATE TABLE y (a text)', /one table/],
  ])('%s', (sql, reason) => {
    expect(() => translateDdl(sql, ctx)).toThrow(reason);
  });

  it('nennt die Nummer der Anweisung', () => {
    try {
      translateDdl('CREATE TABLE a (x text); CREATE TABLE b (y money)', ctx);
      expect.unreachable();
    } catch (err) {
      expect((err as { statement: number }).statement).toBe(2);
    }
  });
});

describe('Rundreise: Definition → Text → dieselbe Tabelle', () => {
  const SCHEMAS: Array<[string, CollectionSchemaInput]> = [
    ['kunden', KUNDEN],
    [
      'vertraege',
      {
        keyField: 'nr',
        fields: [
          { name: 'nr', type: 'text', required: true, unique: true, label: 'Vertragsnummer' },
          { name: 'titel', type: 'text', required: true, default: "O'Brien; & Co" },
          { name: 'betrag', type: 'number', default: 0, indexed: true },
          { name: 'aktiv', type: 'boolean', default: false },
          { name: 'beginn', type: 'date' },
          { name: 'pfad', type: 'text', default: 'C:\\daten\\neu' },
          { name: 'erfasst', type: 'datetime', required: true },
          { name: 'status', type: 'select', options: ['neu', 'in Arbeit', "it's"], default: 'neu' },
          {
            name: 'kunde',
            type: 'reference',
            reference: {
              collection: 'kunden',
              display: 'name',
              onDelete: 'restrict',
              enforce: true,
            },
          },
          {
            name: 'ort',
            type: 'reference',
            reference: { collection: 'orte', display: 'name', enforce: false },
          },
          {
            name: 'vorgaenger',
            type: 'reference',
            reference: { collection: 'vertraege', onDelete: 'set_null' },
          },
        ],
      },
    ],
    [
      // Auto values (ADR 0259, spike V4): in the text only a comment, when read back from the schema.
      'rechnungen',
      {
        keyField: 'nummer',
        fields: [
          {
            name: 'nummer',
            type: 'text',
            required: true,
            auto: {
              kind: 'sequence',
              format: 'R-{YYYY}-{0000}',
              reset: 'yearly',
              gapless: true,
              start: 100,
            },
          },
          { name: 'lfd', type: 'number', unique: true, auto: { kind: 'sequence' } },
          { name: 'titel', type: 'text' },
        ],
      },
    ],
    [
      // Value limits (ADR 0300) as a comment, unique combination (ADR 0302) as UNIQUE (…).
      'zeiten',
      {
        fields: [
          { name: 'mitarbeiter', type: 'text', required: true },
          { name: 'datum', type: 'date', required: true, min: '2020-01-01' },
          { name: 'auftrag', type: 'text', maxLength: 20 },
          { name: 'stunden', type: 'number', min: 0, max: 24 },
        ],
        uniqueGroups: [{ fields: ['mitarbeiter', 'datum', 'auftrag'] }],
      },
    ],
  ];

  it.each(SCHEMAS)('%s', (collection, schema) => {
    const text = schemaToDdl(collection, schema);
    const rt = translateDdl(text, {
      ...ctx,
      schemaOf: (c) => (c === collection ? structuredClone(schema) : ctx.schemaOf(c)),
    });
    expect(rt.ops).toHaveLength(1);
    const op = rt.ops[0];
    expect(op?.kind === 'schema' && op.schema).toEqual(schema);
    expect(op?.kind === 'schema' && op.renames).toEqual([]);
  });

  it('als neue Tabelle: alles außer Anzeigefeld und „ohne Fremdschlüssel" (in DDL nicht ausdrückbar)', () => {
    const [, schema] = SCHEMAS[1]!;
    const op = translateDdl(schemaToDdl('neu', schema), ctx).ops[0];
    if (op?.kind !== 'schema') throw new Error('schema');
    expect(op.created).toBe(true);
    expect(op.schema.fields.find((f) => f.name === 'kunde')?.reference).toEqual({
      collection: 'kunden',
      onDelete: 'restrict',
    });
    expect(op.schema.fields.find((f) => f.name === 'ort')?.type).toBe('text');
  });
});

describe('Auto-Wert im Text des Reiters „SQL" (ADR 0259)', () => {
  it('steht als lesbarer Kommentar an der Spalte — ein */ im Format schließt ihn nicht', () => {
    const text = schemaToDdl('rechnungen', {
      fields: [
        {
          name: 'nummer',
          type: 'text',
          auto: { kind: 'sequence', format: 'R*/{0000}', reset: 'never' },
        },
      ],
    });
    expect(text).toContain('/* automatisch, R* /{0000}, eindeutig */');
  });

  it('fällt weg, wenn die Soll-Definition den Typ auf einen ohne Auto-Wert ändert', () => {
    const stored: CollectionSchemaInput = {
      fields: [{ name: 'nummer', type: 'number', auto: { kind: 'sequence' } }],
    };
    const op = translateDdl('CREATE TABLE rechnungen (nummer date)', {
      ...ctx,
      schemaOf: (c) => (c === 'rechnungen' ? structuredClone(stored) : null),
    }).ops[0];
    if (op?.kind !== 'schema') throw new Error('schema');
    expect(op.schema.fields[0]).toEqual({ name: 'nummer', type: 'date' });
  });
});

describe('Eindeutige Kombinationen (ADR 0302)', () => {
  const MIT_GRUPPE: CollectionSchemaInput = {
    ...KUNDEN,
    uniqueGroups: [{ fields: ['name', 'ort'] }],
  };
  const ctxGruppe: DdlContext = {
    ...ctx,
    schemaOf: (c) => (c === 'kunden' ? structuredClone(MIT_GRUPPE) : ctx.schemaOf(c)),
  };

  it('UNIQUE über mehrere Spalten in CREATE TABLE ist eine Kombination, keine Ablehnung', () => {
    const op = fields(`CREATE TABLE zeiten (m text, d date, a text, UNIQUE (m, d, a))`);
    expect(op.schema.uniqueGroups).toEqual([{ fields: ['m', 'd', 'a'] }]);
    expect(op.schema.fields.every((f) => !f.unique)).toBe(true);
  });

  it('ALTER TABLE … ADD UNIQUE (a, b) ergänzt, ohne vorhandene zu verlieren', () => {
    const op = translateDdl('ALTER TABLE kunden ADD UNIQUE (kdnr, ort)', ctxGruppe).ops[0];
    if (op?.kind !== 'schema') throw new Error('schema');
    expect(op.schema.uniqueGroups).toEqual([
      { fields: ['name', 'ort'] },
      { fields: ['kdnr', 'ort'] },
    ]);
  });

  it('ein anderes ALTER lässt die Kombination stehen', () => {
    const op = translateDdl('ALTER TABLE kunden ADD COLUMN plz text', ctxGruppe).ops[0];
    if (op?.kind !== 'schema') throw new Error('schema');
    expect(op.schema.uniqueGroups).toEqual([{ fields: ['name', 'ort'] }]);
  });

  it('CREATE UNIQUE INDEX über zwei Spalten ist eine Kombination; ein gewöhnlicher bleibt abgelehnt', () => {
    const op = translateDdl('CREATE UNIQUE INDEX ON kunden (kdnr, umsatz)', ctxGruppe).ops[0];
    if (op?.kind !== 'schema') throw new Error('schema');
    expect(op.schema.uniqueGroups).toContainEqual({ fields: ['kdnr', 'umsatz'] });
    expect(() => translateDdl('CREATE INDEX ON kunden (kdnr, umsatz)', ctxGruppe)).toThrow(
      /exactly one column/
    );
  });

  it('eine unbekannte Spalte in der Kombination wird abgelehnt', () => {
    expect(() =>
      translateDdl('ALTER TABLE kunden ADD UNIQUE (kdnr, gibtsnicht)', ctxGruppe)
    ).toThrow(/gibtsnicht/);
  });
});

describe('Soll-Definition einer bestehenden Tabelle behält die Wertgrenzen (ADR 0300)', () => {
  it('CREATE TABLE ohne Grenzen im Text nimmt sie nicht weg, solange der Typ gleich bleibt', () => {
    const mitGrenze: CollectionSchemaInput = {
      fields: [
        { name: 'stunden', type: 'number', min: 0, max: 24 },
        { name: 'notiz', type: 'text', maxLength: 50 },
      ],
    };
    const r = translateDdl('CREATE TABLE zeiten (stunden numeric, notiz text)', {
      ...ctx,
      schemaOf: (c) => (c === 'zeiten' ? structuredClone(mitGrenze) : ctx.schemaOf(c)),
    });
    const op = r.ops[0];
    if (op?.kind !== 'schema') throw new Error('schema');
    expect(op.schema.fields).toEqual(mitGrenze.fields);
  });
});
