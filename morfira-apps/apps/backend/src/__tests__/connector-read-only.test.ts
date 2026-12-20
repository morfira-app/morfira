import { describe, it, expect } from 'vitest';

import { assertReadOnly, hasStatementSeparator } from '../services/connectors/guards.js';

// GUARD against multiple statements on connectors (audit S-11).
//
// The first-word check says nothing about the rest of the string: `SELECT 1; DELETE FROM t`
// passes it, and MSSQL runs the whole **batch**. PostgreSQL/MySQL catch that with real
// READ-ONLY transactions — MSSQL and the `remote` driver delegate outward and therefore had
// no enforcement at all. It was reachable through the agent tool `apps_query_connector`.

describe('assertReadOnly', () => {
  it('lässt eine einzelne Leseabfrage durch', () => {
    expect(() => assertReadOnly('SELECT * FROM kunden')).not.toThrow();
    expect(() =>
      assertReadOnly('  -- Kommentar\n WITH x AS (SELECT 1) SELECT * FROM x')
    ).not.toThrow();
    expect(() => assertReadOnly('SELECT 1;')).not.toThrow(); // a trailing semicolon is not a second statement
    expect(() => assertReadOnly('SELECT 1;  -- fertig\n')).not.toThrow();
  });

  it('weist alles ab, was nicht mit SELECT/WITH beginnt', () => {
    expect(() => assertReadOnly('DELETE FROM kunden')).toThrow(/Only SELECT\/WITH/);
  });

  it('weist den Batch ab, der die Anfangswort-Prüfung besteht', () => {
    // **The finding.** Without this line, `DELETE` runs through on MSSQL.
    expect(() => assertReadOnly('SELECT 1; DELETE FROM t')).toThrow(/single statement/);
    expect(() => assertReadOnly('SELECT 1;\nDROP TABLE t')).toThrow(/single statement/);
    expect(() => assertReadOnly('SELECT 1; /* getarnt */ UPDATE t SET a = 1')).toThrow(
      /single statement/
    );
  });
});

describe('hasStatementSeparator', () => {
  it('übersieht ein Semikolon in einer Zeichenkette', () => {
    // Otherwise a legitimate query would suddenly be forbidden — a guard that raises false alarms
    // gets switched off.
    expect(hasStatementSeparator("SELECT * FROM t WHERE a = 'x;y'")).toBe(false);
    expect(hasStatementSeparator(`SELECT "spalte;mit" FROM t`)).toBe(false);
    expect(hasStatementSeparator('SELECT [Spalte; seltsam] FROM t')).toBe(false);
    expect(hasStatementSeparator("SELECT 'es''geht;weiter' FROM t")).toBe(false);
  });

  it('übersieht ein Semikolon in einem Kommentar', () => {
    expect(hasStatementSeparator('SELECT 1 -- ; kein Ende\n')).toBe(false);
    expect(hasStatementSeparator('SELECT 1 /* ; auch nicht */')).toBe(false);
  });

  it('erkennt die zweite Anweisung', () => {
    expect(hasStatementSeparator('SELECT 1; SELECT 2')).toBe(true);
    expect(hasStatementSeparator("SELECT 'a;b'; DELETE FROM t")).toBe(true);
  });
});
