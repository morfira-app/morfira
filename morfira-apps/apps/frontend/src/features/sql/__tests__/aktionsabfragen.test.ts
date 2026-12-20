// @vitest-environment node
import { describe, it, expect } from 'vitest';
import pgBuild from 'node-sql-parser/build/postgresql';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import { buildSql, countSqlFor, isBuildable } from '../build-sql.js';
import { builderDialect } from '../dialect.js';
import { gridToModel, modelToGrid, switchKind } from '../qbe-grid.js';
import { sqlToModel, type SqlAstParser } from '../sql-parse-model.js';

/**
 * GUARD of the action queries in the draft (ADR 0220): the grid shows
 * “Aktualisieren auf” (Update to) or “Anfügen an” (Append to) and writes back losslessly; the
 * preview counts with the same condition; a type switch keeps table and criteria.
 */

const pg = builderDialect('postgres');
const parser = new pgBuild.Parser() as unknown as SqlAstParser;
const read = (sql: string): SqlQueryModel => {
  const r = sqlToModel(sql, 'postgres', parser, undefined, { actions: true });
  if (r.kind !== 'model') throw new Error(r.obstacles.join(','));
  return r.model;
};
const viaGrid = (m: SqlQueryModel) => buildSql(gridToModel(modelToGrid(m), m), pg);

describe('Raster ↔ Modell', () => {
  it.each([
    "UPDATE filme SET titel = 'Neu', preis = preis * 1.1 WHERE nr = 5",
    "UPDATE filme SET disk = 'DVD' WHERE kategorie = 'Kinder' OR kategorie = 'Jugend'",
    'DELETE FROM filme WHERE nr > 5 AND disk IS NULL',
    'INSERT INTO archiv (nr, titel) SELECT nr, titel FROM filme WHERE disk = 1',
  ])('übersteht die Projektion: %s', (sql) => {
    const m = read(sql);
    expect(read(viaGrid(m))).toEqual(m);
  });

  it('zeigt Aktualisieren auf und Anfügen an je Spalte', () => {
    const upd = modelToGrid(read("UPDATE filme SET titel = 'x' WHERE titel = 'y'"));
    expect(upd.columns).toEqual([
      { field: 'titel', update: "'x'", show: false, criteria: ["= 'y'"] },
    ]);
    const ins = modelToGrid(read('INSERT INTO archiv (nr, name) SELECT nr, titel FROM filme'));
    expect(ins.columns.map((c) => [c.field, c.appendTo])).toEqual([
      ['nr', 'nr'],
      ['titel', 'name'],
    ]);
  });

  it('schreibt die Zielspalte ohne Tabelle — SET filme.titel versteht Postgres nicht', () => {
    const base = switchKind(
      { from: { table: 'filme' }, joins: [], columns: [], filters: [], groupBy: [], orderBy: [] },
      'update'
    );
    const grid = {
      columns: [{ field: 'filme.titel', update: "'x'", show: false, criteria: [''] }],
      rows: 1,
      totals: false,
    };
    expect(buildSql(gridToModel(grid, base), pg)).toBe(`UPDATE "filme"\nSET titel = 'x'`);
  });
});

describe('Vorschau und Vollständigkeit', () => {
  it('zählt mit derselben Bedingung', () => {
    expect(countSqlFor(read("DELETE FROM filme WHERE disk = 'DVD'"), pg)).toBe(
      `SELECT COUNT(*) AS n\nFROM "filme"\nWHERE disk = 'DVD'`
    );
    expect(countSqlFor(read('UPDATE filme SET a = 1'), pg)).toBe(
      `SELECT COUNT(*) AS n\nFROM "filme"`
    );
    expect(countSqlFor(read('INSERT INTO archiv (nr) SELECT nr FROM filme'), pg)).toContain(
      ') AS _anfuegen'
    );
    expect(countSqlFor(read('INSERT INTO archiv (nr) VALUES (1)'), pg)).toBeNull();
  });

  it('schreibt erst, wenn die Anweisung vollständig ist', () => {
    const base = read('SELECT * FROM filme');
    expect(isBuildable(switchKind(base, 'update'))).toBe(false); // no SET yet
    expect(isBuildable(switchKind(base, 'delete'))).toBe(true);
    expect(isBuildable(switchKind(base, 'insert'))).toBe(false); // no target yet
  });

  it('ein Typwechsel behält Tabelle und Kriterien', () => {
    const m = switchKind(
      read("SELECT titel FROM filme WHERE disk = 'DVD' ORDER BY titel"),
      'delete'
    );
    expect(buildSql(m, pg)).toBe(`DELETE FROM "filme"\nWHERE disk = 'DVD'`);
    expect(buildSql(switchKind(m, 'select'), pg)).toBe(
      `SELECT *\nFROM "filme"\nWHERE disk = 'DVD'`
    );
  });
});
