import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { audit } from './audit-service.js';

/**
 * State of the database (ADR 0239).
 *
 * **Per table** (app view): size, rows (statistics estimate), last maintenance (VACUUM/ANALYZE)
 * and index usage — these are catalog and statistics views that every role may read
 * for its tables; this needs no special permissions.
 *
 * **Instance** (operations): running queries, locks, connections — only
 * `pg_read_all_stats` sees these. The runtime does NOT get that, but calls the functions in the schema
 * `monitor` (scripts/db/rollen.sql, spike V6): query text without values, only this database,
 * canceling only for platform queries. If the schema is missing (an instance without separate roles or
 * without `scripts/db-ueberwachung.sh`), the response says so instead of failing.
 */

export interface IndexHealth {
  name: string;
  columns: string[];
  sizeBytes: number;
  scans: number;
  primary: boolean;
  unique: boolean;
}

export interface TableHealth {
  collection: string;
  sizeBytes: number;
  /** Estimate from the statistics (`n_live_tup`) — without counting the whole table. */
  rows: number;
  lastVacuum: string | null;
  lastAnalyze: string | null;
  seqScans: number;
  indexScans: number;
  indexes: IndexHealth[];
}

export async function tableHealth(appId: number): Promise<TableHealth[]> {
  const app = await pool.query<{ db_schema: string | null }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const schema = app.rows[0]?.db_schema;
  if (!schema) throw new AppError(404, 'NOT_FOUND', 'App not found');
  const tables = await pool.query<{
    collection: string;
    size: string;
    rows: string;
    last_vacuum: string | null;
    last_analyze: string | null;
    seq_scan: string;
    idx_scan: string;
  }>(
    `SELECT c.relname AS collection, pg_total_relation_size(c.oid) AS size,
            coalesce(s.n_live_tup, 0) AS rows,
            greatest(s.last_vacuum, s.last_autovacuum) AS last_vacuum,
            greatest(s.last_analyze, s.last_autoanalyze) AS last_analyze,
            coalesce(s.seq_scan, 0) AS seq_scan, coalesce(s.idx_scan, 0) AS idx_scan
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
      WHERE n.nspname = $1 AND c.relkind = 'r' AND c.relname <> '_suche'
      ORDER BY c.relname`,
    [schema]
  );
  const indexes = await pool.query<{
    collection: string;
    name: string;
    size: string;
    scans: string;
    columns: string[] | null;
    primary: boolean;
    unique: boolean;
  }>(
    `SELECT t.relname AS collection, i.relname AS name, pg_relation_size(i.oid) AS size,
            coalesce(st.idx_scan, 0) AS scans,
            ARRAY(SELECT a.attname::text FROM unnest(x.indkey) WITH ORDINALITY k(attnum, n)
                    JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum
                   ORDER BY k.n) AS columns,
            x.indisprimary AS primary, x.indisunique AS unique
       FROM pg_index x
       JOIN pg_class i ON i.oid = x.indexrelid
       JOIN pg_class t ON t.oid = x.indrelid
       JOIN pg_namespace n ON n.oid = t.relnamespace
       LEFT JOIN pg_stat_user_indexes st ON st.indexrelid = x.indexrelid
      WHERE n.nspname = $1 AND t.relname <> '_suche'
      ORDER BY t.relname, i.relname`,
    [schema]
  );
  return tables.rows.map((t) => ({
    collection: t.collection,
    sizeBytes: Number(t.size),
    rows: Number(t.rows),
    lastVacuum: t.last_vacuum,
    lastAnalyze: t.last_analyze,
    seqScans: Number(t.seq_scan),
    indexScans: Number(t.idx_scan),
    indexes: indexes.rows
      .filter((i) => i.collection === t.collection)
      .map((i) => ({
        name: i.name,
        columns: i.columns ?? [],
        sizeBytes: Number(i.size),
        scans: Number(i.scans),
        primary: i.primary,
        unique: i.unique,
      })),
  }));
}

export interface InstanceHealth {
  /** `false`: monitoring is not set up on this instance. */
  available: boolean;
  activity: Array<{
    pid: number;
    rolle: string;
    zustand: string | null;
    seit: string | null;
    wartet_auf: string | null;
    abfrage: string | null;
    abbrechbar: boolean;
  }>;
  locks: Array<{
    pid: number;
    rolle: string;
    abfrage: string | null;
    seit: string | null;
    tabelle: string | null;
    blockiert_von: number;
    blockiert_rolle: string;
    blockiert_abfrage: string | null;
  }>;
  connections: Array<{ rolle: string; anzahl: number; aktiv: number }>;
  maxConnections: number;
  /** Maximum number of connections per app role (APP_DB_ROLE_CONNECTIONS), if set. */
  roleConnectionLimit: number | null;
}

const OWN_QUERY = /^SELECT \* FROM monitor\.(aktivitaet|sperren|verbindungen)\(\)$/;

async function monitorAvailable(): Promise<boolean> {
  const res = await pool
    .query<{ ok: boolean }>(
      `SELECT to_regnamespace('monitor') IS NOT NULL
        AND has_function_privilege('monitor.aktivitaet()', 'EXECUTE') AS ok`
    )
    .catch(() => ({ rows: [{ ok: false }] }));
  return res.rows[0]?.ok === true;
}

export async function instanceHealth(): Promise<InstanceHealth> {
  const max = await pool.query<{ n: string }>("SELECT current_setting('max_connections') AS n");
  const limit = config.appDbRoleConnections;
  const base = {
    maxConnections: Number(max.rows[0]?.n ?? 0),
    roleConnectionLimit: limit > 0 ? limit : null,
  };
  if (!(await monitorAvailable())) {
    return { available: false, activity: [], locks: [], connections: [], ...base };
  }
  const [activity, locks, connections] = await Promise.all([
    pool.query<InstanceHealth['activity'][number]>('SELECT * FROM monitor.aktivitaet()'),
    pool.query<InstanceHealth['locks'][number]>('SELECT * FROM monitor.sperren()'),
    pool.query<InstanceHealth['connections'][number]>('SELECT * FROM monitor.verbindungen()'),
  ]);
  return {
    available: true,
    // This view's own queries run in parallel on other connections — showing them
    // (including "Abbrechen" (cancel)) would only confuse.
    activity: activity.rows.filter((a) => !OWN_QUERY.test(a.abfrage ?? '')),
    locks: locks.rows,
    connections: connections.rows,
    ...base,
  };
}

/** Cancels a running query — only one of the platform roles (the function checks it). */
export async function cancelQuery(pid: number, username: string): Promise<boolean> {
  if (!(await monitorAvailable())) {
    throw new AppError(409, 'CONFLICT', 'Database monitoring is not set up on this instance');
  }
  const res = await pool.query<{ ok: boolean }>('SELECT monitor.abbrechen($1) AS ok', [pid]);
  const ok = res.rows[0]?.ok === true;
  await audit({
    appId: null,
    username,
    action: 'cancel',
    objectType: 'db_query',
    objectId: String(pid),
    after: { cancelled: ok },
  });
  return ok;
}
