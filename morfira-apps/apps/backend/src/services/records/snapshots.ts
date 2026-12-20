import type { PoolClient } from 'pg';
import type { CollectionSchemaInput } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import { getInstanceSetting } from '../instance-settings.js';

/**
 * Safety net (ADR 0232): before any data loss the
 * whole table is stored as a snapshot — **in the caller's transaction**, so that there is no
 * loss without a snapshot. Callers are the DDL service (drop table, lossy
 * structure change, as owner role) and the administration's “Ersetzen” (replace) import (as runtime role):
 * both may write to `app.application_record_snapshot*`, neither has to create a table.
 *
 * Deliberately **not** for runtime paths (action step `import_file`, action queries, O3): there
 * a snapshot per run would be costly, and the trigger-based history covers single changes.
 */

export type SnapshotReason =
  | 'drop'
  | 'replace'
  | 'schema_loss'
  | 'truncate'
  | 'console'
  | 'backup'
  | 'rows_restore';

/** How long a snapshot is kept if nothing is configured. */
export const DEFAULT_SNAPSHOT_KEEP_DAYS = 14;
export const SNAPSHOT_KEEP_DAYS_KEY = 'db_snapshot.keepDays';

type Db = Pick<PoolClient, 'query'>;

/** The configured period in days (1–365); unreadable values fall back to the default. */
export async function snapshotKeepDays(): Promise<number> {
  const raw = await getInstanceSetting(SNAPSHOT_KEEP_DAYS_KEY);
  const n = raw === null ? NaN : Number.parseInt(raw, 10);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : DEFAULT_SNAPSHOT_KEEP_DAYS;
}

export interface SnapshotTarget {
  appId: number;
  collection: string;
  /** Quoted, checked table name (`CollectionTable.ident`). */
  ident: string;
  schema: CollectionSchemaInput;
  reason: SnapshotReason;
  createdBy: string;
}

/**
 * Creates the snapshot and returns its ID along with the row count. An empty table gets
 * one anyway on drop (its schema is then the content), but not on replace — nothing
 * would be lost there.
 */
export async function snapshotTable(
  db: Db,
  target: SnapshotTarget
): Promise<{ id: number; rowCount: number } | null> {
  const count = await db.query<{ n: string }>(`SELECT count(*) AS n FROM ${target.ident}`);
  const rowCount = Number(count.rows[0]?.n ?? 0);
  // An empty table has nothing to lose — an empty snapshot would be noise in the trash.
  if (rowCount === 0 && (target.reason === 'replace' || target.reason === 'console')) return null;
  const keepDays = await snapshotKeepDays();
  const head = await db.query<{ id: string }>(
    `INSERT INTO app.application_record_snapshot
       (app_id, collection, reason, schema, row_count, created_by, expires_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, now() + make_interval(days => $7))
     RETURNING id`,
    [
      target.appId,
      target.collection,
      target.reason,
      JSON.stringify({
        fields: target.schema.fields,
        ...(target.schema.keyField ? { keyField: target.schema.keyField } : {}),
      }),
      rowCount,
      target.createdBy,
      keepDays,
    ]
  );
  const id = Number(head.rows[0]!.id);
  if (rowCount > 0) {
    await db.query(
      `INSERT INTO app.application_record_snapshot_row (snapshot_id, record_key, data)
       SELECT $1, t.record_key, to_jsonb(t) FROM ${target.ident} t`,
      [id]
    );
  }
  return { id, rowCount };
}

export interface SnapshotInfo {
  id: number;
  collection: string;
  reason: SnapshotReason;
  rowCount: number;
  fieldCount: number;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  /** Origin of a snapshot from a backup: its name (ADR 0240). */
  source: string | null;
}

/** Removes expired snapshots (all apps). Returns the number removed. */
export async function purgeExpiredSnapshots(db: Db = pool): Promise<number> {
  const res = await db.query(
    'DELETE FROM app.application_record_snapshot WHERE expires_at < now()'
  );
  const n = res.rowCount ?? 0;
  if (n > 0) logger.info({ removed: n }, 'expired table snapshots removed');
  return n;
}

/** The snapshots of an app, newest first — expired ones are cleaned up along the way. */
export async function listSnapshots(appId: number): Promise<SnapshotInfo[]> {
  await purgeExpiredSnapshots();
  const res = await pool.query<{
    id: string;
    collection: string;
    reason: SnapshotReason;
    row_count: number;
    field_count: number;
    created_by: string | null;
    created_at: Date;
    expires_at: Date;
    source: string | null;
  }>(
    `SELECT id, collection, reason, row_count,
            jsonb_array_length(COALESCE(schema->'fields', '[]'::jsonb)) AS field_count,
            created_by, created_at, expires_at, source
       FROM app.application_record_snapshot
      WHERE app_id = $1
      ORDER BY created_at DESC, id DESC`,
    [appId]
  );
  return res.rows.map((r) => ({
    id: Number(r.id),
    collection: r.collection,
    reason: r.reason,
    rowCount: r.row_count,
    fieldCount: Number(r.field_count),
    createdBy: r.created_by,
    createdAt: r.created_at.toISOString(),
    expiresAt: r.expires_at.toISOString(),
    source: r.source,
  }));
}

export interface StoredSnapshot {
  id: number;
  appId: number;
  collection: string;
  reason: SnapshotReason;
  schema: CollectionSchemaInput;
  rowCount: number;
}

/** A snapshot of the app — 404 if it does not exist (for this app). */
export async function loadSnapshot(db: Db, appId: number, id: number): Promise<StoredSnapshot> {
  const res = await db.query<{
    id: string;
    collection: string;
    reason: SnapshotReason;
    schema: CollectionSchemaInput;
    row_count: number;
  }>(
    `SELECT id, collection, reason, schema, row_count FROM app.application_record_snapshot
      WHERE id = $1 AND app_id = $2 AND expires_at >= now()`,
    [id, appId]
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', `Snapshot ${id} not found`);
  return {
    id: Number(row.id),
    appId,
    collection: row.collection,
    reason: row.reason,
    schema: row.schema,
    rowCount: row.row_count,
  };
}

/** Removes a snapshot of the app. `false` if it did not exist. */
export async function deleteSnapshot(appId: number, id: number): Promise<boolean> {
  const res = await pool.query(
    'DELETE FROM app.application_record_snapshot WHERE id = $1 AND app_id = $2',
    [id, appId]
  );
  return (res.rowCount ?? 0) > 0;
}
