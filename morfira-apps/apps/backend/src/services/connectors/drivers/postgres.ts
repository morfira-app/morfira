import pg from 'pg';
import { registerDriver } from '../registry.js';
import { connectorPoolKey } from '../guards.js';
import type { ConnectorDriver, ConnectorRecord } from '../types.js';

const { Pool } = pg;

// One pooled connection per connector identity (keyed by id + connection params). Edits that
// change host/port/database/user produce a fresh pool; the old one lingers until process exit.
const pools = new Map<string, pg.Pool>();

function getPool(c: ConnectorRecord): pg.Pool {
  const key = connectorPoolKey(c);
  let p = pools.get(key);
  if (!p) {
    const cfg: pg.PoolConfig = {
      host: c.config.host,
      database: c.config.database,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 30_000,
    };
    if (c.config.port !== undefined) cfg.port = c.config.port;
    if (c.config.user !== undefined) cfg.user = c.config.user;
    if (c.password !== undefined) cfg.password = c.password;
    if (c.config.ssl) {
      // Verify the server certificate by default; `sslRejectUnauthorized: false` is an explicit
      // opt-out for self-signed setups. Private CAs go through `sslCaCert` (PEM) instead.
      cfg.ssl = {
        rejectUnauthorized: c.config.sslRejectUnauthorized !== false,
        ...(c.config.sslCaCert ? { ca: c.config.sslCaCert } : {}),
      };
    }
    p = new Pool(cfg);
    p.on('error', (err) => console.error(`Connector ${c.id} pool error:`, err));
    pools.set(key, p);
  }
  return p;
}

const postgresDriver: ConnectorDriver = {
  async query(connector, sqlText, values) {
    // Connectors are read-only by architecture. Run inside a READ ONLY transaction so the
    // remote Postgres rejects any data-modifying statement — including data-modifying CTEs
    // that the leading-keyword `assertReadOnly` check cannot detect.
    const client = await getPool(connector).connect();
    try {
      await client.query('BEGIN TRANSACTION READ ONLY');
      const result = await client.query(sqlText, values);
      await client.query('COMMIT');
      return result.rows;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Rollback failure is secondary — surface the original error.
      }
      throw err;
    } finally {
      client.release();
    }
  },
};

registerDriver('postgres', postgresDriver);
// Postgres-wire-compatible databases share the postgres driver (same wire protocol,
// $n placeholders, ~Postgres dialect) — as mariadb shares the mysql driver. No new dependency.
registerDriver('cockroachdb', postgresDriver);
registerDriver('redshift', postgresDriver);
registerDriver('yugabytedb', postgresDriver);
registerDriver('timescaledb', postgresDriver);

export { postgresDriver };
