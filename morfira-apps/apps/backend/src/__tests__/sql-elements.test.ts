import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();
const queryReadOnlyMock = vi.fn();
const queryConnectorMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: queryReadOnlyMock,
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/connectors/index.js', () => ({
  queryConnector: queryConnectorMock,
}));

const { introspectSchema } = await import('../services/schema-introspect.js');
const { runDataSourceQuery } = await import('../services/data-source.js');

function ctx(): ContextTree {
  return {
    params: {},
    page: { PAGE_ID: 0, elements: {} },
    user: {},
    app: { APP_ID: 1, APP_NAME: '' },
    flow: {},
    sys: {},
  } as unknown as ContextTree;
}

beforeEach(() => {
  queryMock.mockReset();
  queryReadOnlyMock.mockReset();
  queryConnectorMock.mockReset();
});

describe('introspectSchema', () => {
  const rows = [
    { table_schema: 'public', table_name: 'users', column_name: 'id', data_type: 'integer' },
    { table_schema: 'public', table_name: 'users', column_name: 'name', data_type: 'text' },
    { table_schema: 'public', table_name: 'orders', column_name: 'id', data_type: 'integer' },
  ];

  const fkRows = [
    {
      table_schema: 'public',
      table_name: 'orders',
      column_name: 'user_id',
      ref_schema: 'public',
      ref_table: 'users',
      ref_column: 'id',
    },
  ];

  it('groups information_schema rows into tables with columns (local pool)', async () => {
    // Three queries: columns, foreign keys, views — locally as the app's reader role (ADR 0216).
    queryReadOnlyMock
      .mockResolvedValueOnce({ rows })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const schema = await introspectSchema(1);
    expect(queryReadOnlyMock).toHaveBeenCalledTimes(3);
    expect(queryReadOnlyMock).toHaveBeenCalledWith(expect.any(String), [], 30_000, { appId: 1 });
    // The search table per app (ADR 0213) stays hidden — palette and completion do not show it.
    expect(String(queryReadOnlyMock.mock.calls[0]?.[0])).toContain("table_name <> '_suche'");
    expect(queryMock).not.toHaveBeenCalled();
    expect(queryConnectorMock).not.toHaveBeenCalled();
    expect(schema.tables).toHaveLength(2);
    expect(schema.tables[0]).toEqual({
      schema: 'public',
      name: 'users',
      columns: [
        { name: 'id', dataType: 'integer' },
        { name: 'name', dataType: 'text' },
      ],
    });
    expect(schema.foreignKeys).toEqual([]);
  });

  it('markiert Views (gespeicherte Abfragen, ADR 0219) mit kind: view', async () => {
    queryReadOnlyMock
      .mockResolvedValueOnce({ rows })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ table_schema: 'public', table_name: 'orders' }] });
    const schema = await introspectSchema(1);
    expect(String(queryReadOnlyMock.mock.calls[2]?.[0])).toContain('information_schema.views');
    expect(schema.tables.find((t) => t.name === 'orders')?.kind).toBe('view');
    expect(schema.tables.find((t) => t.name === 'users')?.kind).toBeUndefined();
  });

  it('bleibt ohne Views-Katalog bei Tabellen', async () => {
    queryReadOnlyMock
      .mockResolvedValueOnce({ rows })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('no views catalog'));
    const schema = await introspectSchema(1);
    expect(schema.tables.every((t) => t.kind === undefined)).toBe(true);
  });

  it('maps foreign keys for join suggestions', async () => {
    queryReadOnlyMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: fkRows });
    const schema = await introspectSchema(1);
    expect(schema.foreignKeys).toEqual([
      {
        schema: 'public',
        table: 'orders',
        column: 'user_id',
        refSchema: 'public',
        refTable: 'users',
        refColumn: 'id',
      },
    ]);
  });

  it('degrades to no foreign keys when FK introspection fails (e.g. unsupported dialect)', async () => {
    queryReadOnlyMock
      .mockResolvedValueOnce({ rows })
      .mockRejectedValueOnce(new Error('no FK views'));
    const schema = await introspectSchema(1);
    expect(schema.tables).toHaveLength(2); // table list still loads
    expect(schema.foreignKeys).toEqual([]);
  });

  it('routes to the connector when a connectorId is given', async () => {
    queryConnectorMock.mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
    await introspectSchema(1, 7);
    expect(queryConnectorMock).toHaveBeenCalledWith(
      1,
      7,
      expect.stringContaining('information_schema.columns'),
      []
    );
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe('runDataSourceQuery enforceReadOnly', () => {
  it('rejects a non-SELECT query before it runs', async () => {
    await expect(
      runDataSourceQuery({ type: 'sql', query: 'DELETE FROM users' }, ctx(), false, false, true)
    ).rejects.toThrow();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('runs a SELECT against the local pool inside a READ ONLY transaction', async () => {
    queryReadOnlyMock.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });
    const res = await runDataSourceQuery(
      { type: 'sql', query: 'SELECT id FROM users' },
      ctx(),
      false,
      false,
      true
    );
    expect(res.rows).toEqual([{ id: 1 }]);
    // enforceReadOnly must route through queryReadOnly, never the plain (writable) pool.query.
    expect(queryReadOnlyMock).toHaveBeenCalledTimes(1);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
