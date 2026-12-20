import { describe, it, expect } from 'vitest';
import {
  buildAggregateSql,
  buildPagedSql,
  buildOrderBy,
  buildWhere,
} from '../services/data-source-page.js';

const allowed = new Set(['name', 'amount', 'status']);

describe('data-source-page SQL builder', () => {
  it('builds a count + paged rows query wrapping the base SQL', () => {
    const built = buildPagedSql('SELECT * FROM orders WHERE site = $1', ['berlin'], {
      allowedFields: [...allowed],
      limit: 25,
      offset: 50,
    });
    expect(built.countSql).toBe(
      'SELECT count(*)::int AS total FROM (SELECT * FROM orders WHERE site = $1) _t'
    );
    expect(built.countValues).toEqual(['berlin']);
    expect(built.rowsSql).toBe(
      'SELECT * FROM (SELECT * FROM orders WHERE site = $1) _t LIMIT $2 OFFSET $3'
    );
    expect(built.rowsValues).toEqual(['berlin', 25, 50]);
  });

  it('pushes whitelisted filters as bound ILIKE matches after the base values', () => {
    const where = buildWhere([{ field: 'name', value: 'mei' }], allowed, 1);
    expect(where.clause).toBe(' WHERE _t."name"::text ILIKE $2');
    expect(where.values).toEqual(['%mei%']);
  });

  it('ignores filters/sorts on non-whitelisted or non-identifier fields', () => {
    const where = buildWhere(
      [
        { field: 'name', value: 'a' },
        { field: 'secret; DROP TABLE x', value: 'b' },
        { field: 'unknown', value: 'c' },
      ],
      allowed,
      0
    );
    expect(where.clause).toBe(' WHERE _t."name"::text ILIKE $1');
    expect(buildOrderBy({ field: 'name); DROP', dir: 'asc' }, allowed)).toBe('');
    expect(buildOrderBy({ field: 'evil', dir: 'asc' }, allowed)).toBe('');
  });

  it('orders by a whitelisted column with a safe direction', () => {
    expect(buildOrderBy({ field: 'amount', dir: 'desc' }, allowed)).toBe(
      ' ORDER BY _t."amount" DESC'
    );
    expect(buildOrderBy({ field: 'amount', dir: 'asc' }, allowed)).toBe(
      ' ORDER BY _t."amount" ASC'
    );
  });

  it('combines base values, filter values and limit/offset with correct placeholders', () => {
    const built = buildPagedSql('SELECT * FROM t WHERE a = $1', ['x'], {
      allowedFields: [...allowed],
      limit: 10,
      offset: 0,
      sort: { field: 'amount', dir: 'desc' },
      filters: [
        { field: 'name', value: 'foo' },
        { field: 'status', value: 'open' },
      ],
    });
    expect(built.rowsSql).toBe(
      'SELECT * FROM (SELECT * FROM t WHERE a = $1) _t WHERE _t."name"::text ILIKE $2 AND _t."status"::text ILIKE $3 ORDER BY _t."amount" DESC LIMIT $4 OFFSET $5'
    );
    expect(built.rowsValues).toEqual(['x', '%foo%', '%open%', 10, 0]);
    expect(built.countSql).toBe(
      'SELECT count(*)::int AS total FROM (SELECT * FROM t WHERE a = $1) _t WHERE _t."name"::text ILIKE $2 AND _t."status"::text ILIKE $3'
    );
    expect(built.countValues).toEqual(['x', '%foo%', '%open%']);
  });
});

describe('data-source-page — Operator-Filter (ADR 0249)', () => {
  it('vergleicht im Typ der Spalte statt als Teilstring', () => {
    const where = buildWhere([], allowed, 1, [
      { field: 'amount', op: 'gte', value: 100 },
      { field: 'status', op: 'ne', value: 'S' },
      { field: 'name', op: 'eq', value: 'Meier' },
    ]);
    expect(where.clause).toBe(
      ' WHERE _t."amount" >= $2 AND _t."status" IS DISTINCT FROM $3 AND _t."name" = $4'
    );
    expect(where.values).toEqual(['100', 'S', 'Meier']);
  });

  it('kennt Bereich, Mengen, Teilstring und Leere', () => {
    const where = buildWhere([], allowed, 0, [
      { field: 'amount', op: 'between', value: [1, 9] },
      { field: 'status', op: 'in', value: ['O', 'M'] },
      { field: 'status', op: 'nin', value: ['S'] },
      { field: 'name', op: 'ilike', value: '%ei%' },
      { field: 'name', op: 'not_null' },
    ]);
    expect(where.clause).toBe(
      ' WHERE _t."amount" BETWEEN $1 AND $2 AND _t."status" = ANY($3) AND NOT (_t."status" = ANY($4))' +
        ' AND _t."name"::text ILIKE $5 AND _t."name" IS NOT NULL'
    );
    expect(where.values).toEqual(['1', '9', ['O', 'M'], ['S'], '%ei%']);
  });

  it('übergeht Felder außerhalb der Whitelist auch hier', () => {
    const where = buildWhere([], allowed, 0, [
      { field: 'secret; DROP TABLE x', op: 'eq', value: 'b' },
      { field: 'unknown', op: 'gt', value: 1 },
    ]);
    expect(where.clause).toBe('');
  });

  it('rechnet Kennzahlen über die mit Operatoren gefilterte Menge', () => {
    const built = buildAggregateSql('SELECT * FROM t', [], {
      allowedFields: [...allowed],
      limit: 10,
      offset: 0,
      where: [{ field: 'status', op: 'ne', value: 'S' }],
      aggregates: [{ field: 'amount', kind: 'sum' }],
    });
    expect(built?.sql).toContain('WHERE _t."status" IS DISTINCT FROM $1');
    expect(built?.values).toEqual(['S']);
  });
});
