// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import { buildSql } from '../build-sql.js';
import { builderDialect } from '../dialect.js';

const base = (): SqlQueryModel => ({
  from: { table: 'users', alias: 'u' },
  joins: [],
  columns: [],
  filters: [],
  groupBy: [],
  orderBy: [],
});

describe('buildSql', () => {
  it('selects all columns from an aliased table (postgres quoting)', () => {
    const sql = buildSql(base(), builderDialect('postgres'));
    expect(sql).toBe('SELECT *\nFROM "users" "u"');
  });

  it('quotes identifiers per dialect', () => {
    expect(buildSql(base(), builderDialect('mysql'))).toContain('FROM `users` `u`');
    expect(buildSql(base(), builderDialect('mssql'))).toContain('FROM [users] [u]');
  });

  it('schema-qualifies FROM and JOIN tables when a schema is set', () => {
    const model = base();
    model.from = { table: 'application', schema: 'app' };
    model.joins = [
      {
        type: 'inner',
        table: 'application_action',
        schema: 'app',
        on: [{ left: 'application.id', right: 'application_action.app_id' }],
      },
    ];
    const sql = buildSql(model, builderDialect('postgres'));
    expect(sql).toContain('FROM "app"."application"');
    expect(sql).toContain('INNER JOIN "app"."application_action" ON');
    // The column/join qualifier stays the dot-free relation name (not schema-prefixed).
    expect(sql).toContain('application.id = application_action.app_id');
  });

  it('renders columns, aggregates and aliases verbatim', () => {
    const model = base();
    model.columns = [{ expr: 'u.name' }, { expr: 'u.id', aggregate: 'count', alias: 'cnt' }];
    const sql = buildSql(model, builderDialect('postgres'));
    expect(sql).toContain('SELECT u.name, COUNT(u.id) AS cnt');
  });

  it('builds joins with ON conditions', () => {
    const model = base();
    model.joins = [
      { type: 'left', table: 'orders', alias: 'o', on: [{ left: 'o.user_id', right: 'u.id' }] },
    ];
    const sql = buildSql(model, builderDialect('postgres'));
    expect(sql).toContain('LEFT JOIN "orders" "o" ON o.user_id = u.id');
  });

  it('emits WHERE with quoted string values and bare numbers', () => {
    const model = base();
    model.filters = [
      { column: 'u.status', op: '=', value: 'active' },
      { column: 'u.age', op: '>', value: '18' },
      { column: 'u.deleted_at', op: 'is null', value: '' },
    ];
    const sql = buildSql(model, builderDialect('postgres'));
    expect(sql).toContain("WHERE u.status = 'active'");
    expect(sql).toContain('u.age > 18');
    expect(sql).toContain('u.deleted_at IS NULL');
  });

  it('expands IN lists', () => {
    const model = base();
    model.filters = [{ column: 'u.role', op: 'in', value: 'admin, editor' }];
    expect(buildSql(model, builderDialect('postgres'))).toContain("u.role IN ('admin', 'editor')");
  });

  it('uses LIMIT for postgres/mysql and TOP for mssql', () => {
    const model = base();
    model.limit = 10;
    expect(buildSql(model, builderDialect('postgres'))).toMatch(/LIMIT 10$/);
    expect(buildSql(model, builderDialect('mysql'))).toMatch(/LIMIT 10$/);
    const mssql = buildSql(model, builderDialect('mssql'));
    expect(mssql.startsWith('SELECT TOP 10 ')).toBe(true);
    expect(mssql).not.toContain('LIMIT');
  });

  it('renders GROUP BY and ORDER BY', () => {
    const model = base();
    model.groupBy = ['u.status'];
    model.orderBy = [{ column: 'u.name', dir: 'desc' }];
    const sql = buildSql(model, builderDialect('postgres'));
    expect(sql).toContain('GROUP BY u.status');
    expect(sql).toContain('ORDER BY u.name DESC');
  });

  it('escapes single quotes in string values', () => {
    const model = base();
    model.filters = [{ column: 'u.name', op: '=', value: "O'Brien" }];
    expect(buildSql(model, builderDialect('postgres'))).toContain("'O''Brien'");
  });

  it('writes ILIKE only where the dialect has it', () => {
    const model = base();
    model.filters = [{ column: 'u.name', op: 'ilike', value: 'mei%' }];
    expect(buildSql(model, builderDialect('postgres'))).toContain("u.name ILIKE 'mei%'");
    // MySQL/MariaDB and T-SQL have no ILIKE — LIKE is already case-insensitive by collation there.
    expect(buildSql(model, builderDialect('mysql'))).toContain("u.name LIKE 'mei%'");
    expect(buildSql(model, builderDialect('mariadb'))).not.toContain('ILIKE');
    expect(buildSql(model, builderDialect('mssql'))).toContain("u.name LIKE 'mei%'");
  });

  describe('Modell v2 (ADR 0206)', () => {
    it('writes DISTINCT, a criteria tree with parentheses and HAVING', () => {
      const model = base();
      model.distinct = true;
      model.columns = [{ expr: 'u.ort' }, { expr: '*', aggregate: 'count', alias: 'n' }];
      model.where = {
        op: 'and',
        items: [
          { column: 'u.aktiv', op: '=', value: '1' },
          {
            op: 'or',
            items: [
              { column: 'u.ort', op: 'in', value: 'Trier, Köln' },
              { column: 'u.umsatz', op: 'between', value: '10', value2: '20' },
            ],
          },
          { op: 'not', items: [{ column: 'u.name', op: 'not like', value: 'X%' }] },
          { expr: 'UPPER(u.a) = UPPER(u.b)' },
        ],
      };
      model.groupBy = ['u.ort'];
      model.having = { column: 'COUNT(*)', op: '>', value: '2' };
      expect(buildSql(model, builderDialect('postgres'))).toBe(
        'SELECT DISTINCT u.ort, COUNT(*) AS n\nFROM "users" "u"\n' +
          "WHERE u.aktiv = 1\n  AND (u.ort IN ('Trier', 'Köln') OR u.umsatz BETWEEN 10 AND 20)\n" +
          "  AND NOT (u.name NOT LIKE 'X%')\n  AND UPPER(u.a) = UPPER(u.b)\n" +
          'GROUP BY u.ort\nHAVING COUNT(*) > 2'
      );
    });

    it('prefers the tree over the legacy filter list', () => {
      const model = base();
      model.filters = [{ column: 'alt', op: '=', value: '1' }];
      model.where = { column: 'neu', op: '=', value: '2' };
      expect(buildSql(model, builderDialect('postgres'))).toContain('WHERE neu = 2');
      expect(buildSql(model, builderDialect('postgres'))).not.toContain('alt');
    });

    it('writes FULL and CROSS joins (CROSS without ON)', () => {
      const model = base();
      model.joins = [
        { type: 'full', table: 'orders', alias: 'o', on: [{ left: 'u.id', right: 'o.uid' }] },
        { type: 'cross', table: 'monate', on: [] },
      ];
      const sql = buildSql(model, builderDialect('postgres'));
      expect(sql).toContain('FULL JOIN "orders" "o" ON u.id = o.uid');
      expect(sql).toContain('CROSS JOIN "monate"');
      expect(sql).not.toContain('"monate" ON');
    });

    it('pages per dialect: LIMIT/OFFSET, MySQL offset-only, T-SQL OFFSET … FETCH', () => {
      const model = base();
      model.limit = 10;
      model.offset = 20;
      expect(buildSql(model, builderDialect('postgres'))).toMatch(/LIMIT 10\nOFFSET 20$/);
      expect(buildSql(model, builderDialect('mssql'))).toBe(
        'SELECT *\nFROM [users] [u]\nORDER BY (SELECT NULL)\nOFFSET 20 ROWS\nFETCH NEXT 10 ROWS ONLY'
      );
      const onlyOffset = { ...base(), offset: 5 };
      expect(buildSql(onlyOffset, builderDialect('postgres'))).toMatch(/\nOFFSET 5$/);
      expect(buildSql(onlyOffset, builderDialect('mysql'))).toContain(
        'LIMIT 18446744073709551615\nOFFSET 5'
      );
      const onlyTop = { ...base(), limit: 3 };
      expect(buildSql(onlyTop, builderDialect('mssql'))).toBe('SELECT TOP 3 *\nFROM [users] [u]');
    });
  });
});
