import { describe, it, expect } from 'vitest';
import { aggregateKey, buildAggregateSql, buildDistinctSql } from '../services/data-source-page.js';

/**
 * The promise of S3: in server-side mode the table says only what it knows.
 *
 * Before, the footer computed over the loaded rows — i.e. over the current page — and put the
 * result under a table that means the entire existing data. Likewise the filter selection offered
 * only the values of the page. Neither is a missing feature, but a false statement.
 *
 * What is checked here is the injection-safe form (whitelist + bound values) and the two
 * deliberate differences: aggregates run **with** the active filter, the value pool **without**.
 */

const allowed = ['name', 'amount', 'status'];
const base = 'SELECT * FROM orders WHERE site = $1';

describe('buildAggregateSql', () => {
  it('rechnet über die gefilterte Gesamtmenge, nicht über eine Seite', () => {
    const built = buildAggregateSql(base, ['berlin'], {
      allowedFields: allowed,
      limit: 25,
      offset: 50,
      filters: [{ field: 'status', value: 'offen' }],
      aggregates: [{ field: 'amount', kind: 'sum' }],
    });
    expect(built).not.toBeNull();
    // No LIMIT/OFFSET — that is exactly the point.
    expect(built!.sql).toBe(
      'SELECT sum((_t."amount")::numeric)::float8 AS "a0" ' +
        `FROM (${base}) _t WHERE _t."status"::text ILIKE $2`
    );
    expect(built!.values).toEqual(['berlin', '%offen%']);
  });

  it('count ohne Feld (*) zählt Zeilen, auch ohne Feldgrenze (B15)', () => {
    const built = buildAggregateSql(base, [], {
      allowedFields: [],
      limit: 25,
      offset: 0,
      aggregates: [{ field: '*', kind: 'count' }],
    });
    expect(built!.sql).toContain('count(*)::float8 AS "a0"');
    expect(aggregateKey(built!.aggregates[0]!)).toBe('*:count');
  });

  it('zählt Zeilen statt Werte — wie der Client', () => {
    const built = buildAggregateSql(base, ['berlin'], {
      allowedFields: allowed,
      limit: 25,
      offset: 0,
      aggregates: [{ field: 'amount', kind: 'count' }],
    });
    expect(built!.sql).toContain('count(*)::float8 AS "a0"');
  });

  it('nummeriert die Spalten durch, statt Feldnamen in die Antwort zu schreiben', () => {
    const built = buildAggregateSql(base, [], {
      allowedFields: allowed,
      limit: 25,
      offset: 0,
      aggregates: [
        { field: 'amount', kind: 'sum' },
        { field: 'amount', kind: 'avg' },
      ],
    });
    expect(built!.sql).toContain('AS "a0"');
    expect(built!.sql).toContain('AS "a1"');
    expect(built!.aggregates.map(aggregateKey)).toEqual(['amount:sum', 'amount:avg']);
  });

  it('verwirft Felder außerhalb der Whitelist und unbekannte Arten', () => {
    const built = buildAggregateSql(base, [], {
      allowedFields: allowed,
      limit: 25,
      offset: 0,
      aggregates: [
        { field: 'geheim', kind: 'sum' },
        { field: 'amount', kind: 'median' as unknown as 'sum' },
      ],
    });
    expect(built).toBeNull();
  });

  it('liefert ohne angeforderte Aggregate gar keine Abfrage', () => {
    expect(
      buildAggregateSql(base, [], { allowedFields: allowed, limit: 25, offset: 0 })
    ).toBeNull();
  });
});

describe('buildDistinctSql', () => {
  it('holt den Wertevorrat ohne die aktiven Filter — sonst ließe sich kein Filter lockern', () => {
    const built = buildDistinctSql(base, ['berlin'], 'status', new Set(allowed), 500);
    expect(built!.sql).toBe(
      'SELECT DISTINCT _t."status"::text AS value ' +
        `FROM (${base}) _t ` +
        `WHERE _t."status" IS NOT NULL AND _t."status"::text <> '' ORDER BY 1 LIMIT $2`
    );
    expect(built!.values).toEqual(['berlin', 500]);
  });

  it('abhängige Filter (ADR 0260): die übrigen Filter engen ein, der eigene nicht', () => {
    const built = buildDistinctSql(base, ['berlin'], 'status', new Set(allowed), 500, [
      { field: 'status', value: 'offen' },
      { field: 'name', value: 'Mei' },
      { field: 'geheim', value: 'x' },
    ]);
    expect(built!.sql).toBe(
      'SELECT DISTINCT _t."status"::text AS value ' +
        `FROM (${base}) _t ` +
        `WHERE _t."status" IS NOT NULL AND _t."status"::text <> '' ` +
        `AND _t."name"::text ILIKE $2 ORDER BY 1 LIMIT $3`
    );
    // Bound, not interpolated — and the field outside the whitelist silently drops out.
    expect(built!.values).toEqual(['berlin', '%Mei%', 500]);
  });

  it('verweigert ein Feld außerhalb der Whitelist', () => {
    expect(buildDistinctSql(base, [], 'geheim', new Set(allowed), 500)).toBeNull();
    expect(buildDistinctSql(base, [], 'a"; DROP TABLE x --', new Set(allowed), 500)).toBeNull();
  });
});
