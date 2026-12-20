import { describe, expect, it } from 'vitest';
import { renameSchemaInSql } from '../services/records/sql-schema-rename.js';

/** ADR 0269: a schema name travels along in the SQL text — only where the parser proves it. */
describe('renameSchemaInSql', () => {
  it('benennt Tabellen- und Spalten-Qualifizierer um und lässt die Form stehen', () => {
    const sql = `SELECT kino.filme.titel, f.jahr -- aus kino
  FROM kino.filme f JOIN "kino".saal s ON s.id = f.saal_id
 WHERE f.titel <> 'kino.filme'`;
    expect(renameSchemaInSql(sql, 'kino', 'lichtspiel')).toEqual({
      status: 'rewritten',
      sql: `SELECT lichtspiel.filme.titel, f.jahr -- aus kino
  FROM lichtspiel.filme f JOIN "lichtspiel".saal s ON s.id = f.saal_id
 WHERE f.titel <> 'kino.filme'`,
    });
  });

  it('schreibt Einfüge- und Änderungsziele um', () => {
    expect(renameSchemaInSql('INSERT INTO kino.filme (titel) VALUES ($1)', 'kino', 'k2')).toEqual({
      status: 'rewritten',
      sql: 'INSERT INTO k2.filme (titel) VALUES ($1)',
    });
    expect(renameSchemaInSql('UPDATE KINO.filme SET titel = 1', 'kino', 'k2')).toEqual({
      status: 'rewritten',
      sql: 'UPDATE k2.filme SET titel = 1',
    });
  });

  it('lässt unqualifiziertes SQL und gleichnamige Spalten in Ruhe', () => {
    expect(renameSchemaInSql('SELECT kino FROM filme', 'kino', 'k2')).toEqual({
      status: 'unchanged',
    });
    expect(renameSchemaInSql('SELECT kino.titel FROM filme kino', 'kino', 'k2')).toEqual({
      status: 'unchanged',
    });
  });

  it('blockiert, wenn ein Alias wie das Schema heißt und sich nicht trennen lässt', () => {
    const res = renameSchemaInSql(
      'SELECT kino.filme FROM kino.filme JOIN t kino ON true',
      'kino',
      'k2'
    );
    expect(res.status).not.toBe('rewritten');
  });

  it('meldet nicht parsbares SQL, in dem der Name auch anders als als Schema stehen könnte', () => {
    for (const sql of [
      'SELEKT kino.titel VON filme kino', // Alias
      'SELEKT kino.* VON kino.filme', // `kino.*` — schema or alias?
      'SELEKT s.kino.titel VON s.kino', // Tabelle hinter ihrem Schema
      'WITH kino AS (SELEKT 1) SELEKT kino.x VON kino', // CTE
    ]) {
      expect(renameSchemaInSql(sql, 'kino', 'k2'), sql).toEqual({
        status: 'blocked',
        reason: 'parse',
      });
    }
  });

  /**
   * ADR 0497 (follow-up D1): `node-sql-parser` rejects `ILIKE '%' || … || '%'`, `substring(… from …)` and others
   * — valid Postgres. Five queries of the demo bundles `/dach` and `/laden` therefore stayed on the source
   * app's schema on import under another abbreviation. If the name appears everywhere as a leading
   * qualifier, it can only be a schema.
   */
  it('schreibt SQL ohne Syntaxbaum um, wenn der Name überall führender Qualifizierer ist', () => {
    const sql = `SELECT v.kunde, (now() AT TIME ZONE 'Europe/Berlin')::date AS heute
  FROM laden.vorbestellungen v JOIN "laden".kunden k ON k.nr = v.kunde
 WHERE v.status <> 'laden.x' AND laden.ist_offen(v.status) -- laden.vorbestellungen
   AND v.kunde ILIKE '%' || trim(\${page.elements.suche.value}) || '%'`;
    expect(renameSchemaInSql(sql, 'laden', 'laden_2')).toEqual({
      status: 'rewritten',
      sql: `SELECT v.kunde, (now() AT TIME ZONE 'Europe/Berlin')::date AS heute
  FROM laden_2.vorbestellungen v JOIN "laden_2".kunden k ON k.nr = v.kunde
 WHERE v.status <> 'laden.x' AND laden_2.ist_offen(v.status) -- laden.vorbestellungen
   AND v.kunde ILIKE '%' || trim(\${page.elements.suche.value}) || '%'`,
    });
  });
});
