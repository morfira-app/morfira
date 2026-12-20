import { spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import {
  COLLECTION_NAME_PATTERN,
  columnIdent,
  resolveCollectionTable,
  toRecordError,
  FIXED_COLUMNS,
} from './collection-table.js';
import { RecordValidationError } from './record-schema.js';
import { loadSnapshot, snapshotKeepDays, snapshotTable } from './snapshots.js';

/**
 * Partial restore from a backup (ADR 0240).
 *
 * **Path (spike V7):** `pg_restore -f -` reads **one** table from the backup (`-Fc`) as text —
 * without a database connection, without new permissions, without renaming a schema. The rows (COPY text format)
 * land as a snapshot (reason `backup`) in the recycle bin; the data model at the time of the backup
 * comes from the same backup (`app.application_record_schema`). From there: view, compare with
 * today, restore selected rows (beforehand a snapshot `rows_restore`) or keep as a
 * new table (`restoreSnapshot`, ADR 0232).
 *
 * The values stay **text** as in the COPY stream; the database brings them into the type of today's column when comparing and when
 * restoring with `jsonb_populate_record` — this is how the spike compares
 * points in time correctly that look different as text.
 */

const BACKUP_NAME = /^morfira-\d{8}-\d{6}$/;
/** A partial restore loads no more rows than this (spike V2: 100,000 rows ≈ 2.5 s as JSONB). */
export const MAX_BACKUP_ROWS = 200_000;
const INSERT_BATCH = 1000;
const PG_RESTORE_TIMEOUT_MS = 10 * 60_000;

export interface BackupInfo {
  name: string;
  createdAt: string;
  sizeBytes: number;
}

function backupRoot(): string {
  if (!config.backupDir) {
    throw new AppError(409, 'CONFLICT', 'No backup directory is configured (BACKUP_DIR)');
  }
  return config.backupDir;
}

function dumpPath(name: string): string {
  if (!BACKUP_NAME.test(name)) throw new AppError(400, 'BAD_REQUEST', 'Invalid backup name');
  return path.join(backupRoot(), name, 'db.dump');
}

/** The backups with a database dump, newest first. */
export async function listBackups(): Promise<BackupInfo[]> {
  const root = backupRoot();
  const names = (await readdir(root).catch(() => [] as string[])).filter((n) =>
    BACKUP_NAME.test(n)
  );
  const out: BackupInfo[] = [];
  for (const name of names) {
    const s = await stat(path.join(root, name, 'db.dump')).catch(() => null);
    if (!s) continue;
    const m = /^morfira-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(name)!;
    out.push({
      name,
      createdAt: new Date(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4]),
        Number(m[5]),
        Number(m[6])
      ).toISOString(),
      sizeBytes: s.size,
    });
  }
  // After the timestamp: the prefix changed with the renaming, the order did not.
  return out.sort((a, b) => b.name.slice(-15).localeCompare(a.name.slice(-15)));
}

/** COPY text format → value (Postgres rules: `\N`, `\\`, `\t`, `\n`, `\r`, `\b`, `\f`, `\v`, octal, `\xHH`). */
export function decodeCopyField(field: string): string | null {
  if (field === '\\N') return null;
  return field.replace(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)/g, (_m, e: string) => {
    if (e[0] === 'x') return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8));
    const map: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
    return map[e] ?? e;
  });
}

/** Column names from `COPY schema.tabelle (a, "B", c) FROM stdin;`. */
export function copyColumns(line: string): string[] | null {
  const m = /^COPY \S+ \((.*)\) FROM stdin;$/.exec(line);
  if (!m) return null;
  return m[1]!.split(', ').map((c) => (c.startsWith('"') ? c.slice(1, -1).replace(/""/g, '"') : c));
}

/**
 * Reads the rows of a table from the dump — line by line from the `pg_restore` stream, without
 * a shell and with checked names. `onRow` gets each row as column → text (or `null`).
 */
async function readDumpTable(
  file: string,
  schema: string,
  table: string,
  onRow: (row: Record<string, string | null>) => Promise<void> | void
): Promise<{ columns: string[] | null; rows: number }> {
  const child = spawn(
    'pg_restore',
    ['-f', '-', '--data-only', `--schema=${schema}`, `--table=${table}`, file],
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: PG_RESTORE_TIMEOUT_MS }
  );
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => {
    stderr += d.toString().slice(0, 2000);
  });
  const exited = new Promise<number>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
  let columns: string[] | null = null;
  let rows = 0;
  let done = false;
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (done) continue;
      if (!columns) {
        columns = copyColumns(line);
        continue;
      }
      if (line === '\\.') {
        done = true;
        continue;
      }
      rows += 1;
      if (rows > MAX_BACKUP_ROWS) {
        child.kill();
        throw new AppError(
          400,
          'TOO_LARGE',
          `The table has more than ${MAX_BACKUP_ROWS} rows in this backup — restore the whole backup instead`
        );
      }
      const fields = line.split('\t');
      await onRow(
        Object.fromEntries(columns.map((c, i) => [c, decodeCopyField(fields[i] ?? '\\N')]))
      );
    }
  } catch (err) {
    child.kill();
    if ((err as { code?: string }).code === 'ENOENT') {
      throw new AppError(
        500,
        'INTERNAL_ERROR',
        'pg_restore not found — install postgresql16-client'
      );
    }
    throw err;
  }
  const code = await exited.catch((err: unknown) => {
    if ((err as { code?: string }).code === 'ENOENT') {
      throw new AppError(
        500,
        'INTERNAL_ERROR',
        'pg_restore not found — install postgresql16-client'
      );
    }
    throw err;
  });
  if (code !== 0) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `The backup could not be read: ${stderr.split('\n')[0]}`
    );
  }
  return { columns, rows };
}

/** The table's data model at the time of the backup — from the same backup. */
async function schemaInBackup(
  file: string,
  appId: number,
  collection: string
): Promise<{ fields: unknown[]; keyField?: string } | null> {
  let found: { fields: unknown[]; keyField?: string } | null = null;
  await readDumpTable(file, 'app', 'application_record_schema', (row) => {
    if (Number(row['app_id']) !== appId || row['collection'] !== collection) return;
    const fields = JSON.parse(row['fields'] ?? '[]') as unknown[];
    found = { fields, ...(row['key_field'] ? { keyField: row['key_field'] } : {}) };
  });
  return found;
}

/**
 * The app's database schema at the time of the backup — from the same backup. Since a schema
 * can be renamed (ADR 0269), the table lies under the old name in an older backup.
 */
async function dbSchemaInBackup(file: string, appId: number): Promise<string | null> {
  let found: string | null = null;
  await readDumpTable(file, 'app', 'application', (row) => {
    if (Number(row['id']) === appId && row['db_schema']) found = row['db_schema'];
  });
  return found;
}

/**
 * Under what name did the table stand in the backup? If it has been renamed since (ADR 0235),
 * its old name is in the mapping — backwards through the chain.
 */
async function namesBefore(appId: number, collection: string): Promise<string[]> {
  const res = await pool.query<{ old_name: string; new_name: string }>(
    'SELECT old_name, new_name FROM app.application_collection_rename WHERE app_id = $1 ORDER BY id DESC',
    [appId]
  );
  const names = [collection];
  let current = collection;
  for (const r of res.rows) {
    if (r.new_name === current && !names.includes(r.old_name)) {
      names.push(r.old_name);
      current = r.old_name;
    }
  }
  return names;
}

/**
 * Fetches a table from a backup as a snapshot (reason `backup`). Returns its identifier;
 * viewing and comparing then go through the recycle bin.
 */
export async function loadFromBackup(
  appId: number,
  backup: string,
  collection: string,
  username: string
): Promise<{ snapshotId: number; rowCount: number; nameInBackup: string }> {
  const table = await resolveCollectionTable(pool, appId, collection);
  if (!table) throw new AppError(404, 'NOT_FOUND', `Table '${collection}' does not exist`);
  const file = dumpPath(backup);
  await stat(file).catch(() => {
    throw new AppError(404, 'NOT_FOUND', `Backup '${backup}' not found`);
  });

  let nameInBackup: string | null = null;
  let schema: { fields: unknown[]; keyField?: string } | null = null;
  for (const name of await namesBefore(appId, collection)) {
    if (!COLLECTION_NAME_PATTERN.test(name)) continue;
    schema = await schemaInBackup(file, appId, name);
    if (schema) {
      nameInBackup = name;
      break;
    }
  }
  if (!schema || !nameInBackup) {
    throw new AppError(404, 'NOT_FOUND', `'${collection}' did not exist in the backup ${backup}`);
  }

  const keepDays = await snapshotKeepDays();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const head = await client.query<{ id: string }>(
      `INSERT INTO app.application_record_snapshot
         (app_id, collection, reason, schema, row_count, created_by, expires_at, source)
       VALUES ($1, $2, 'backup', $3::jsonb, 0, $4, now() + make_interval(days => $5), $6)
       RETURNING id`,
      [appId, collection, JSON.stringify(schema), username, keepDays, backup]
    );
    const snapshotId = Number(head.rows[0]!.id);
    let batch: Array<Record<string, string | null>> = [];
    const flush = async () => {
      if (batch.length === 0) return;
      await client.query(
        `INSERT INTO app.application_record_snapshot_row (snapshot_id, record_key, data)
         SELECT $1, r->>'record_key', r FROM jsonb_array_elements($2::jsonb) r`,
        [snapshotId, JSON.stringify(batch)]
      );
      batch = [];
    };
    const schemaInDump = (await dbSchemaInBackup(file, appId)) ?? table.dbSchema;
    const { rows } = await readDumpTable(file, schemaInDump, nameInBackup, async (row) => {
      batch.push(row);
      if (batch.length >= INSERT_BATCH) await flush();
    });
    await flush();
    await client.query('UPDATE app.application_record_snapshot SET row_count = $2 WHERE id = $1', [
      snapshotId,
      rows,
    ]);
    await client.query('COMMIT');
    await audit({
      appId,
      username,
      action: 'backup_load',
      objectType: 'application_record_schema',
      objectId: collection,
      after: {
        backup,
        snapshotId,
        rowCount: rows,
        ...(nameInBackup !== collection ? { nameInBackup } : {}),
      },
    });
    return { snapshotId, rowCount: rows, nameInBackup };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export type DiffKind = 'changed' | 'missing' | 'added';

export interface SnapshotDiff {
  collection: string;
  counts: { same: number; changed: number; missing: number; added: number };
  /** The differences (at most `limit`): key, kind, fields with old and today's value. */
  rows: Array<{
    recordKey: string;
    kind: DiffKind;
    fields: Array<{ field: string; before: unknown; now: unknown }>;
  }>;
  truncated: boolean;
}

const IGNORED = FIXED_COLUMNS.filter((c) => c !== 'record_key');

/**
 * Compares a snapshot with the current state of its table: same, changed, missing
 * today (deleted), new since the snapshot. The database brings both sides into the type of
 * today's columns (`jsonb_populate_record`); administrative columns (`_erstellt` …) do not count.
 */
export async function compareSnapshot(
  appId: number,
  snapshotId: number,
  limit = 500
): Promise<SnapshotDiff> {
  const snap = await loadSnapshot(pool, appId, snapshotId);
  const table = await resolveCollectionTable(pool, appId, snap.collection);
  if (!table)
    throw new AppError(404, 'NOT_FOUND', `Table '${snap.collection}' does not exist today`);
  const res = await pool.query<{
    k: string;
    kind: DiffKind | 'same';
    alt: Record<string, unknown> | null;
    heute: Record<string, unknown> | null;
  }>(
    `WITH alt AS (
       SELECT r.record_key AS k,
              to_jsonb(jsonb_populate_record(NULL::${table.ident}, r.data)) - $2::text[] AS d,
              r.data AS roh
         FROM app.application_record_snapshot_row r WHERE r.snapshot_id = $1),
     heute AS (SELECT t.record_key AS k, to_jsonb(t) - $2::text[] AS d FROM ${table.ident} t),
     paar AS (
       -- Nur Spalten, die der Schnappschuss kennt: Ein Feld, das erst danach dazukam, ändert keine
       -- Zeile (und das Zurückspielen fasst es nicht an).
       SELECT coalesce(a.k, h.k) AS k, a.k AS ak, h.k AS hk,
              (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                 FROM jsonb_each(a.d) e WHERE a.roh ? e.key) AS alt,
              (SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
                 FROM jsonb_each(h.d) e WHERE a.roh IS NULL OR a.roh ? e.key) AS heute
         FROM alt a FULL JOIN heute h ON h.k = a.k)
     SELECT k,
            CASE WHEN hk IS NULL THEN 'missing' WHEN ak IS NULL THEN 'added'
                 WHEN alt = heute THEN 'same' ELSE 'changed' END AS kind,
            CASE WHEN ak IS NULL THEN NULL ELSE alt END AS alt,
            CASE WHEN hk IS NULL THEN NULL ELSE heute END AS heute
       FROM paar
      ORDER BY 1`,
    [snapshotId, IGNORED]
  );
  const counts = { same: 0, changed: 0, missing: 0, added: 0 };
  const rows: SnapshotDiff['rows'] = [];
  for (const r of res.rows) {
    counts[r.kind] += 1;
    if (r.kind === 'same' || rows.length >= limit) continue;
    const keys = [...new Set([...Object.keys(r.alt ?? {}), ...Object.keys(r.heute ?? {})])].filter(
      (k) => k !== 'record_key'
    );
    rows.push({
      recordKey: r.k,
      kind: r.kind,
      fields: keys
        .filter((k) => JSON.stringify(r.alt?.[k] ?? null) !== JSON.stringify(r.heute?.[k] ?? null))
        .map((k) => ({ field: k, before: r.alt?.[k] ?? null, now: r.heute?.[k] ?? null })),
    });
  }
  return {
    collection: snap.collection,
    counts,
    rows,
    truncated: counts.changed + counts.missing + counts.added > rows.length,
  };
}

/**
 * Restores selected rows to the state of the snapshot: write changed and missing
 * ones, delete those new since. Beforehand the table lies as a snapshot `rows_restore` in the
 * recycle bin — in the same transaction. Only columns that exist in the snapshot
 * **and** today are written: a field that was added only afterwards keeps its value.
 */
export async function restoreRows(
  appId: number,
  snapshotId: number,
  recordKeys: string[],
  username: string
): Promise<{ written: number; deleted: number; snapshotId: number | undefined }> {
  if (recordKeys.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No rows selected');
  const snap = await loadSnapshot(pool, appId, snapshotId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const table = await resolveCollectionTable(client, appId, snap.collection);
    if (!table)
      throw new AppError(404, 'NOT_FOUND', `Table '${snap.collection}' does not exist today`);
    const before = await snapshotTable(client, {
      appId,
      collection: table.collection,
      ident: table.ident,
      schema: table.schema,
      reason: 'rows_restore',
      createdBy: username,
    });
    await client.query("SELECT set_config('morfira.user', $1, true)", [username]);
    // Columns in the snapshot and today (without administrative columns except record_key).
    const colRes = await client.query<{ col: string }>(
      `SELECT DISTINCT k AS col FROM app.application_record_snapshot_row r, jsonb_object_keys(r.data) k
        WHERE r.snapshot_id = $1 AND r.record_key = ANY($2::text[])`,
      [snapshotId, recordKeys]
    );
    const present = new Set(['record_key', ...table.schema.fields.map((f) => f.name)]);
    const cols = colRes.rows.map((r) => r.col).filter((c) => present.has(c));
    if (!cols.includes('record_key')) cols.unshift('record_key');
    const idents = cols.map(columnIdent);
    const updates = idents.filter((c) => c !== '"record_key"').map((c) => `${c} = EXCLUDED.${c}`);
    let written = 0;
    try {
      const res = await client.query(
        `INSERT INTO ${table.ident} (${idents.join(', ')})
         SELECT ${idents.map((c) => `x.${c}`).join(', ')}
           FROM app.application_record_snapshot_row r,
                jsonb_populate_record(NULL::${table.ident}, r.data) x
          WHERE r.snapshot_id = $1 AND r.record_key = ANY($2::text[])
         ON CONFLICT (record_key) DO ${updates.length > 0 ? `UPDATE SET ${updates.join(', ')}` : 'NOTHING'}`,
        [snapshotId, recordKeys]
      );
      written = res.rowCount ?? 0;
    } catch (err) {
      const mapped = toRecordError(err, table);
      if (mapped instanceof RecordValidationError) {
        throw new AppError(400, 'VALIDATION_FAILED', mapped.errors.join('; '));
      }
      throw mapped;
    }
    // What did not exist at the time of the snapshot but does today: selected means “gone again”.
    const del = await client.query(
      `DELETE FROM ${table.ident} t
        WHERE t.record_key = ANY($2::text[])
          AND NOT EXISTS (SELECT 1 FROM app.application_record_snapshot_row r
                           WHERE r.snapshot_id = $1 AND r.record_key = t.record_key)`,
      [snapshotId, recordKeys]
    );
    await client.query('COMMIT');
    await audit({
      appId,
      username,
      action: 'restore_rows',
      objectType: 'application_record_schema',
      objectId: table.collection,
      after: {
        fromSnapshot: snapshotId,
        written,
        deleted: del.rowCount ?? 0,
        ...(before ? { snapshotId: before.id } : {}),
      },
    });
    return { written, deleted: del.rowCount ?? 0, snapshotId: before?.id };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
