import sql from 'mssql';
import { registerDriver } from '../registry.js';
import { assertTsqlReadOnly, connectorPoolKey } from '../guards.js';
import { toNamedParams } from './sql-placeholders.js';
import type { ConnectorDriver, ConnectorRecord } from '../types.js';

// Cache the connect() promise (not the pool) so concurrent first-queries share one pool.
const pools = new Map<string, Promise<sql.ConnectionPool>>();

async function createPool(c: ConnectorRecord): Promise<sql.ConnectionPool> {
  const cfg: sql.config = {
    server: c.config.host,
    database: c.config.database,
    user: c.config.user ?? '',
    password: c.password ?? '',
    pool: { max: 5, idleTimeoutMillis: 30_000 },
    connectionTimeout: 5_000,
    requestTimeout: 30_000,
    options: {
      // encrypt only when ssl is enabled; trust self-signed only on the explicit opt-out.
      encrypt: c.config.ssl === true,
      trustServerCertificate: c.config.ssl ? c.config.sslRejectUnauthorized === false : true,
    },
  };
  if (c.config.port !== undefined) cfg.port = c.config.port;
  const created = new sql.ConnectionPool(cfg);
  created.on('error', (err) => console.error(`Connector ${c.id} pool error:`, err));
  await created.connect();
  return created;
}

function getPool(c: ConnectorRecord): Promise<sql.ConnectionPool> {
  const key = connectorPoolKey(c);
  let p = pools.get(key);
  if (!p) {
    p = createPool(c).catch((err) => {
      pools.delete(key); // allow a later retry after a failed connect
      throw err;
    });
    pools.set(key, p);
  }
  return p;
}

const mssqlDriver: ConnectorDriver = {
  async query(connector, sqlText, values) {
    // SQL Server has no per-transaction READ-ONLY mode like Postgres/MySQL, and T-SQL needs no `;`
    // between two statements — `SELECT 1 DELETE FROM t` is a batch that the server executes
    // entirely (ADR 0168). Hence two latches:
    //  1. `assertTsqlReadOnly` — early warning with an understandable refusal, before the connection is made;
    //     it mainly keeps out `COMMIT`/`ROLLBACK`/`EXEC`, which could defeat latch 2.
    //  2. Every query runs in a transaction that is **always** rolled back — even on
    //     success. What slips through latch 1 (also `SELECT … INTO`, which creates a table; DDL
    //     is transactional in SQL Server) is undone this way. A read-only login at the
    //     operator remains the recommendation (ADR 0021).
    assertTsqlReadOnly(sqlText);
    const poolConn = await getPool(connector);
    const tx = new sql.Transaction(poolConn);
    await tx.begin();
    let rows: unknown[];
    try {
      const request = new sql.Request(tx);
      values.forEach((v, i) => request.input(`p${i + 1}`, v));
      const result = await request.query(toNamedParams(sqlText));
      rows = result.recordset ?? [];
    } catch (err) {
      try {
        await tx.rollback();
      } catch {
        // If the server already aborted the transaction itself (XACT_ABORT), `rollback` reports
        // EABORT — secondary, the original error is the message.
      }
      throw err;
    }
    // On success do **not** swallow: if the rollback fails, it is not proven that nothing was
    // written — better an error than data with a silent side effect.
    await tx.rollback();
    return rows;
  },
};

registerDriver('mssql', mssqlDriver);

export { mssqlDriver };
