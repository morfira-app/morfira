import mysql from 'mysql2/promise';
import { registerDriver } from '../registry.js';
import { connectorPoolKey } from '../guards.js';
import { toPositionalParams } from './sql-placeholders.js';
import type { ConnectorDriver, ConnectorRecord } from '../types.js';

// One pooled connection per connector identity (see postgres driver for the pooling rationale).
const pools = new Map<string, mysql.Pool>();

function getPool(c: ConnectorRecord): mysql.Pool {
  const key = connectorPoolKey(c);
  let p = pools.get(key);
  if (!p) {
    const cfg: mysql.PoolOptions = {
      host: c.config.host,
      database: c.config.database,
      connectionLimit: 5,
      connectTimeout: 5_000,
    };
    if (c.config.port !== undefined) cfg.port = c.config.port;
    if (c.config.user !== undefined) cfg.user = c.config.user;
    if (c.password !== undefined) cfg.password = c.password;
    if (c.config.ssl) {
      // Verify the server cert by default; opt out via sslRejectUnauthorized:false (self-signed).
      cfg.ssl = {
        rejectUnauthorized: c.config.sslRejectUnauthorized !== false,
        ...(c.config.sslCaCert ? { ca: c.config.sslCaCert } : {}),
      };
    }
    p = mysql.createPool(cfg);
    pools.set(key, p);
  }
  return p;
}

const mysqlDriver: ConnectorDriver = {
  async query(connector, sqlText, values) {
    const { text, params } = toPositionalParams(sqlText, values);
    // Read-only by architecture: run inside a READ ONLY transaction (MySQL 5.6+) so the server
    // rejects writes even those the leading-keyword `assertReadOnly` check cannot detect.
    const conn = await getPool(connector).getConnection();
    try {
      await conn.query('START TRANSACTION READ ONLY');
      const [rows] = await conn.query(text, params);
      await conn.query('COMMIT');
      return Array.isArray(rows) ? (rows as unknown[]) : [];
    } catch (err) {
      try {
        await conn.query('ROLLBACK');
      } catch {
        // Rollback failure is secondary — surface the original error.
      }
      throw err;
    } finally {
      conn.release();
    }
  },
};

registerDriver('mysql', mysqlDriver);
// MariaDB speaks the MySQL wire protocol — the same mysql2 driver serves both (no dependency of its
// own). Own enum value only so that SQL dialect/UI list MariaDB as a deliberate choice.
registerDriver('mariadb', mysqlDriver);

export { mysqlDriver };
