// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { SqlQueryModel } from '@morfira/zod-schemas';
import {
  tableRefKey,
  parseQualified,
  modelTables,
  addTableToModel,
  removeTableFromModel,
  toggleColumn,
  selectedColumns,
  addJoinCondition,
  joinEdges,
  removeJoinCondition,
  setLayout,
  autoJoinFromForeignKeys,
  encodeTableDnd,
  decodeTableDnd,
} from '../sql-canvas-model.js';
import type { SchemaForeignKey } from '../use-schema.js';

const empty = (): SqlQueryModel => ({
  from: { table: '' },
  joins: [],
  columns: [],
  filters: [],
  groupBy: [],
  orderBy: [],
});

describe('tableRefKey / parseQualified', () => {
  it('prefers alias over table name', () => {
    expect(tableRefKey('users', 'u')).toBe('u');
    expect(tableRefKey('users')).toBe('users');
    expect(tableRefKey('users', '  ')).toBe('users');
  });

  it('splits qualified expressions only', () => {
    expect(parseQualified('u.id')).toEqual({ ref: 'u', col: 'id' });
    expect(parseQualified('id')).toBeNull();
    expect(parseQualified('.id')).toBeNull();
    expect(parseQualified('u.')).toBeNull();
  });
});

describe('addTableToModel', () => {
  it('sets FROM when empty, then appends JOINs', () => {
    const m1 = addTableToModel(empty(), 'users');
    expect(m1.from.table).toBe('users');
    expect(m1.joins).toHaveLength(0);

    const m2 = addTableToModel(m1, 'orders');
    expect(m2.from.table).toBe('users');
    expect(m2.joins).toHaveLength(1);
    expect(m2.joins[0]).toMatchObject({ type: 'inner', table: 'orders' });
    // Placeholder condition keeps the JOIN shape consistent with the form builder.
    expect(m2.joins[0]?.on).toEqual([{ left: '', right: '' }]);
  });

  it('stores the schema for cross-schema sources', () => {
    const m = addTableToModel(empty(), 'application', 'app');
    expect(m.from).toEqual({ table: 'application', schema: 'app' });
  });

  it('auto-aliases a same-named table from a different schema to keep the ref unambiguous', () => {
    let m = addTableToModel(empty(), 'config', 'app');
    m = addTableToModel(m, 'config', 'core');
    expect(m.from).toEqual({ table: 'config', schema: 'app' });
    expect(m.joins[0]).toMatchObject({ table: 'config', schema: 'core', alias: 'config2' });
    // The dot-free refs are now distinct: 'config' and 'config2'.
    expect(modelTables(m).map((t) => t.ref)).toEqual(['config', 'config2']);
  });
});

describe('table DnD payload', () => {
  it('round-trips table + schema and rejects malformed input', () => {
    expect(decodeTableDnd(encodeTableDnd({ table: 'application', schema: 'app' }))).toEqual({
      table: 'application',
      schema: 'app',
    });
    expect(decodeTableDnd(encodeTableDnd({ table: 'foo' }))).toEqual({ table: 'foo' });
    expect(decodeTableDnd('not json')).toBeNull();
    expect(decodeTableDnd('{"schema":"app"}')).toBeNull();
  });
});

describe('modelTables', () => {
  it('lists FROM then joins with ref/kind/joinIndex', () => {
    const m: SqlQueryModel = {
      ...empty(),
      from: { table: 'users', alias: 'u' },
      joins: [
        { type: 'left', table: 'orders', alias: 'o', on: [{ left: 'u.id', right: 'o.uid' }] },
      ],
    };
    expect(modelTables(m)).toEqual([
      { ref: 'u', table: 'users', alias: 'u', kind: 'from' },
      { ref: 'o', table: 'orders', alias: 'o', kind: 'join', joinIndex: 0 },
    ]);
  });

  it('carries the schema through when present', () => {
    const m: SqlQueryModel = { ...empty(), from: { table: 'application', schema: 'app' } };
    expect(modelTables(m)).toEqual([
      { ref: 'application', table: 'application', schema: 'app', kind: 'from' },
    ]);
  });
});

describe('removeTableFromModel', () => {
  it('clears FROM and drops a JOIN, plus the layout entry', () => {
    let m: SqlQueryModel = {
      ...empty(),
      from: { table: 'users', alias: 'u' },
      joins: [
        { type: 'inner', table: 'orders', alias: 'o', on: [{ left: 'u.id', right: 'o.uid' }] },
      ],
      layout: { u: { x: 0, y: 0 }, o: { x: 200, y: 0 } },
    };
    m = removeTableFromModel(m, 'o');
    expect(m.joins).toHaveLength(0);
    expect(m.layout).toEqual({ u: { x: 0, y: 0 } });

    m = removeTableFromModel(m, 'u');
    expect(m.from.table).toBe('');
    expect(m.layout).toBeUndefined();
  });
});

describe('toggleColumn / selectedColumns', () => {
  it('adds and removes ref.col from the SELECT list', () => {
    let m = addTableToModel(empty(), 'users');
    m = toggleColumn(m, 'users', 'id');
    expect(m.columns).toEqual([{ expr: 'users.id' }]);
    expect(selectedColumns(m, 'users')).toEqual(new Set(['id']));

    m = toggleColumn(m, 'users', 'id');
    expect(m.columns).toHaveLength(0);
    expect(selectedColumns(m, 'users')).toEqual(new Set());
  });

  it('ignores aggregate columns when matching', () => {
    const m: SqlQueryModel = {
      ...empty(),
      from: { table: 'users' },
      columns: [{ expr: 'users.id', aggregate: 'count' }],
    };
    expect(selectedColumns(m, 'users')).toEqual(new Set());
    // Toggling adds a plain column alongside the aggregate one.
    expect(toggleColumn(m, 'users', 'id').columns).toHaveLength(2);
  });
});

describe('addJoinCondition', () => {
  it('fills the placeholder on the join entry (FROM=left, join=right)', () => {
    let m = addTableToModel(empty(), 'users'); // from
    m = addTableToModel(m, 'orders'); // join[0], placeholder
    m = addJoinCondition(m, 'users', 'id', 'orders', 'uid');
    expect(m.joins[0]?.on).toEqual([{ left: 'users.id', right: 'orders.uid' }]);
  });

  it('appends when no placeholder is free and orients regardless of drag direction', () => {
    let m = addTableToModel(empty(), 'users');
    m = addTableToModel(m, 'orders');
    m = addJoinCondition(m, 'users', 'id', 'orders', 'uid');
    // Drag drawn from the join table to the from table — still left=from, right=join.
    m = addJoinCondition(m, 'orders', 'code', 'users', 'code');
    expect(m.joins[0]?.on).toEqual([
      { left: 'users.id', right: 'orders.uid' },
      { left: 'users.code', right: 'orders.code' },
    ]);
  });

  it('ignores self-joins onto the same ref', () => {
    let m = addTableToModel(empty(), 'users');
    m = addTableToModel(m, 'orders');
    expect(addJoinCondition(m, 'users', 'id', 'users', 'id')).toBe(m);
  });
});

describe('joinEdges / removeJoinCondition', () => {
  it('lists drawable edges and restores a placeholder on removal', () => {
    let m = addTableToModel(empty(), 'users');
    m = addTableToModel(m, 'orders');
    m = addJoinCondition(m, 'users', 'id', 'orders', 'uid');

    const edges = joinEdges(m);
    expect(edges).toEqual([
      {
        joinIndex: 0,
        condIndex: 0,
        sourceRef: 'users',
        sourceCol: 'id',
        targetRef: 'orders',
        targetCol: 'uid',
      },
    ]);

    m = removeJoinCondition(m, 0, 0);
    expect(m.joins[0]?.on).toEqual([{ left: '', right: '' }]);
    expect(joinEdges(m)).toHaveLength(0);
  });
});

describe('setLayout', () => {
  it('stores a position under the table ref', () => {
    const m = setLayout(addTableToModel(empty(), 'users'), 'users', { x: 10, y: 20 });
    expect(m.layout).toEqual({ users: { x: 10, y: 20 } });
  });
});

describe('autoJoinFromForeignKeys', () => {
  const fk = (
    table: string,
    column: string,
    refTable: string,
    refColumn: string,
    schema = 'public',
    refSchema = 'public'
  ): SchemaForeignKey => ({ schema, table, column, refSchema, refTable, refColumn });

  it('fills a placeholder join when the join table references the from table', () => {
    let m = addTableToModel(empty(), 'users');
    m = addTableToModel(m, 'orders');
    const r = autoJoinFromForeignKeys(m, 'orders', [fk('orders', 'user_id', 'users', 'id')]);
    expect(r.joins[0]?.on).toEqual([{ left: 'users.id', right: 'orders.user_id' }]);
  });

  it('fills from an FK in the other direction (from table references the join), join stays right', () => {
    let m = addTableToModel(empty(), 'orders');
    m = addTableToModel(m, 'users');
    const r = autoJoinFromForeignKeys(m, 'users', [fk('orders', 'user_id', 'users', 'id')]);
    expect(r.joins[0]?.on).toEqual([{ left: 'orders.user_id', right: 'users.id' }]);
  });

  it('leaves the placeholder unchanged when no FK links the tables', () => {
    let m = addTableToModel(empty(), 'users');
    m = addTableToModel(m, 'products');
    const r = autoJoinFromForeignKeys(m, 'products', [fk('orders', 'user_id', 'users', 'id')]);
    expect(r).toBe(m);
  });

  it('respects the schema when tables are schema-qualified (no cross-schema false match)', () => {
    let m = addTableToModel(empty(), 'application', 'app');
    m = addTableToModel(m, 'config', 'core');
    // FK declares app.config — must not match the core.config that is actually on the canvas.
    const r = autoJoinFromForeignKeys(m, 'config', [
      fk('config', 'app_id', 'application', 'id', 'app', 'app'),
    ]);
    expect(r).toBe(m);
  });

  it('does not overwrite an already-filled join', () => {
    let m = addTableToModel(empty(), 'users');
    m = addTableToModel(m, 'orders');
    m = addJoinCondition(m, 'users', 'id', 'orders', 'manual_uid');
    const r = autoJoinFromForeignKeys(m, 'orders', [fk('orders', 'user_id', 'users', 'id')]);
    expect(r).toBe(m);
  });
});
