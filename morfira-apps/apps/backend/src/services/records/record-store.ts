import { randomUUID } from 'node:crypto';
import {
  collectionMetaFields,
  collectionMetaJson,
  type CollectionMetaRaw,
} from './collection-meta.js';
import type { PoolClient } from 'pg';
import type {
  CollectionSchemaInput,
  RecordField,
  RecordFilter,
  RecordLookup,
} from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { autorSetzenSql, autorWert } from './daten-lauf.js';
import { buildRangeCondition, buildRecordWhere, type RecordRangeFilter } from './record-query.js';
import type { RecordFieldIssue } from './record-schema.js';
import {
  RecordRowError,
  RecordValidationError,
  labelIssues,
  validateAndCoerce,
} from './record-schema.js';
import { coerceLocalValue, type SourceFormats } from './locale-coerce.js';
import {
  columnIdent,
  prepareRow,
  recordSource,
  requireCollectionTable,
  resolveCollectionTable,
  toRecordError,
  type CollectionTable,
  type StoredCollectionSchema,
} from './collection-table.js';
import { personenfeldEintragen } from './personenfeld.js';
import { snapshotTable } from './snapshots.js';

export type { StoredCollectionSchema } from './collection-table.js';

/**
 * App record store. Since ADR 0211 every collection is a **real table**
 * `<application.db_schema>.<collection>` with typed columns and the constraints of the schema
 * (NOT NULL, UNIQUE, option CHECK, foreign key). The functions here keep their signatures and
 * the row shape `RecordRow`; reading goes through the projection `recordSource` (row as typed
 * JSON), writing is column-wise via `jsonb_populate_record` — Postgres converts the values to the
 * column type. History and search are maintained by the table's trigger (migration 170); the author is set by
 * every write path in the same statement (`set_config('morfira.user', …, true)`).
 *
 * Identifiers come only from `collection-table.ts` (checked + quoted), values are bound
 * (coding rule 22).
 */

/** A read record: the `data` fields flat + the natural key + timestamps. */
export interface RecordRow {
  record_key: string;
  _createdAt: string;
  _updatedAt: string;
  [field: string]: unknown;
}

export interface QueryRecordsOptions {
  /** Equality filter `data->>field = value` (values already token-resolved). */
  filters?: Record<string, string>;
  /** Operator filter (ranges/sets/text search/NULL), values already token-resolved. */
  where?: RecordFilter[];
  /** Only records that reach into this period (calendar, ADR 0307). */
  range?: RecordRangeFilter;
  /** Sort field within `data` (default: `updated_at DESC`). */
  orderBy?: string;
  orderDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

const MAX_LIMIT = 10_000;
/**
 * Without an explicit `limit` a collection returns this many rows — and **does not say so**.
 * Exported so that the caller can request one row more and detect the cap, instead of
 * guessing it (ADR 0078).
 */
export const RECORD_DEFAULT_LIMIT = 1000;
const DEFAULT_LIMIT = RECORD_DEFAULT_LIMIT;

interface RawRecordRow {
  record_key: string;
  data: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date;
}

function flattenRecord(r: RawRecordRow): RecordRow {
  // Spread `data` first, then set key/timestamps — a data field named `record_key`
  // is deliberately overwritten by the real key.
  return {
    ...(r.data ?? {}),
    record_key: r.record_key,
    _createdAt: new Date(r.created_at).toISOString(),
    _updatedAt: new Date(r.updated_at).toISOString(),
  };
}

/**
 * Reads a collection (optionally filtered/sorted/limited) as flat rows. Read-only via the
 * local pool — shared path for page load, `/resolve` and reports (via `runDataSourceQuery`).
 */
export async function queryRecords(
  appId: number,
  collection: string,
  opts: QueryRecordsOptions = {}
): Promise<RecordRow[]> {
  // An unknown collection reads as empty — as before; writing to it is an error (O1).
  // A foreign one (`schema.collection`) only with a grant (ADR 0236).
  const table = await resolveCollectionTable(pool, appId, collection, 'read');
  if (!table) return [];
  const values: unknown[] = [];
  const where: string[] = ['TRUE'];
  // Equality `filters` + operator `where` → parameterized clauses (field names and values bound).
  where.push(...buildRecordWhere(opts.filters, opts.where, values));
  if (opts.range) where.push(buildRangeCondition(opts.range, values));

  let sql = `SELECT record_key, data, created_at, updated_at
             FROM ${recordSource(table)} r WHERE ${where.join(' AND ')}`;

  if (opts.orderBy) {
    values.push(opts.orderBy);
    // Sorted by the JSON value (`data->$n`), not by text: numbers numerically, date values
    // (ISO) chronologically — before, “10” came before “9”. The direction is enum-validated.
    sql += ` ORDER BY data->$${values.length} ${opts.orderDir === 'desc' ? 'DESC' : 'ASC'}`;
  } else {
    sql += ' ORDER BY updated_at DESC';
  }

  const limit = opts.limit && opts.limit > 0 ? Math.min(opts.limit, MAX_LIMIT) : DEFAULT_LIMIT;
  values.push(limit);
  sql += ` LIMIT $${values.length}`;

  if (opts.offset && opts.offset > 0) {
    values.push(opts.offset);
    sql += ` OFFSET $${values.length}`;
  }

  const res = await pool.query<RawRecordRow>(sql, values);
  return res.rows.map(flattenRecord);
}

/** Author, AI run and proof for the history trigger (ADR 0251, 0420) — `autorSetzenSql`. */
const AUTHOR = autorSetzenSql;

/**
 * Writes a row (patch): only the passed columns are set or overwritten; for
 * a new record the table defaults apply. `jsonb_populate_record` converts values to
 * the column type.
 *
 * **First UPDATE, then INSERT** — not `INSERT … ON CONFLICT DO UPDATE`: Postgres checks `NOT NULL`
 * on the proposed insert tuple *before* conflict resolution. A patch that changes only `titel`
 * would thus fail on every required column it does not send along.
 */
async function writeRow(
  client: Pick<PoolClient, 'query'>,
  table: CollectionTable,
  key: string,
  data: Record<string, unknown>,
  changedBy: string | null
): Promise<string> {
  const cols = Object.keys(data).map((c) => columnIdent(c));
  try {
    const sets =
      cols.length > 0 ? cols.map((c) => `${c} = x.${c}`).join(', ') : '_geaendert = now()';
    const updated = await client.query(
      `UPDATE ${table.ident} t SET ${sets}
         FROM jsonb_populate_record(NULL::${table.ident}, $2::jsonb) x, ${AUTHOR('$3')}
        WHERE t.record_key = $1`,
      [key, JSON.stringify(data), autorWert(changedBy)]
    );
    if ((updated.rowCount ?? 0) > 0) return key;
    // Only now is it certain that a record is created — only now may a number be drawn, and only
    // now does the server name the person of the row (ADR 0627).
    const [withAuto] = await assignAutoValues(table, [
      { recordKey: key, data: personenfeldEintragen(table, data) },
    ]);
    const row = withAuto ?? { recordKey: key, data };
    const insertCols = Object.keys(row.data).map((c) => columnIdent(c));
    const inserted = await client
      .query<{ record_key: string }>(
        `INSERT INTO ${table.ident} (${['record_key', ...insertCols].join(', ')})
       SELECT ${['$1', ...insertCols.map((c) => `x.${c}`)].join(', ')}
         FROM jsonb_populate_record(NULL::${table.ident}, $2::jsonb) x, ${AUTHOR('$3')}
       RETURNING record_key`,
        [row.recordKey, JSON.stringify(row.data), autorWert(changedBy)]
      )
      .catch(async (err: unknown) => {
        // Rejected (rule, required field, double assignment): the number drawn in advance is returned (GL7).
        await nummernZurueckgeben(table, data, row.data);
        throw err;
      });
    // A gaplessly assigned key only comes into being in the trigger — the key comes from there.
    return inserted.rows[0]?.record_key ?? row.recordKey;
  } catch (err) {
    throw toRecordError(err, table);
  }
}

/**
 * Is the auto value of this field drawn in advance? Only “eindeutig” (unique) without transition: the trigger counts
 * “lückenlos” (gapless) in the transaction, and so for “assigned only at the transition” (ADR 0394) — a
 * value drawn in advance would otherwise already be in the draft.
 */
function vorabGezogen(f: RecordField): boolean {
  return !!f.auto && f.auto.gapless !== true && f.auto.assignOn === undefined;
}

/**
 * Draw auto values “eindeutig” (unique) (ADR 0259) **in advance**: via the shared pool, i.e. in a separate,
 * immediately committed statement — the writing transaction thereby holds no lock on the counter,
 * and simultaneous creation does not wait. An abort afterwards leaves a gap; that is exactly
 * the difference to “lückenlos” (gapless), where the table's trigger counts in the transaction.
 *
 * Only for rows that are **created** and do not bring the value themselves. If the
 * key field carries the auto value, it becomes the `record_key` at the same time — as with every key field.
 */
async function assignAutoValues(
  table: CollectionTable,
  rows: Array<{ recordKey: string; data: Record<string, unknown> }>
): Promise<Array<{ recordKey: string; data: Record<string, unknown> }>> {
  const vorab = table.schema.fields.filter(vorabGezogen);
  if (vorab.length === 0 || rows.length === 0) return rows;
  const out = rows.map((r) => ({ recordKey: r.recordKey, data: { ...r.data } }));
  for (const field of vorab) {
    const offen = out.filter(
      (r) => r.data[field.name] === undefined || r.data[field.name] === null
    );
    if (offen.length === 0) continue;
    const res = await pool.query<{ wert: string }>(
      'SELECT wert FROM app.collection_counter_take($1, $2, $3, $4) AS wert',
      [table.appId, table.collection, field.name, offen.length]
    );
    offen.forEach((r, i) => {
      const wert = res.rows[i]?.wert;
      if (wert === undefined) return;
      r.data[field.name] = field.type === 'number' ? Number(wert) : wert;
      if (table.schema.keyField === field.name) r.recordKey = wert;
    });
  }
  return out;
}

/**
 * Returns the numbers drawn in advance for a rejected creation (GL7, ADR 0501, migration 291): in the
 * GaLaBau demo a rejected double assignment consumed AU-2026-0011, the next order was named 0012.
 * A number goes back only as long as it is the last one drawn (`collection_counter_return`) — if
 * someone has drawn on in the meantime, the gap stays, as “eindeutig” (unique) allows it. A separate statement via
 * the pool, like the drawing: the writing transaction is lost after the error anyway. If
 * the return fails, the gap remains — the actual error takes precedence.
 */
async function nummernZurueckgeben(
  table: CollectionTable,
  vorher: Record<string, unknown>,
  nachher: Record<string, unknown>
): Promise<void> {
  for (const field of table.schema.fields.filter(vorabGezogen)) {
    const mitgebracht = vorher[field.name] !== undefined && vorher[field.name] !== null;
    const wert = nachher[field.name];
    if (mitgebracht || wert === undefined || wert === null) continue;
    await pool
      .query('SELECT app.collection_counter_return($1, $2, $3, $4)', [
        table.appId,
        table.collection,
        field.name,
        String(wert),
      ])
      .catch(() => undefined);
  }
}

/** The key of a new record: passed in, otherwise the key field, otherwise a UUID. */
function keyFor(
  table: CollectionTable,
  recordKey: string | undefined,
  data: Record<string, unknown>
): string {
  if (recordKey && recordKey.length > 0) return recordKey;
  const kf = table.schema.keyField;
  const v = kf ? data[kf] : undefined;
  if (v !== undefined && v !== null && String(v).length > 0) return String(v);
  return randomUUID();
}

/**
 * Creates a record or updates it (patch merge: existing `data` are overwritten with the
 * passed fields, not replaced). Without `recordKey` a UUID key is
 * generated. Runs on the action's passed transaction client.
 */
export async function upsertRecord(
  client: PoolClient,
  appId: number,
  collection: string,
  recordKey: string | undefined,
  data: Record<string, unknown>,
  changedBy?: string | null
): Promise<{ recordKey: string }> {
  const table = await requireCollectionTable(client, appId, collection, 'write');
  const row = prepareRow(table, data);
  const key = keyFor(table, recordKey, row);
  return { recordKey: await writeRow(client, table, key, row, changedBy ?? null) };
}

/**
 * How many rows a bulk insert writes in **one** statement (ADR 0079).
 *
 * Measured (spike V2, 10,000 rows, Postgres 16): one by one 9.3 s — batched at 100 1.7 s, at 500
 * **1.37 s**, at 1000 1.5 s. The gain comes from the saved round trips, not from the
 * database; beyond 500 the statement grows faster than the benefit. 50,000 rows thus run
 * in 6.5 s instead of an extrapolated 47 s.
 */
const INSERT_BATCH_SIZE = 500;

/**
 * Writes many records in batches — the same `ON CONFLICT` semantics as `upsertRecord`, only
 * multi-row. Assigns missing keys **beforehand**, so that the caller knows them (with the
 * multi-row INSERT there is no “give me the generated key per row” anymore).
 */
export async function upsertRecordsBatched(
  client: PoolClient,
  appId: number,
  collection: string,
  records: Array<{ recordKey: string; data: Record<string, unknown> }>,
  changedBy?: string | null
): Promise<void> {
  if (records.length === 0) return;
  const table = await requireCollectionTable(client, appId, collection, 'write');
  const prepared = await withBatchAutoValues(
    client,
    table,
    records.map((r) => ({ recordKey: r.recordKey, data: prepareRow(table, r.data) }))
  );
  // Patch semantics per row: rows with different fields must not empty each other
  // — hence one multi-row statement of its own per field combination.
  const groups = new Map<string, Array<{ recordKey: string; data: Record<string, unknown> }>>();
  for (const rec of prepared) {
    const row = rec.data;
    const sig = Object.keys(row).sort().join(',');
    const list = groups.get(sig) ?? [];
    list.push({ recordKey: rec.recordKey, data: row });
    groups.set(sig, list);
  }
  for (const [sig, list] of groups) {
    const names = sig ? sig.split(',') : [];
    const cols = names.map((c) => columnIdent(c));
    for (let i = 0; i < list.length; i += INSERT_BATCH_SIZE) {
      const chunk = list.slice(i, i + INSERT_BATCH_SIZE).map((r) => ({
        ...r.data,
        record_key: r.recordKey,
      }));
      // Update existing keys (patch, see `writeRow`), insert new ones.
      const existing = await client.query<{ record_key: string }>(
        `SELECT record_key FROM ${table.ident} WHERE record_key = ANY($1::text[])`,
        [chunk.map((c) => c.record_key)]
      );
      const known = new Set(existing.rows.map((r) => r.record_key));
      const toUpdate = chunk.filter((c) => known.has(c.record_key));
      const toInsert = chunk.filter((c) => !known.has(c.record_key));
      try {
        if (toUpdate.length > 0) {
          const sets =
            cols.length > 0 ? cols.map((c) => `${c} = x.${c}`).join(', ') : '_geaendert = now()';
          await client.query(
            `UPDATE ${table.ident} t SET ${sets}
               FROM jsonb_populate_recordset(NULL::${table.ident}, $1::jsonb) x, ${AUTHOR('$2')}
              WHERE t.record_key = x.record_key`,
            [JSON.stringify(toUpdate), autorWert(changedBy)]
          );
        }
        if (toInsert.length > 0) {
          // Within the batch a key can appear twice: the last row wins.
          await client.query(
            `INSERT INTO ${table.ident} (${['record_key', ...cols].join(', ')})
             SELECT ${['x.record_key', ...cols.map((c) => `x.${c}`)].join(', ')}
               FROM jsonb_populate_recordset(NULL::${table.ident}, $1::jsonb) x, ${AUTHOR('$2')}
             ON CONFLICT (record_key) DO UPDATE SET ${
               cols.length > 0
                 ? cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')
                 : '_geaendert = now()'
             }`,
            [JSON.stringify(dedupeLast(toInsert)), autorWert(changedBy)]
          );
        }
      } catch (err) {
        throw toRecordError(err, table);
      }
    }
  }
}

/**
 * Auto values “eindeutig” (unique) for a batch (ADR 0259): only for rows that do not exist yet — one
 * query for all keys, then one draw per field over the missing values. Without an auto field the
 * batch stays untouched and no query is incurred.
 */
async function withBatchAutoValues(
  client: Pick<PoolClient, 'query'>,
  table: CollectionTable,
  rows: Array<{ recordKey: string; data: Record<string, unknown> }>
): Promise<Array<{ recordKey: string; data: Record<string, unknown> }>> {
  if (!table.schema.fields.some(vorabGezogen)) return rows;
  const existing = await client.query<{ record_key: string }>(
    `SELECT record_key FROM ${table.ident} WHERE record_key = ANY($1::text[])`,
    [rows.map((r) => r.recordKey)]
  );
  const known = new Set(existing.rows.map((r) => r.record_key));
  const neu = rows.filter((r) => !known.has(r.recordKey));
  const vergeben = await assignAutoValues(table, neu);
  const byOriginal = new Map(neu.map((r, i) => [r, vergeben[i]!]));
  return rows.map((r) => byOriginal.get(r) ?? r);
}

/** With duplicate keys in a batch the last one wins (ON CONFLICT hits a row only once). */
function dedupeLast<T extends { record_key: string }>(rows: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const r of rows) byKey.set(r.record_key, r);
  return [...byKey.values()];
}

/** Deletes a record; returns the number of affected rows (0/1). */
export async function deleteRecord(
  client: PoolClient,
  appId: number,
  collection: string,
  recordKey: string,
  changedBy?: string | null
): Promise<number> {
  const table = await resolveCollectionTable(client, appId, collection, 'write');
  if (!table) return 0;
  try {
    const res = await client.query(
      `DELETE FROM ${table.ident} t USING ${AUTHOR('$2')} WHERE t.record_key = $1`,
      [recordKey, autorWert(changedBy)]
    );
    return res.rowCount ?? 0;
  } catch (err) {
    throw toRecordError(err, table);
  }
}

/**
 * upsert + history entry (A3) on the same transaction client. Reads the full after state
 * back, so that the history holds the complete snapshot even for patch updates (not just the delta).
 * `recordKey` set ⇒ `update`, otherwise `create`. Used by the record-form path and the upsert_record step.
 */
export async function upsertRecordWithHistory(
  client: PoolClient,
  appId: number,
  collection: string,
  recordKey: string | undefined,
  data: Record<string, unknown>,
  changedBy?: string | null
): Promise<{ recordKey: string }> {
  // Since ADR 0211 the history is written by the table's trigger — for every write path, with
  // the complete after state. All that remains here is to pass on the author.
  return upsertRecord(client, appId, collection, recordKey, data, changedBy ?? null);
}

/** delete including history (trigger) on the same transaction client; returns the hit count. */
export async function deleteRecordWithHistory(
  client: PoolClient,
  appId: number,
  collection: string,
  recordKey: string,
  changedBy?: string | null
): Promise<number> {
  return deleteRecord(client, appId, collection, recordKey, changedBy ?? null);
}

/**
 * Schema-validated record upsert in **a transaction of its own** — the direct write path for the
 * record-form element (A1), which creates/updates a record without a built action. Loads the
 * collection schema (if stored), validates/coerces (`required`/`default` on insert), checks
 * `unique` and writes (patch merge with an existing `recordKey`). The `data` are already final — the
 * token resolution happens at the caller (the action step) or does not apply (client sends final values).
 * A `RecordValidationError` propagates and becomes `AppError(400)` at the route boundary.
 */
export async function writeRecord(
  appId: number,
  collection: string,
  recordKey: string | undefined,
  data: Record<string, unknown>,
  changedBy?: string | null
): Promise<{ recordKey: string; created: boolean }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const table = await requireCollectionTable(client, appId, collection, 'write');
    const schema = table.schema;
    // A new row names its person before the required fields are checked (ADR 0627).
    const toWrite = validateAndCoerce(
      schema,
      recordKey ? data : personenfeldEintragen(table, data),
      { isInsert: !recordKey }
    );
    await assertUnique(client, appId, collection, schema, toWrite, recordKey);
    const result = await upsertRecordWithHistory(
      client,
      appId,
      collection,
      recordKey,
      toWrite,
      changedBy
    );
    await client.query('COMMIT');
    return { recordKey: result.recordKey, created: !recordKey };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Deletes a record (record-form delete path, A1) in a transaction of its own including history entry
 * (A3, atomic); returns the hit count (0/1).
 */
export async function removeRecord(
  appId: number,
  collection: string,
  recordKey: string,
  changedBy?: string | null
): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const count = await deleteRecordWithHistory(client, appId, collection, recordKey, changedBy);
    await client.query('COMMIT');
    return count;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** A record to insert for `replaceCollection` (bulk import, e.g. file data source G point 2). */
export interface SeedRecord {
  recordKey?: string;
  data: Record<string, unknown>;
}

/**
 * Balance of a bulk import (ADR 0077). It replaces the bare number that came back before: “142”
 * does not answer whether the data grew or was swapped out.
 */
export interface ImportOutcome {
  mode: 'upsert' | 'replace';
  /** Rows the file delivered. `created + updated + skipped`. */
  total: number;
  created: number;
  updated: number;
  /** Skipped rows — greater than 0 only with `onInvalid: 'skip'`. */
  skipped: number;
  /** Removed records — greater than 0 only with `mode: 'replace'`. */
  removed: number;
  /** The rejected rows with number and reason, capped at `MAX_REPORTED_ISSUES`. */
  issues: Array<{ record: number; errors: string[]; fields: RecordFieldIssue[] }>;
  /** Snapshot of the previous data (only `replace` with `snapshotBy`, ADR 0232). */
  snapshotId?: number;
}

export interface WriteCollectionOptions {
  /** `replace` empties the collection beforehand; `upsert` leaves records not contained in place. */
  mode: 'upsert' | 'replace';
  /** `skip` takes over the valid rows and names the rest in the report. */
  onInvalid?: 'abort' | 'skip';
  /** Source format per field — applied **before** the schema check (ADR 0079). */
  sourceFormats?: SourceFormats;
  /** Author for the history (trigger). */
  changedBy?: string | null;
  /** Before replacing, store the data as a snapshot — with this author (ADR 0232). */
  snapshotBy?: string;
}

/**
 * A report that lists each of 10,000 faulty rows individually is none. The first
 * hits carry the diagnosis — the rest is the same cause again.
 */
const MAX_REPORTED_ISSUES = 20;

/** Which of the passed keys already exist in this collection. */
async function existingKeys(
  client: PoolClient,
  table: CollectionTable,
  keys: string[]
): Promise<Set<string>> {
  if (keys.length === 0) return new Set();
  const res = await client.query<{ record_key: string }>(
    `SELECT record_key FROM ${table.ident} WHERE record_key = ANY($1::text[])`,
    [keys]
  );
  return new Set(res.rows.map((r) => r.record_key));
}

/**
 * Writes seed records transactionally into a collection — the one path for the bulk import
 * (file data source/parser seam). Assigns missing `recordKey`s as UUID; if a schema is
 * stored, every record is validated/coerced beforehand.
 *
 * **The mode decides two things**, not just the deletion: with `upsert` a
 * supplied key may hit an existing record — then the write is a
 * patch merge and **not** an insert, and the required-field check must not pretend the
 * record is new (`isInsert: false`). A file that only supplies two of ten columns later would
 * otherwise be completely unusable, although that is exactly the purpose of supplying later.
 */
export async function writeCollection(
  client: PoolClient,
  appId: number,
  collection: string,
  records: SeedRecord[],
  opts: WriteCollectionOptions
): Promise<ImportOutcome> {
  const table = await requireCollectionTable(client, appId, collection);
  const schema = table.schema;
  const onInvalid = opts.onInvalid ?? 'abort';

  let removed = 0;
  let snapshotId: number | undefined;
  if (opts.mode === 'replace') {
    // Back up first, then empty — in the same transaction: if the import fails, the ROLLBACK
    // also undoes the snapshot; if it succeeds, the old data still exists.
    if (opts.snapshotBy) {
      const snap = await snapshotTable(client, {
        appId,
        collection,
        ident: table.ident,
        schema: {
          fields: schema.fields,
          ...(schema.keyField ? { keyField: schema.keyField } : {}),
          ...(schema.uniqueGroups && schema.uniqueGroups.length > 0
            ? { uniqueGroups: schema.uniqueGroups }
            : {}),
        },
        reason: 'replace',
        createdBy: opts.snapshotBy,
      });
      if (snap) snapshotId = snap.id;
    }
    try {
      const res = await client.query(`DELETE FROM ${table.ident} t USING ${AUTHOR('$1')}`, [
        autorWert(opts.changedBy),
      ]);
      removed = res.rowCount ?? 0;
    } catch (err) {
      throw toRecordError(err, table);
    }
  }

  // After a `replace` the collection is empty — then every row is new, and the query would be
  // a wasted round trip.
  const known =
    opts.mode === 'upsert'
      ? await existingKeys(
          client,
          table,
          records.map((r) => r.recordKey).filter((k): k is string => typeof k === 'string')
        )
      : new Set<string>();

  const outcome: ImportOutcome = {
    mode: opts.mode,
    total: records.length,
    created: 0,
    updated: 0,
    skipped: 0,
    removed,
    issues: [],
    ...(snapshotId !== undefined ? { snapshotId } : {}),
  };

  // Check and reshape first, then write. The separation is the reason why batching
  // works at all: in the end there is a list of finished rows, and it writes multi-row.
  const pending: Array<{ recordKey: string; data: Record<string, unknown> }> = [];

  for (const [index, rec] of records.entries()) {
    // Two rows with the same key: the second hits the first. Without carrying `known` along,
    // the balance counted both as “new” and claimed a growth that did not exist.
    const hits = rec.recordKey !== undefined && known.has(rec.recordKey);

    let data = rec.data;

    // The source format runs BEFORE the schema check: it translates “1.234,56 €” into a
    // number, so that `validateAndCoerce` can see one at all (ADR 0079).
    if (opts.sourceFormats) {
      const converted: Record<string, unknown> = { ...data };
      const bad: string[] = [];
      for (const [field, format] of Object.entries(opts.sourceFormats)) {
        if (format === 'none' || !(field in converted)) continue;
        const result = coerceLocalValue(converted[field], format);
        if (result.ok) converted[field] = result.value;
        else bad.push(field);
      }
      if (bad.length > 0) {
        const errors = bad.map((f) => `${f}: Wert passt nicht zum erwarteten Format`);
        if (onInvalid === 'abort') {
          throw new RecordRowError(
            index + 1,
            bad.map((f) => ({
              field: f,
              code: 'source_format',
              message: `${f}: Wert passt nicht zum erwarteten Format`,
            })),
            errors
          );
        }
        outcome.skipped += 1;
        if (outcome.issues.length < MAX_REPORTED_ISSUES) {
          outcome.issues.push({
            record: index + 1,
            errors,
            fields: bad.map((f) => ({
              field: f,
              code: 'source_format',
              message: `${f}: Wert passt nicht zum erwarteten Format`,
            })),
          });
        }
        continue;
      }
      data = converted;
    }

    {
      try {
        data = validateAndCoerce(schema, data, { isInsert: !hits });
      } catch (err) {
        if (!(err instanceof RecordValidationError)) throw err;
        // The finding gets the record number along. Without it “nr: required” over 838
        // read-in rows is not information but a search task — and only here is the
        // position known at all.
        if (onInvalid === 'abort') throw new RecordRowError(index + 1, err.issues, err.errors);
        outcome.skipped += 1;
        if (outcome.issues.length < MAX_REPORTED_ISSUES) {
          outcome.issues.push({ record: index + 1, errors: err.errors, fields: err.issues });
        }
        continue;
      }
    }

    const recordKey = keyFor(table, rec.recordKey, data);
    pending.push({ recordKey, data });
    if (hits) outcome.updated += 1;
    else {
      outcome.created += 1;
      known.add(recordKey);
    }
  }

  await upsertRecordsBatched(client, appId, collection, pending, opts.changedBy ?? null);
  return outcome;
}

// ── Collection-Schema (typisierter Record-Store, Migration 038) ──────────────────

interface RawSchemaRow {
  collection: string;
  fields: unknown;
  key_field: string | null;
  meta?: CollectionMetaRaw;
}

/**
 * Loads the schema of a collection (via pool or transaction client) or `null` — also that of a
 * foreign one (`schema.collection`) if the app may read it (ADR 0236); then it is called qualified.
 */
export async function loadCollectionSchema(
  client: Pick<PoolClient, 'query'>,
  appId: number,
  collection: string
): Promise<StoredCollectionSchema | null> {
  const table = await resolveCollectionTable(client, appId, collection, 'read');
  if (!table) return null;
  if (table.appId === appId) return { ...table.schema, collection };
  // Foreign table: its reference fields name tables of the **owner** — unqualified they would
  // hit a same-named table of the calling app here (form options, `resolveReferences`).
  return {
    ...table.schema,
    collection,
    fields: table.schema.fields.map((f) =>
      f.reference && !f.reference.collection.includes('.')
        ? {
            ...f,
            reference: {
              ...f.reference,
              collection: `${table.dbSchema}.${f.reference.collection}`,
            },
          }
        : f
    ),
  };
}

/** Lists all collection schemas of an app (admin overview/export). */
export async function listCollectionSchemas(appId: number): Promise<StoredCollectionSchema[]> {
  const res = await pool.query<RawSchemaRow>(
    `SELECT collection, fields, key_field, meta FROM app.application_record_schema
     WHERE app_id = $1 ORDER BY collection`,
    [appId]
  );
  return res.rows.map((row) => ({
    collection: row.collection,
    fields: Array.isArray(row.fields) ? (row.fields as StoredCollectionSchema['fields']) : [],
    ...(row.key_field ? { keyField: row.key_field } : {}),
    ...collectionMetaFields(row.meta),
  }));
}

/** A table of another app that this app may use via a grant (ADR 0236). */
export interface ForeignCollectionSchema extends StoredCollectionSchema {
  /** Qualified: `<schema>.<collection>` — that is how it appears in source, form and write target. */
  collection: string;
  ownerAppId: number;
  ownerAppName: string;
  access: 'read' | 'write';
}

/** The granted foreign tables of an app — for the selection in the editor, grouped by app. */
export async function listForeignCollectionSchemas(
  appId: number
): Promise<ForeignCollectionSchema[]> {
  const res = await pool.query<
    RawSchemaRow & { db_schema: string; owner_id: number; owner_name: string; recht: string }
  >(
    `SELECT a.db_schema, a.id AS owner_id, a.name AS owner_name, g.recht,
            rs.collection, rs.fields, rs.key_field
       FROM app.application_schema_grant g
       JOIN app.application a ON a.db_schema = g.ziel_schema
       JOIN app.application_record_schema rs ON rs.app_id = a.id
      WHERE g.app_id = $1
      ORDER BY a.name, rs.collection`,
    [appId]
  );
  return res.rows.map((row) => ({
    collection: `${row.db_schema}.${row.collection}`,
    fields: Array.isArray(row.fields) ? (row.fields as StoredCollectionSchema['fields']) : [],
    ...(row.key_field ? { keyField: row.key_field } : {}),
    ownerAppId: row.owner_id,
    ownerAppName: row.owner_name,
    access: row.recht === 'schreiben' ? 'write' : 'read',
  }));
}

/**
 * Writes **only the schema row** (full upsert) — without structure. For paths that run in a larger
 * transaction of the runtime role (app import); the tables are created afterwards by
 * `ensureCollectionTables` (the row is the truth). Whoever **changes** a schema uses
 * `applyCollectionSchema` (`ddl.ts`).
 */
export async function saveCollectionSchema(
  client: Pick<PoolClient, 'query'>,
  appId: number,
  collection: string,
  schema: CollectionSchemaInput
): Promise<void> {
  await client.query(
    `INSERT INTO app.application_record_schema (app_id, collection, fields, key_field, meta)
     VALUES ($1, $2, $3::jsonb, $4, $5::jsonb)
     ON CONFLICT (app_id, collection)
     DO UPDATE SET fields = EXCLUDED.fields, key_field = EXCLUDED.key_field, meta = EXCLUDED.meta,
                   updated_at = NOW()`,
    [
      appId,
      collection,
      JSON.stringify(schema.fields),
      schema.keyField ?? null,
      collectionMetaJson(schema),
    ]
  );
}

/**
 * Checks the schema's `unique` fields against the already validated record: no other record
 * of the collection may carry the same value. Runs on the write client (same transaction).
 */
export async function assertUnique(
  client: Pick<PoolClient, 'query'>,
  appId: number,
  collection: string,
  schema: CollectionSchemaInput,
  data: Record<string, unknown>,
  recordKey: string | undefined
): Promise<void> {
  for (const field of schema.fields) {
    if (!field.unique) continue;
    const value = data[field.name];
    if (value === undefined || value === null || value === '') continue;
    const table = await resolveCollectionTable(client, appId, collection, 'read');
    if (!table) return;
    const col = columnIdent(field.name);
    const res = await client.query<{ record_key: string }>(
      `SELECT record_key FROM ${table.ident}
       WHERE ${col}::text = $1 ${recordKey ? 'AND record_key <> $2' : ''} LIMIT 1`,
      recordKey ? [String(value), recordKey] : [String(value)]
    );
    if ((res.rowCount ?? 0) > 0) {
      throw new RecordValidationError(
        [`${field.name}: '${String(value)}' must be unique`],
        labelIssues(
          [{ field: field.name, code: 'unique', message: `${field.name}: must be unique` }],
          schema.fields
        )
      );
    }
  }
}

// ── Lookups (deklarative Relationen, ADR 0030) ──────────────────────────────────

/**
 * Resolves the declarative lookups of a `record` data source: fetches a record per source row
 * from another collection (`row[as] = targetRecord`). Batched — exactly one query per lookup
 * over all distinct foreign keys (no N+1). Matches against the `record_key` by default,
 * with `on` against a data field; `fields` optionally projects. References not found → `null`.
 */
export async function resolveLookups(
  appId: number,
  rows: RecordRow[],
  lookups: RecordLookup[]
): Promise<void> {
  for (const lk of lookups) {
    const keys = Array.from(
      new Set(
        rows
          .map((r) => r[lk.field])
          .filter((v) => v !== undefined && v !== null)
          .map(String)
      )
    );
    if (keys.length === 0) {
      for (const r of rows) r[lk.as] = null;
      continue;
    }
    const target = await resolveCollectionTable(pool, appId, lk.collection, 'read');
    if (!target) {
      for (const r of rows) r[lk.as] = null;
      continue;
    }
    const matchCol = lk.on ? `data->>$2` : `record_key`;
    const res = await pool.query<RawRecordRow>(
      `SELECT record_key, data, created_at, updated_at FROM ${recordSource(target)} r
       WHERE ${matchCol} = ANY($1::text[])`,
      lk.on ? [keys, lk.on] : [keys]
    );
    const byKey = new Map<string, RecordRow>();
    for (const raw of res.rows) {
      const flat = flattenRecord(raw);
      const key = lk.on ? String(flat[lk.on] ?? '') : flat.record_key;
      byKey.set(key, flat);
    }
    for (const r of rows) {
      const fk = r[lk.field];
      const match = fk === undefined || fk === null ? undefined : byKey.get(String(fk));
      r[lk.as] = match ? projectFields(match, lk.fields) : null;
    }
  }
}

function projectFields(row: RecordRow, fields: string[] | undefined): Record<string, unknown> {
  if (!fields || fields.length === 0) return row;
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = row[f];
  return out;
}
