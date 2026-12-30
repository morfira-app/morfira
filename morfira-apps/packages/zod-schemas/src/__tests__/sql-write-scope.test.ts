import { describe, it, expect } from 'vitest';
import { sqlCreatesTable, sqlStatementScopes, sqlTouchesAllRows } from '../sql-write-scope.js';

/**
 * GUARD "all rows" (ADR 0220): the `write` step executes `UPDATE`/`DELETE` without `WHERE` and
 * `TRUNCATE` only with explicit confirmation. A `WHERE` in a subquery, a
 * comment or a string is not a condition of the statement.
 */
describe('sqlTouchesAllRows', () => {
  it.each([
    'UPDATE filme SET titel = 1',
    'delete from filme',
    'DELETE FROM filme;',
    'TRUNCATE filme',
    "UPDATE filme SET titel = 'WHERE x'",
    'UPDATE filme SET nr = (SELECT max(nr) FROM archiv WHERE archiv.a = 1)',
    'UPDATE filme SET titel = 1 -- WHERE nr = 5',
    'UPDATE filme SET titel = 1 /* WHERE nr = 5 */',
    'UPDATE "WHERE" SET titel = 1',
    'WITH x AS (SELECT 1 WHERE true) DELETE FROM filme',
    'SELECT 1; DELETE FROM filme',
  ])('trifft alle Zeilen: %s', (sql) => {
    expect(sqlTouchesAllRows(sql)).toBe(true);
  });

  it.each([
    'UPDATE filme SET titel = 1 WHERE nr = 5',
    "DELETE FROM filme WHERE kategorie = 'Kinder'",
    'WITH x AS (SELECT 1) DELETE FROM filme WHERE nr IN (SELECT * FROM x)',
    'INSERT INTO archiv (nr) SELECT nr FROM filme',
    'INSERT INTO archiv (nr) VALUES (1) ON CONFLICT (nr) DO UPDATE SET nr = 2',
    'SELECT * FROM filme FOR UPDATE',
    'UPDATE filme SET titel = $1 WHERE nr = $2',
    '',
  ])('nicht alle Zeilen: %s', (sql) => {
    expect(sqlTouchesAllRows(sql)).toBe(false);
  });

  it('nennt die Art je Anweisung', () => {
    expect(sqlStatementScopes('INSERT INTO a VALUES (1); UPDATE b SET c = 1 WHERE d = 2')).toEqual([
      { kind: 'insert', allRows: false },
      { kind: 'update', allRows: false },
    ]);
  });
});

describe('sqlCreatesTable (ADR 0641)', () => {
  it('erkennt jede Anweisung, die eine Tabelle anlegt — auch hinter einer anderen', () => {
    for (const sql of [
      'CREATE TEMP TABLE tmp AS SELECT 1',
      '-- Kopf\nDROP TABLE IF EXISTS tmp; CREATE TEMP TABLE tmp AS SELECT 1',
      'SELECT a INTO TEMP tmp FROM t',
      'WITH x AS (SELECT 1 AS a) SELECT a INTO tmp FROM x',
    ])
      expect(sqlCreatesTable(sql), sql).toBe(true);
  });

  it('hält ein INSERT INTO und ein Wort im Text nicht dafür', () => {
    for (const sql of [
      'INSERT INTO t (a) SELECT 1',
      'WITH x AS (SELECT 1 AS a) INSERT INTO t SELECT a FROM x',
      "UPDATE t SET a = 'create into' WHERE b = 1 -- create",
      'SELECT "into" FROM t',
    ])
      expect(sqlCreatesTable(sql), sql).toBe(false);
  });
});
