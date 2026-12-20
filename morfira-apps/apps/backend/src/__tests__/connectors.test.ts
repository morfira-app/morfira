import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ConnectorDriver } from '../services/connectors/types.js';

const queryMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { assertReadOnly } = await import('../services/connectors/guards.js');
const { registerDriver, getDriver } = await import('../services/connectors/registry.js');
const { queryConnector } = await import('../services/connectors/service.js');

describe('assertReadOnly', () => {
  it('allows SELECT and WITH (any case / leading whitespace + comments)', () => {
    expect(() => assertReadOnly('SELECT 1')).not.toThrow();
    expect(() => assertReadOnly('  \n select * from t')).not.toThrow();
    expect(() =>
      assertReadOnly('-- a comment\nWITH x AS (SELECT 1) SELECT * FROM x')
    ).not.toThrow();
    expect(() => assertReadOnly('/* c */ select 1')).not.toThrow();
  });

  it('rejects writes and DDL', () => {
    expect(() => assertReadOnly('INSERT INTO t VALUES (1)')).toThrow();
    expect(() => assertReadOnly('UPDATE t SET a = 1')).toThrow();
    expect(() => assertReadOnly('DELETE FROM t')).toThrow();
    expect(() => assertReadOnly('DROP TABLE t')).toThrow();
  });
});

describe('driver registry', () => {
  it('registers and resolves a driver by type', () => {
    const driver: ConnectorDriver = { query: vi.fn() };
    registerDriver('mysql', driver);
    expect(getDriver('mysql')).toBe(driver);
  });

  it('ships a postgres driver out of the box', async () => {
    await import('../services/connectors/service.js'); // triggers driver registration
    expect(getDriver('postgres')).toBeDefined();
  });

  it('serves mariadb via the shared mysql-wire driver', async () => {
    await import('../services/connectors/service.js'); // triggers driver registration
    // MariaDB reuses the mysql2 driver (same wire protocol). Compare against the exported instance
    // rather than getDriver('mysql') — an earlier test overwrites the 'mysql' key with a mock.
    const { mysqlDriver } = await import('../services/connectors/drivers/mysql.js');
    expect(getDriver('mariadb')).toBe(mysqlDriver);
  });

  it('serves Postgres-wire DBs (cockroachdb/redshift/yugabytedb/timescaledb) via the postgres driver', async () => {
    await import('../services/connectors/service.js'); // triggers driver registration
    const { postgresDriver } = await import('../services/connectors/drivers/postgres.js');
    for (const t of ['cockroachdb', 'redshift', 'yugabytedb', 'timescaledb'] as const) {
      expect(getDriver(t)).toBe(postgresDriver);
    }
  });
});

describe('queryConnector', () => {
  beforeEach(() => queryMock.mockReset());

  it('loads the connector, resolves the password via the secrets provider and calls the driver', async () => {
    process.env['APP_SECRET_PW_KEY'] = 'pw123';
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          app_id: 1,
          type: 'postgres',
          config: { host: 'h', database: 'd', user: 'u' },
          secret_ref: 'APP_SECRET_PW_KEY',
        },
      ],
    });
    const driverQuery = vi.fn().mockResolvedValue([{ n: 1 }]);
    registerDriver('postgres', { query: driverQuery });

    const rows = await queryConnector(1, 5, 'SELECT 1', []);

    expect(rows).toEqual([{ n: 1 }]);
    const [connector, sql, values] = driverQuery.mock.calls[0]!;
    expect(connector.password).toBe('pw123');
    expect(sql).toBe('SELECT 1');
    expect(values).toEqual([]);
    delete process.env['APP_SECRET_PW_KEY'];
  });

  it('rejects non-read queries before touching the DB', async () => {
    await expect(queryConnector(1, 5, 'DELETE FROM t', [])).rejects.toThrow();
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('throws when the connector does not exist', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    await expect(queryConnector(1, 999, 'SELECT 1', [])).rejects.toThrow();
  });

  it('throws for an unregistered connector type', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 6,
          app_id: 1,
          type: 'oracle',
          config: { host: 'h', database: 'd' },
          secret_ref: null,
        },
      ],
    });
    await expect(queryConnector(1, 6, 'SELECT 1', [])).rejects.toThrow();
  });
});
