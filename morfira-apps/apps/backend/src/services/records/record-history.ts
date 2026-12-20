import type { Pool, PoolClient } from 'pg';
import { istKiEintrag } from './ki-herkunft.js';
import { pool } from '../../db/pool.js';
import { anyProtectedSchema, isProtectedSchema } from '../../db/row-scope.js';
import { resolveCollectionTable } from './collection-table.js';

/**
 * Record history (A3): traceability for app-owned user data (ADR 0030). Per write operation
 * a snapshot of the data AFTER the change is stored together with author/timestamp. Unlike the
 * fire-and-forget `audit_log`, the history runs on the **same transaction client** as the
 * record write (parameter `db`) — so it commits or rolls back atomically with it (no ghost entry
 * on rollback, no missing entry on commit). An error therefore propagates deliberately.
 */

export type RecordHistoryAction = 'create' | 'update' | 'delete';

export interface RecordHistoryEntry {
  id: number;
  action: RecordHistoryAction;
  data: Record<string, unknown> | null;
  changedBy: string | null;
  changedAt: string;
  /**
   * Who vouches and who executed (ADR 0420), plus the kind of the agent run — so that the
   * history says that an agent changed it and on whose behalf (B6, ADR 0424). `null` for
   * entries from before migration 251 and for direct changes by a human without a run.
   */
  verantwortlich?: string | null;
  ausfuehrend?: string | null;
  laufArt?: string | null;
  /** Written by an AI — an assistant's run or a foreign agent (ADR 0618). */
  ki?: boolean;
}

/** Writes a history entry on the passed transaction client (atomic with the write). */
export async function logRecordHistory(
  db: Pick<Pool | PoolClient, 'query'>,
  entry: {
    appId: number;
    collection: string;
    recordKey: string;
    action: RecordHistoryAction;
    data?: Record<string, unknown> | null;
    changedBy?: string | null;
  }
): Promise<void> {
  await db.query(
    `INSERT INTO app.application_record_history (app_id, collection, record_key, action, data, changed_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [
      entry.appId,
      entry.collection,
      entry.recordKey,
      entry.action,
      entry.data != null ? JSON.stringify(entry.data) : null,
      entry.changedBy ?? null,
    ]
  );
}

interface RawHistoryRow {
  id: string;
  action: string;
  data: Record<string, unknown> | null;
  changed_by: string | null;
  changed_at: Date;
  verantwortlich: string | null;
  ausfuehrend: string | null;
  lauf_art: string | null;
  run_id: string | number | null;
}

/** Reads the history of a record (newest first) through the pool — read-only for display. */
export async function getRecordHistory(
  appId: number,
  collection: string,
  recordKey: string,
  limit = 50
): Promise<RecordHistoryEntry[]> {
  // The history keeps whole rows in one table for all apps, out of reach of the row rules (ADR 0625):
  // it shows a record's past only to whoever sees the record now.
  const t = anyProtectedSchema()
    ? await resolveCollectionTable(pool, appId, collection, 'read')
    : null;
  if (t && isProtectedSchema(t.dbSchema)) {
    const sichtbar = await pool.query(`SELECT 1 FROM ${t.ident} WHERE record_key = $1`, [
      recordKey,
    ]);
    if ((sichtbar.rowCount ?? 0) === 0) return [];
  }
  const res = await pool.query<RawHistoryRow>(
    `SELECT h.id, h.action, h.data, h.changed_by, h.changed_at, h.verantwortlich, h.ausfuehrend,
            r.kind AS lauf_art, h.run_id
     FROM app.application_record_history h
     LEFT JOIN app.ai_run r ON r.id = h.run_id
     WHERE h.app_id = $1 AND h.collection = $2 AND h.record_key = $3
     ORDER BY h.changed_at DESC LIMIT $4`,
    [appId, collection, recordKey, Math.min(Math.max(limit, 1), 500)]
  );
  return res.rows.map((r) => ({
    id: Number(r.id),
    action: r.action as RecordHistoryAction,
    data: r.data,
    changedBy: r.changed_by,
    changedAt: new Date(r.changed_at).toISOString(),
    verantwortlich: r.verantwortlich ?? null,
    ausfuehrend: r.ausfuehrend ?? null,
    laufArt: r.lauf_art ?? null,
    // An AI's write (ADR 0618): the same rule the mark per record uses.
    ki: istKiEintrag(r),
  }));
}
