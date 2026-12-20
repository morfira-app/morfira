import { describe, it, expect, vi, beforeEach } from 'vitest';

// GUARD against writing T-SQL batches on MSSQL connectors (ADR 0168).
//
// `assertReadOnly` checks the first word and the semicolon. But T-SQL needs no `;`: `SELECT 1 DELETE
// FROM t` is a batch of two statements, and the driver ran all of it — reachable, among others,
// through the MCP read bridge (`apps_query_connector`, scope `connectors:read`). Postgres/MySQL hold
// a READ-ONLY transaction; SQL Server has none. The bolt is therefore a transaction that is
// **always** rolled back, preceded by a keyword check as an early warning.

const mssql = vi.hoisted(() => ({
  log: [] as string[],
  queryResult: { recordset: [{ a: 1 }] } as { recordset?: unknown[] },
  queryError: null as Error | null,
  rollbackError: null as Error | null,
}));

vi.mock('mssql', () => {
  class Transaction {
    async begin() {
      mssql.log.push('begin');
    }
    async commit() {
      mssql.log.push('commit');
    }
    async rollback() {
      mssql.log.push('rollback');
      if (mssql.rollbackError) throw mssql.rollbackError;
    }
  }
  class Request {
    constructor(parent: unknown) {
      mssql.log.push(parent instanceof Transaction ? 'request:tx' : 'request:pool');
    }
    input() {
      return this;
    }
    async query() {
      mssql.log.push('query');
      if (mssql.queryError) throw mssql.queryError;
      return mssql.queryResult;
    }
  }
  class ConnectionPool {
    on() {
      return this;
    }
    async connect() {
      mssql.log.push('connect');
    }
    request() {
      return new Request(this);
    }
  }
  return { default: { ConnectionPool, Transaction, Request } };
});

import { assertTsqlReadOnly, findTsqlWriteKeyword } from '../services/connectors/guards.js';
import { mssqlDriver } from '../services/connectors/drivers/mssql.js';
import type { ConnectorRecord } from '../services/connectors/types.js';

const connector: ConnectorRecord = {
  id: 1,
  appId: 1,
  type: 'mssql',
  config: { host: 'db.example', database: 'beispiel' },
};

describe('MSSQL: T-SQL-Batch ohne Semikolon', () => {
  beforeEach(() => {
    mssql.log = [];
    mssql.queryResult = { recordset: [{ a: 1 }] };
    mssql.queryError = null;
    mssql.rollbackError = null;
  });

  it.each([
    ['SELECT 1 DELETE FROM t', 'DELETE'], // **the finding**
    ['SELECT a INTO kopie FROM t', 'INTO'], // legt eine Tabelle an
    ['SELECT 1 EXEC sp_beispiel', 'EXEC'],
    ['SELECT 1 COMMIT UPDATE t SET a = 1', 'COMMIT'], // would end the protective transaction
    ['WITH x AS (SELECT 1 AS a) DELETE FROM x', 'DELETE'],
    ['SELECT 1DELETE FROM t', 'DELETE'], // number literal ends before the letters
    ['SELECT 1 --x\rDELETE FROM t', 'DELETE'], // `\r` ends the comment
    ["SELECT * FROM OPENROWSET('a', 'b', 'c')", 'OPENROWSET'],
  ])('findet das Schreibwort in %j', (sql, keyword) => {
    expect(findTsqlWriteKeyword(sql)).toBe(keyword);
    expect(() => assertTsqlReadOnly(sql)).toThrow(/Only reading queries/);
  });

  it('schlägt bei Lesen nicht falsch Alarm', () => {
    for (const sql of [
      'SELECT updated_at, deleted, created FROM t',
      'SELECT [delete], "update" FROM t',
      "SELECT * FROM t WHERE a = 'insert into x; exec y'",
      'SELECT 1 -- delete\n',
      'SELECT 1 /* commit */',
      'SELECT @into = a FROM #begin',
    ]) {
      expect(findTsqlWriteKeyword(sql)).toBeNull();
      expect(() => assertTsqlReadOnly(sql)).not.toThrow();
    }
  });

  it('weist den Batch ab, bevor eine Verbindung entsteht', async () => {
    await expect(mssqlDriver.query(connector, 'SELECT 1 DELETE FROM t', [])).rejects.toThrow(
      /Only reading queries/
    );
    expect(mssql.log).toEqual([]);
  });

  it('führt die Abfrage in einer Transaktion aus und rollt sie immer zurück', async () => {
    const rows = await mssqlDriver.query(connector, 'SELECT a FROM t WHERE b = $1', ['x']);
    expect(rows).toEqual([{ a: 1 }]);
    expect(mssql.log.filter((e) => e !== 'connect')).toEqual([
      'begin',
      'request:tx',
      'query',
      'rollback',
    ]);
    expect(mssql.log).not.toContain('commit');
  });

  it('rollt auch bei einem Fehler zurück und meldet den ursprünglichen Fehler', async () => {
    mssql.queryError = new Error('Abfrage gescheitert');
    mssql.rollbackError = new Error('Transaction has been aborted.');
    await expect(mssqlDriver.query(connector, 'SELECT a FROM t', [])).rejects.toThrow(
      'Abfrage gescheitert'
    );
    expect(mssql.log).toContain('rollback');
  });

  it('liefert keine Daten, wenn das Zurückrollen nach Erfolg scheitert', async () => {
    mssql.rollbackError = new Error('Rollback gescheitert');
    await expect(mssqlDriver.query(connector, 'SELECT a FROM t', [])).rejects.toThrow(
      'Rollback gescheitert'
    );
  });
});
