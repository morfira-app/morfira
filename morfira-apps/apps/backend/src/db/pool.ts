import pg from 'pg';

import { config } from '../config.js';
import { logger } from '../logger.js';
import { appRolesEnabled, connectAppRole } from './app-pools.js';
import { installRowScope, withRowScope } from './row-scope.js';
import { ORTSZEIT_SETZEN_SQL } from '../services/records/locale-coerce.js';

const { Pool, escapeIdentifier } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 30_000, // S-6: query timeout
});

pool.on('error', (err) => {
  console.error('Unexpected DB pool error:', err);
});

// Row rules (ADR 0625): every connection of the runtime tells the database who is asking.
installRowScope(pool);

/**
 * Pool for **authored** SQL (ADR 0207): SQL data sources, their paging, workflow `query`, the
 * build agent and the test runs read as `app_reader` — a role that may only read, sees no `core`,
 * no secret tables and no server functions (spike DB roles V4). The
 * READ-ONLY transaction below forbids writing, the role everything else. Without
 * `READ_DATABASE_URL` (installation before the separation) it is the same pool.
 */
export const readPool =
  config.readDatabaseUrl && config.readDatabaseUrl !== config.databaseUrl
    ? new Pool({
        connectionString: config.readDatabaseUrl,
        max: 10,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 5_000,
        statement_timeout: 30_000,
      })
    : pool;

if (readPool !== pool) {
  readPool.on('error', (err) => {
    logger.error({ err }, 'Unexpected DB read-pool error');
  });
  installRowScope(readPool);
}

/**
 * Pool for structure changes at runtime (ADR 0210) — as `app_owner`, small, only for
 * `services/app-schema.ts` (guard: `app-schema.test.ts` checks that nobody else takes it).
 * Without `DDL_DATABASE_URL` (installation before the separation) the same pool.
 */
export const ddlPool =
  config.ddlDatabaseUrl && config.ddlDatabaseUrl !== config.databaseUrl
    ? new Pool({
        connectionString: config.ddlDatabaseUrl,
        max: 2,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 5_000,
        statement_timeout: 30_000,
      })
    : pool;

if (ddlPool !== pool) {
  ddlPool.on('error', (err) => {
    logger.error({ err }, 'Unexpected DB ddl-pool error');
  });
}

export interface ReadOnlyResult {
  rows: Record<string, unknown>[];
  rowCount: number;
}

/**
 * An app's database schema, briefly remembered. It changes only by renaming the app
 * (ADR 0269) — that forgets the remembered name via `forgetAppSchema`.
 */
const schemaCache = new Map<number, { schema: string | null; bis: number }>();

export function forgetAppSchema(appId: number): void {
  schemaCache.delete(appId);
}

export async function schemaOfApp(appId: number): Promise<string | null> {
  const gemerkt = schemaCache.get(appId);
  if (gemerkt && gemerkt.bis > Date.now()) return gemerkt.schema;
  const res = await pool.query<{ db_schema: string }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const schema = res.rows[0]?.db_schema ?? null;
  schemaCache.set(appId, { schema, bis: Date.now() + 60_000 });
  return schema;
}

/**
 * The connection through which authored SQL of **this app** reads (ADR 0216): its role `<schema>__lesen`,
 * if per-app roles are switched on and the app exists — otherwise `readPool` (`app_reader`,
 * platform view without an app, or installation before the changeover).
 *
 * `schema` is the app's schema as soon as there is one — **even without per-app roles** (ADR 0497, D2):
 * the caller uses it to set the search path `<schema>, public`. Without it `app_reader` read with its own
 * search path (`app, public`), and every query that does not name its schema — which is how the assistant
 * writes, which is how the gallery templates are delivered —, failed in check environments with
 * `relation … does not exist`.
 * The boundary stays as it was: without roles `app_reader` reads, with roles the app's role.
 */
export async function connectReader(
  appId: number | null | undefined
): Promise<{ client: pg.PoolClient; schema: string | null }> {
  const schema = appId && appId > 0 ? await schemaOfApp(appId) : null;
  if (schema && appRolesEnabled()) {
    return { client: withRowScope(await connectAppRole(schema, 'lesen')), schema };
  }
  return { client: await readPool.connect(), schema };
}

/** The search path with which an app's authored SQL finds its tables without a schema (ADR 0216/0497). */
export function appSuchpfad(schema: string): string {
  return `${escapeIdentifier(schema)}, public`;
}

/**
 * A connection as `<schema>__schreiben` for authored SQL in action steps (ADR 0218) —
 * `null` if per-app roles are off (then it runs as before on the run connection).
 */
export async function connectAppWriter(appId: number): Promise<pg.PoolClient | null> {
  if (!appRolesEnabled() || !(appId > 0)) return null;
  const schema = await schemaOfApp(appId);
  if (!schema) return null;
  return withRowScope(await connectAppRole(schema, 'schreiben'));
}

/**
 * Runs a query inside a `READ ONLY` transaction. PostgreSQL rejects **any** data-modifying
 * statement at execution time — including data-modifying CTEs (`WITH x AS (DELETE …) SELECT …`)
 * that a leading-keyword check like `assertReadOnly` cannot catch. The transaction forbids writing;
 * **the role** forbids everything else (ADR 0207/0216): with `appId` the query runs as the app's own
 * read role, sees only its schema (plus granted ones) and resolves unqualified names there
 * (`search_path = <schema>, public`); without it as `app_reader`.
 */
export async function queryReadOnly(
  text: string,
  values: unknown[] = [],
  timeoutMs = 30_000,
  opts: { appId?: number | null } = {}
): Promise<ReadOnlyResult> {
  const { client, schema } = await connectReader(opts.appId);
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${Number(timeoutMs)}`);
    // `current_date` and `::date` mean the day here, not the one in UTC (ADR 0408).
    await client.query(ORTSZEIT_SETZEN_SQL);
    if (schema) await client.query(`SET LOCAL search_path = ${appSuchpfad(schema)}`);
    const result = await client.query(text, values);
    await client.query('COMMIT');
    return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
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
}

export async function checkDbConnection(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
