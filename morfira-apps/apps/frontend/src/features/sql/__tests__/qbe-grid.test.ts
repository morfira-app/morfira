// @vitest-environment node
import { describe, it, expect } from 'vitest';
import pgBuild from 'node-sql-parser/build/postgresql';
import mysqlBuild from 'node-sql-parser/build/mysql';
import tsqlBuild from 'node-sql-parser/build/transactsql';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import { buildSql } from '../build-sql.js';
import { builderDialect, parserDatabase, type SqlDialectId } from '../dialect.js';
import { sqlToModel, type SqlAstParser } from '../sql-parse-model.js';
import {
  cellText,
  gridToModel,
  modelToGrid,
  parseCell,
  parseFieldLabel,
  setTotals,
  type QbeGrid,
} from '../qbe-grid.js';
import { COMMON, MYSQL_ONLY, PG_ONLY, TOKENS, TSQL_ONLY } from './sql-korpus.js';

/**
 * GUARD of the QBE grid (ADR 0208).
 *
 * The grid is a projection of the model. Invariant: **model → grid → model yields
 * byte-identical SQL** — for the whole corpus of the round trip. What does not fit into the grid
 * stands as “weitere Bedingung” (further condition) beside it and comes back verbatim; it is never
 * reinterpreted.
 */

const parsers: Record<string, SqlAstParser> = {
  PostgresQL: new pgBuild.Parser() as unknown as SqlAstParser,
  MySQL: new mysqlBuild.Parser() as unknown as SqlAstParser,
  TransactSQL: new tsqlBuild.Parser() as unknown as SqlAstParser,
};

function modelOf(sql: string, dialect: SqlDialectId = 'postgres'): SqlQueryModel {
  const out = sqlToModel(sql, dialect, parsers[parserDatabase(dialect)] as SqlAstParser);
  if (out.kind !== 'model') throw new Error(`nicht darstellbar: ${sql}`);
  return out.model;
}

const RUNS: [SqlDialectId, string[]][] = [
  ['postgres', [...COMMON, ...TOKENS, ...PG_ONLY]],
  ['mysql', [...COMMON, ...TOKENS, ...MYSQL_ONLY]],
  ['mssql', [...COMMON, ...TOKENS, ...TSQL_ONLY]],
];

describe('Modell → Raster → Modell ist verlustfrei (Korpus)', () => {
  for (const [dialect, corpus] of RUNS) {
    describe(dialect, () => {
      it.each(corpus)('%s', (sql) => {
        const m = modelOf(sql, dialect);
        const d = builderDialect(dialect);
        expect(buildSql(gridToModel(modelToGrid(m), m), d)).toBe(buildSql(m, d));
      });
    });
  }
});

describe('Kriterien wie in Access: in einer Zeile UND, untereinander ODER', () => {
  it('liest UND/ODER-Zeilen in Spalten und Zeilen', () => {
    const g = modelToGrid(
      modelOf("SELECT name FROM kunden WHERE (ort = 'A' AND umsatz > 5) OR ort = 'B'")
    );
    expect(g.rows).toBe(2);
    const ort = g.columns.find((c) => c.field === 'ort');
    const umsatz = g.columns.find((c) => c.field === 'umsatz');
    expect(ort).toMatchObject({ show: false, criteria: ["= 'A'", "= 'B'"] });
    expect(umsatz).toMatchObject({ show: false, criteria: ['> 5', ''] });
    expect(g.extraWhere).toBeUndefined();
  });

  it('Gruppierung + HAVING: Summen-Kriterium in der Summen-Spalte, WHERE als „Bedingung"', () => {
    const g = modelToGrid(
      modelOf(
        'SELECT ort, SUM(umsatz) FROM kunden WHERE aktiv = 1 GROUP BY ort HAVING SUM(umsatz) > 1000'
      )
    );
    expect(g.totals).toBe(true);
    expect(g.columns).toEqual([
      { field: 'ort', func: 'group', show: true, criteria: [''] },
      { field: 'umsatz', func: 'sum', show: true, criteria: ['> 1000'] },
      { field: 'aktiv', func: 'where', show: false, criteria: ['= 1'] },
    ]);
  });

  it('was nicht in Zeilen passt, bleibt wörtlich als weitere Bedingung', () => {
    const m = modelOf("SELECT * FROM kunden WHERE NOT (ort = 'A' OR ort = 'B')");
    const g = modelToGrid(m);
    expect(g.extraWhere).toEqual(m.where);
    expect(g.columns).toEqual([]);
  });

  it('schreibt eine ODER-Zeile und ein Summen-Kriterium zurück', () => {
    const base = modelOf('SELECT ort, SUM(umsatz) FROM kunden GROUP BY ort');
    const g = modelToGrid(base);
    const edited: QbeGrid = {
      ...g,
      rows: 2,
      columns: [
        { ...g.columns[0]!, criteria: ["'Trier'", "'Köln'"] },
        { ...g.columns[1]!, criteria: ['> 10', ''] },
      ],
    };
    expect(buildSql(gridToModel(edited, base), builderDialect('postgres'))).toBe(
      "SELECT ort, SUM(umsatz)\nFROM \"kunden\"\nWHERE ort = 'Trier'\n   OR ort = 'Köln'\nGROUP BY ort\nHAVING SUM(umsatz) > 10"
    );
  });

  it('sortiert nach einer Spalte, die nicht angezeigt wird', () => {
    const base = modelOf('SELECT name FROM kunden');
    const g = modelToGrid(base);
    const edited: QbeGrid = {
      ...g,
      columns: [...g.columns, { field: 'ort', sort: 'desc', show: false, criteria: [''] }],
    };
    expect(buildSql(gridToModel(edited, base), builderDialect('postgres'))).toBe(
      'SELECT name\nFROM "kunden"\nORDER BY ort DESC'
    );
  });
});

describe('Zellen und Felder', () => {
  it.each([
    ['Trier', { column: 'ort', op: '=', value: 'Trier' }],
    ["= 'Trier'", { column: 'ort', op: '=', value: 'Trier' }],
    ['<> 3', { column: 'ort', op: '!=', value: '3' }],
    ["IN ('A', 'B')", { column: 'ort', op: 'in', value: 'A, B' }],
    ['BETWEEN 1 AND 5', { column: 'ort', op: 'between', value: '1', value2: '5' }],
    ["LIKE 'M%'", { column: 'ort', op: 'like', value: 'M%' }],
    ['IS NULL', { column: 'ort', op: 'is null' }],
    [
      "= '${page.elements.ort.value}'",
      { column: 'ort', op: '=', value: '${page.elements.ort.value}' },
    ],
  ])('„%s" wird ein Kriterium', (text, expected) => {
    expect(parseCell('ort', text)).toEqual(expected);
  });

  it('ein Ausdruck bleibt SQL — keine Umdeutung zu Text', () => {
    expect(parseCell('a.preis', '> b.preis')).toEqual({ expr: 'a.preis > b.preis' });
    expect(parseCell('plz', "= '54290'")).toEqual({ expr: "plz = '54290'" });
  });

  it('Zelltext ↔ Bedingung sind umkehrbar', () => {
    for (const c of [
      { column: 'x', op: 'in' as const, value: 'A, B' },
      { column: 'x', op: 'between' as const, value: '1', value2: '9' },
      { column: 'x', op: 'not like' as const, value: "O'B%" },
    ]) {
      expect(parseCell('x', cellText(c))).toEqual(c);
    }
  });

  it('Netto: preis * menge ist ein berechnetes Feld, a::text kein Alias', () => {
    expect(parseFieldLabel('Netto: preis * menge')).toEqual({
      field: 'preis * menge',
      alias: 'Netto',
    });
    expect(parseFieldLabel('a::text')).toEqual({ field: 'a::text' });
  });

  it('Funktionen an: Gruppierung; aus: Summe wird wieder das Feld', () => {
    const base = modelOf('SELECT ort, umsatz FROM kunden');
    const on = setTotals(modelToGrid(base), true);
    expect(on.columns.map((c) => c.func)).toEqual(['group', 'group']);
    const summe = { ...on, columns: [on.columns[0]!, { ...on.columns[1]!, func: 'sum' as const }] };
    expect(buildSql(gridToModel(summe, base), builderDialect('postgres'))).toBe(
      'SELECT ort, SUM(umsatz)\nFROM "kunden"\nGROUP BY ort'
    );
    const off = setTotals(summe, false);
    expect(buildSql(gridToModel(off, base), builderDialect('postgres'))).toBe(
      'SELECT ort, umsatz\nFROM "kunden"'
    );
  });
});
