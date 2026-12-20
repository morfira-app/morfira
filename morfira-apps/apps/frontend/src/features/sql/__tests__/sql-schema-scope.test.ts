// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  columnsResolver,
  modelSchemaFor,
  paletteGroups,
  pickDefaultSchema,
  qualifiedKey,
  schemaNamesOf,
  tableSuggestions,
  toCodeMirrorNamespace,
} from '../sql-schema-scope.js';
import { addTableToModel } from '../sql-canvas-model.js';
import { emptyQueryModel } from '../SqlBuilder.js';
import { buildSql } from '../build-sql.js';
import { builderDialect } from '../dialect.js';
import type { SchemaIntrospection } from '../use-schema.js';

/**
 * GUARD of the schema choice (ADR 0215): tables of the chosen schema
 * stand without prefix (the app's search path resolves them), all others qualified — in the
 * completion, the palette, the suggestions and in the generated SQL. B10: the completion
 * threw the schema away, same-named tables covered each other.
 */

const col = (name: string) => ({ name, dataType: 'text' });
const SRC: SchemaIntrospection = {
  tables: [
    { schema: 'app', name: 'application', columns: [col('id'), col('slug')] },
    { schema: 'kunden', name: 'auftraege', columns: [col('record_key'), col('betrag')] },
    { schema: 'kunden', name: 'kontakte', columns: [col('record_key'), col('name')] },
    // Same name in two schemas — exactly the case that B10 covered up.
    { schema: 'app', name: 'kontakte', columns: [col('id')] },
  ],
};

describe('Schemawahl — reine Regeln', () => {
  it('nennt die Schemata einer Quelle', () => {
    expect(schemaNamesOf(SRC)).toEqual(['app', 'kunden']);
    expect(schemaNamesOf(undefined)).toEqual([]);
  });

  it('belegt das bevorzugte Schema vor, sonst das einzige, sonst keines', () => {
    expect(pickDefaultSchema(['app', 'kunden'], ['kunden', 'app'])).toBe('kunden');
    expect(pickDefaultSchema(['app', 'kunden'], [undefined, 'app'])).toBe('app');
    expect(pickDefaultSchema(['dbo'], ['public'])).toBe('dbo');
    expect(pickDefaultSchema(['dbo', 'x'], ['public'])).toBeUndefined();
  });

  it('baut den Namensraum Schema → Tabelle → Spalten, ohne dass Gleichnamiges sich überdeckt', () => {
    const ns = toCodeMirrorNamespace(SRC, 'kunden') as Record<string, Record<string, string[]>>;
    expect(ns['kunden']?.['kontakte']).toEqual(['record_key', 'name']);
    expect(ns['app']?.['kontakte']).toEqual(['id']);
    // With a chosen schema no flat tables on top — CodeMirror supplies them via defaultSchema.
    expect(Object.keys(ns).sort()).toEqual(['app', 'kunden']);
  });

  it('hält ohne gewähltes Schema auch die flachen Tabellennamen bereit (Elemente ohne Schemawahl)', () => {
    const ns = toCodeMirrorNamespace(SRC) as Record<string, unknown>;
    expect(ns['auftraege']).toEqual(['record_key', 'betrag']);
    expect(ns['kunden']).toBeTypeOf('object');
  });

  it('lässt das gewählte Schema am Bezug weg und behält fremde', () => {
    expect(modelSchemaFor('kunden', 'kunden')).toBeUndefined();
    expect(modelSchemaFor('app', 'kunden')).toBe('app');
    expect(modelSchemaFor(undefined, 'kunden')).toBeUndefined();
    expect(qualifiedKey(undefined, 'auftraege', 'kunden')).toBe('kunden.auftraege');
    expect(qualifiedKey('app', 'kontakte', 'kunden')).toBe('app.kontakte');
  });

  it('löst Spalten unqualifiziert zuerst im gewählten Schema auf', () => {
    const cols = columnsResolver(SRC, 'kunden');
    expect(cols(undefined, 'kontakte')).toEqual(['record_key', 'name']);
    expect(cols('app', 'kontakte')).toEqual(['id']);
    // Without a choice as before: the first same-named table of the introspection.
    expect(columnsResolver(SRC, undefined)(undefined, 'kontakte')).toEqual(['record_key', 'name']);
    // With the choice `app`, app.kontakte wins although kunden.kontakte stands first.
    expect(columnsResolver(SRC, 'app')(undefined, 'kontakte')).toEqual(['id']);
  });

  it('gruppiert die Palette — gewähltes Schema oben, Filter über Tabelle oder Schema', () => {
    expect(paletteGroups(SRC, 'kunden').map((g) => [g.schema, g.own, g.tables])).toEqual([
      ['kunden', true, ['auftraege', 'kontakte']],
      ['app', false, ['application', 'kontakte']],
    ]);
    expect(paletteGroups(SRC, 'kunden', 'AUF').map((g) => g.schema)).toEqual(['kunden']);
    expect(paletteGroups(SRC, 'kunden', 'app').flatMap((g) => g.tables)).toEqual([
      'application',
      'kontakte',
    ]);
    expect(paletteGroups(SRC, 'kunden', 'gibtsnicht')).toEqual([]);
  });

  // ADR 0219: saved queries (views) stand in the palette under “Abfragen” (Queries), after the tables,
  // and in the completion in a section of their own.
  it('trennt Abfragen (Views) von Tabellen — Palette und Vervollständigung', () => {
    const MIT_ABFRAGE: SchemaIntrospection = {
      tables: [
        ...SRC.tables,
        { schema: 'kunden', name: 'offene', kind: 'view', columns: [col('record_key')] },
      ],
    };
    const eigene = paletteGroups(MIT_ABFRAGE, 'kunden')[0];
    expect(eigene?.tables).toEqual(['auftraege', 'kontakte']);
    expect(eigene?.queries).toEqual(['offene']);
    expect(paletteGroups(MIT_ABFRAGE, 'kunden')[1]?.queries).toEqual([]);

    const ns = toCodeMirrorNamespace(MIT_ABFRAGE, 'kunden', 'Abfragen') as Record<
      string,
      Record<string, unknown>
    >;
    expect(ns['kunden']?.['offene']).toEqual({
      self: { label: 'offene', type: 'type', section: 'Abfragen' },
      children: ['record_key'],
    });
    expect(ns['kunden']?.['auftraege']).toEqual(['record_key', 'betrag']);
    // Without section names everything stays as it was.
    const schlicht = toCodeMirrorNamespace(MIT_ABFRAGE, 'kunden') as Record<
      string,
      Record<string, unknown>
    >;
    expect(schlicht['kunden']?.['offene']).toEqual(['record_key']);
  });

  it('schlägt Tabellen des gewählten Schemas ohne, fremde mit Präfix vor', () => {
    expect(tableSuggestions(SRC, 'kunden')).toEqual([
      'app.application',
      'app.kontakte',
      'auftraege',
      'kontakte',
    ]);
  });
});

describe('Schemawahl im erzeugten SQL', () => {
  const pg = builderDialect('postgres');

  it('schreibt eine Tabelle des gewählten Schemas ohne Präfix, eine fremde qualifiziert', () => {
    let m = addTableToModel(emptyQueryModel(), 'auftraege', modelSchemaFor('kunden', 'kunden'));
    m = addTableToModel(m, 'application', modelSchemaFor('app', 'kunden'));
    const sql = buildSql(m, pg);
    expect(sql).toContain('FROM "auftraege"');
    expect(sql).toContain('JOIN "app"."application"');
  });
});
