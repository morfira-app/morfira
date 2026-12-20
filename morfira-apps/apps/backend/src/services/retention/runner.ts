import { pool } from '../../db/pool.js';
import { nachweisSetzen } from '../records/daten-lauf.js';
import { audit } from '../audit-service.js';
import { emitWorkflowEvent } from '../workflows/event-bus.js';
import { getRetentionAction, type RetentionPolicyRow } from './actions.js';
import { getSystemTarget } from './targets.js';
import pg from 'pg';

import {
  recordSource,
  resolveCollectionTable,
  type CollectionTable,
} from '../records/collection-table.js';
import type { CollectionProtection } from '../records/collection-meta.js';

/**
 * Runner of the deletion concept (ADR 0045). Applies due policies **batch by batch** (one
 * separate, short transaction per batch — no long-runner locks on the record store) and logs every
 * run as `retention_run` (deletion proof) + `audit_log` entry + `retention:completed` event.
 * Actions are resolved exclusively via the registry (`getRetentionAction`) — no
 * action branching here (guard: retention.test.ts).
 */
const BATCH_SIZE = 500;

export function cutoffDate(retentionDays: number, now = new Date()): Date {
  return new Date(now.getTime() - retentionDays * 86_400_000);
}

const POLICY_COLUMNS = `id, target_kind, app_id, collection, system_table, date_field,
  retention_days, action, action_config, is_active`;

export async function getPolicyById(id: number): Promise<RetentionPolicyRow | undefined> {
  const res = await pool.query<RetentionPolicyRow>(
    `SELECT ${POLICY_COLUMNS} FROM app.retention_policy WHERE id = $1`,
    [id]
  );
  return res.rows[0];
}

/**
 * Due fragment (`FROM … WHERE …`) of a records policy. The date anchor is `created_at`/
 * `updated_at` or a data field: its value is cast only if it starts ISO-shaped
 * **and** is a valid instant — garbage values silently drop out of the due set instead of aborting
 * the run. The action can restrict via registry `dueWhere` what is due for it
 * (anonymize: only unhandled records) — the runner knows no action names.
 *
 * The regex alone was no protection (ADR 0174): `2024-13-45` starts ISO-shaped, the cast threw, and
 * **one** such record made the policy fail every night — the deletion duty could be
 * permanently switched off by data entry. Besides, Postgres guarantees no
 * evaluation order for `AND`. Therefore the cast sits in a `CASE` whose branch is reached only
 * if `pg_input_is_valid` (PG 16) accepts the value as an instant; the regex stays in front, because
 * Postgres also reads words like `epoch` as an instant — a record with “epoch” would otherwise be
 * due immediately.
 */
export function buildRecordDueQuery(
  policy: Pick<RetentionPolicyRow, 'date_field' | 'action'>,
  cutoff: Date,
  source: string,
  /** Lock (“Festschreiben”)/retention of the table (ADR 0320) — protected records are never due. */
  protection: CollectionProtection = {}
): { sql: string; params: unknown[] } {
  // Since ADR 0211 via the projection of the collection table (`recordSource`) — the same columns
  // (`created_at`, `updated_at`, `anonymized_at`, `data`) as before in `application_record`.
  const params: unknown[] = [];
  let dateCond: string;
  if (policy.date_field === 'created_at' || policy.date_field === 'updated_at') {
    params.push(cutoff);
    dateCond = `${policy.date_field} < $1`;
  } else {
    params.push(policy.date_field, cutoff);
    dateCond =
      `CASE WHEN (data ->> $1) ~ '^\\d{4}-\\d{2}-\\d{2}' AND pg_input_is_valid(data ->> $1, 'timestamptz') ` +
      `THEN (data ->> $1)::timestamptz END < $2`;
  }
  const definition = getRetentionAction(policy.action);
  const dueWhere = definition?.dueWhere;
  const actionGuard = dueWhere ? ` AND ${dueWhere}` : '';
  let protectionGuard = '';
  if (protection.lock || protection.retention) {
    params.push(JSON.stringify(protection), definition?.guard ?? 'loeschen');
    const cfg = `$${params.length - 1}::jsonb`;
    const wert = protection.lock
      ? `r.data ->> ${pg.escapeLiteral(protection.lock.field)}`
      : 'NULL::text';
    protectionGuard = ` AND NOT app.collection_geschuetzt(${cfg}, r.created_at, ${wert}, $${params.length})`;
  }
  return { sql: `FROM ${source} r WHERE ${dateCond}${actionGuard}${protectionGuard}`, params };
}

/** Lock (“Festschreiben”)/retention of a collection table (ADR 0320). */
function collectionProtectionOf(table: CollectionTable): CollectionProtection {
  return {
    ...(table.schema.lock ? { lock: table.schema.lock } : {}),
    ...(table.schema.retention ? { retention: table.schema.retention } : {}),
  };
}

/** Number of currently due rows — the read-only “Probelauf” (test run) of the admin UI (no log). */
export async function previewPolicy(policy: RetentionPolicyRow): Promise<number> {
  if (policy.target_kind === 'system') {
    const target = getSystemTarget(policy.system_table ?? '');
    if (!target) throw new Error(`Unknown system retention target: ${policy.system_table}`);
    const extra = target.extraWhere ? ` AND ${target.extraWhere}` : '';
    const res = await pool.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM ${target.table} WHERE ${target.dateColumn} < $1${extra}`,
      [cutoffDate(policy.retention_days)]
    );
    return res.rows[0]?.count ?? 0;
  }
  if (policy.app_id === null || policy.collection === null) return 0;
  const table = await resolveCollectionTable(pool, policy.app_id, policy.collection);
  if (!table) return 0;
  const due = buildRecordDueQuery(
    policy,
    cutoffDate(policy.retention_days),
    recordSource(table),
    collectionProtectionOf(table)
  );
  const res = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count ${due.sql}`,
    due.params
  );
  return res.rows[0]?.count ?? 0;
}

async function applyRecordsPolicy(policy: RetentionPolicyRow): Promise<number> {
  const definition = getRetentionAction(policy.action);
  if (!definition) throw new Error(`Unknown retention action: ${policy.action}`);
  const appId = policy.app_id;
  const collection = policy.collection;
  if (appId === null || collection === null) throw new Error('records policy without target');

  const table = await resolveCollectionTable(pool, appId, collection);
  if (!table) return 0;
  const due = buildRecordDueQuery(
    policy,
    cutoffDate(policy.retention_days),
    recordSource(table),
    collectionProtectionOf(table)
  );
  const countRes = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count ${due.sql}`,
    due.params
  );
  const total = countRes.rows[0]?.count ?? 0;

  let affected = 0;
  // Loop limit from the advance count: terminates even if a handler unexpectedly does not shrink
  // the due set (handler contract in actions.ts).
  const maxBatches = Math.ceil(total / BATCH_SIZE) + 1;
  for (let i = 0; i < maxBatches; i++) {
    const batchRes = await pool.query<{ record_key: string }>(
      `SELECT record_key ${due.sql} ORDER BY record_key LIMIT ${BATCH_SIZE}`,
      due.params
    );
    if (batchRes.rows.length === 0) break;
    const batch = { recordKeys: batchRes.rows.map((r) => r.record_key) };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // The history names who deletes and who vouches (ADR 0420) — before, this path set nothing,
      // and every deletion row stood there without an author.
      await nachweisSetzen(client, { username: 'system:retention' });
      await definition.handler({ client, policy, appId, collection, table, batch });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    affected += batch.recordKeys.length;
  }
  return affected;
}

async function applySystemPolicy(policy: RetentionPolicyRow): Promise<number> {
  const target = getSystemTarget(policy.system_table ?? '');
  if (!target) throw new Error(`Unknown system retention target: ${policy.system_table}`);
  const extra = target.extraWhere ? ` AND ${target.extraWhere}` : '';
  const cutoff = cutoffDate(policy.retention_days);
  let affected = 0;
  // The runtime does not delete history and audit log itself (ADR 0320) — one function per target that
  // leaves protected records in place. It deletes in portions like the loop below.
  if (target.purge) {
    for (;;) {
      const res = await pool.query<{ n: string }>(target.purge, [cutoff, BATCH_SIZE]);
      const n = Number(res.rows[0]?.n ?? 0);
      affected += n;
      if (n < BATCH_SIZE) break;
    }
    return affected;
  }
  for (;;) {
    // ctid batch instead of id assumption — works for every catalog table; DELETE shrinks the
    // set, so the loop terminates safely.
    const res = await pool.query(
      `DELETE FROM ${target.table} WHERE ctid IN (
         SELECT ctid FROM ${target.table} WHERE ${target.dateColumn} < $1${extra} LIMIT ${BATCH_SIZE})`,
      [cutoff]
    );
    affected += res.rowCount ?? 0;
    if ((res.rowCount ?? 0) < BATCH_SIZE) break;
  }
  return affected;
}

/** Executes a policy and logs the run — rethrows on error (the caller decides). */
export async function executePolicy(
  policy: RetentionPolicyRow,
  startedBy: string
): Promise<number> {
  const runRes = await pool.query<{ id: number }>(
    'INSERT INTO app.retention_run (policy_id, started_by) VALUES ($1, $2) RETURNING id',
    [policy.id, startedBy]
  );
  const runId = runRes.rows[0]!.id;
  try {
    const affected =
      policy.target_kind === 'system'
        ? await applySystemPolicy(policy)
        : await applyRecordsPolicy(policy);
    await pool.query(
      `UPDATE app.retention_run SET status = 'success', affected = $1, finished_at = NOW() WHERE id = $2`,
      [affected, runId]
    );
    await audit({
      appId: policy.app_id,
      username: startedBy,
      action: 'retention',
      objectType: 'retention_policy',
      objectId: policy.id,
      after: { action: policy.action, affected },
    });
    if (affected > 0) {
      emitWorkflowEvent('retention:completed', {
        policyId: policy.id,
        action: policy.action,
        affected,
        appId: policy.app_id,
        collection: policy.collection,
        systemTable: policy.system_table,
      });
    }
    return affected;
  } catch (err) {
    await pool.query(
      `UPDATE app.retention_run SET status = 'error', error = $1, finished_at = NOW() WHERE id = $2`,
      [err instanceof Error ? err.message : String(err), runId]
    );
    throw err;
  }
}

/** All active policies one after another — a faulty policy does not stop the others. */
export async function runActivePolicies(startedBy = 'system:retention'): Promise<void> {
  const res = await pool.query<RetentionPolicyRow>(
    `SELECT ${POLICY_COLUMNS} FROM app.retention_policy WHERE is_active = true ORDER BY id`
  );
  for (const policy of res.rows) {
    try {
      await executePolicy(policy, startedBy);
    } catch (err) {
      console.error(`Retention policy ${policy.id} failed:`, err);
    }
  }
}
