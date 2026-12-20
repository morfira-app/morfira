import { createRequire } from 'node:module';
import { sqlStatementScopes } from '@morfira/zod-schemas';

import { connectAppWriter, pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import { resolveCollectionTable, toRecordError, type CollectionTable } from './collection-table.js';
import { RecordValidationError } from './record-schema.js';
import { deleteSnapshot, snapshotTable } from './snapshots.js';

/**
 * Writing in the console (ADR 0238): **exactly one**
 * `INSERT`/`UPDATE`/`DELETE` statement on a table of the data model, as the **app's write role**
 * (`<schema>__schreiben`, ADR 0216) — it sees only its own schema and released ones, so the database
 * enforces the boundary itself.
 *
 * Flow: **preview** (the statement runs in a transaction that is rolled back — the count
 * is thus exact, also with joins and subqueries) → **confirmation** (if it hits all rows,
 * with the typed table name) → **snapshot** of the table before a value can be lost
 * (ADR 0232; via the platform role, the write role does not reach `app.*`) → execute →
 * log with full SQL and row count. DDL goes to the translator (ADR 0237), never here.
 */

const require = createRequire(import.meta.url);
const { Parser } = require('node-sql-parser/build/postgresql') as {
  Parser: new () => { astify: (sql: string, opt?: object) => unknown };
};
const parser = new Parser();

/** A preview or execution may run this long before it aborts. */
const STATEMENT_TIMEOUT = '30s';
const LOCK_TIMEOUT = '5s';

export interface WritePlan {
  kind: 'insert' | 'update' | 'delete';
  /** How the table is typed in the confirmation (qualified if it belongs to another app). */
  table: string;
  /** Does the statement hit every row without a condition? Then it needs the typed name. */
  allRows: boolean;
  /** Is a snapshot created beforehand? (Not for a pure `INSERT` — it loses nothing.) */
  snapshot: boolean;
  rowCount: number;
}

interface Analysis {
  kind: WritePlan['kind'];
  table: CollectionTable;
  display: string;
  allRows: boolean;
  snapshot: boolean;
}

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

async function analyse(appId: number, sql: string): Promise<Analysis> {
  const scopes = sqlStatementScopes(sql);
  if (scopes.length !== 1) {
    throw new AppError(400, 'BAD_REQUEST', 'Write exactly one statement at a time');
  }
  const scope = scopes[0]!;
  if (scope.kind === 'truncate') {
    throw new AppError(
      400,
      'BAD_REQUEST',
      "TRUNCATE is not run here — use 'Empty table' (with snapshot)"
    );
  }
  if (scope.kind !== 'insert' && scope.kind !== 'update' && scope.kind !== 'delete') {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'Only INSERT, UPDATE and DELETE are written here — reading runs without the write switch, structure changes go through the DDL translator'
    );
  }
  let ast: unknown;
  try {
    ast = parser.astify(sql, { database: 'PostgresQL' });
  } catch (err) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `The statement cannot be read: ${(err as Error).message.split('\n')[0]?.slice(0, 160)}`
    );
  }
  const list = Array.isArray(ast) ? ast : [ast];
  const node = list[0];
  if (list.length !== 1 || !isNode(node) || node.type !== scope.kind) {
    throw new AppError(400, 'BAD_REQUEST', 'Write exactly one statement at a time');
  }
  const targets = (
    scope.kind === 'delete' && !Array.isArray(node.table) ? node.from : node.table
  ) as unknown;
  const first = Array.isArray(targets) ? targets[0] : undefined;
  if (!isNode(first) || typeof first.table !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'The target table could not be determined');
  }
  const name = typeof first.db === 'string' ? `${first.db}.${first.table}` : first.table;
  const table = await resolveCollectionTable(pool, appId, name, 'write');
  if (!table) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `'${name}' is not a table of the data model — only those are written here (with snapshot and history)`
    );
  }
  const overwrites = scope.kind === 'insert' && Boolean(node.conflict);
  return {
    kind: scope.kind,
    table,
    display: table.appId === appId ? table.collection : `${table.dbSchema}.${table.collection}`,
    allRows: scope.allRows,
    snapshot: scope.kind !== 'insert' || overwrites,
  };
}

/**
 * Database errors of the write role as a statement — not a server error. A violated constraint is named
 * after the field, not after its hash name (`toRecordError`, as with the form).
 */
function writeError(err: unknown, table?: CollectionTable): unknown {
  const e = err as { code?: string; message?: string };
  if (!e.code) return err;
  if (table && e.code.startsWith('23')) {
    const mapped = toRecordError(err, table);
    if (mapped instanceof RecordValidationError) {
      return new AppError(400, 'VALIDATION_FAILED', mapped.errors.join('; '));
    }
  }
  if (e.code === '42501') {
    return new AppError(403, 'FORBIDDEN', `The app's write role may not do this: ${e.message}`);
  }
  if (e.code === '55P03') {
    return new AppError(
      409,
      'CONFLICT',
      'The table is locked by another change — try again shortly'
    );
  }
  if (e.code === '57014') {
    return new AppError(400, 'BAD_REQUEST', `The statement took longer than ${STATEMENT_TIMEOUT}`);
  }
  if (/^(22|23|42)/.test(e.code)) return new AppError(400, 'QUERY_ERROR', e.message ?? 'SQL error');
  return err;
}

async function writer(appId: number) {
  const c = await connectAppWriter(appId);
  if (!c) {
    throw new AppError(
      409,
      'CONFLICT',
      'Writing in the console needs per-app database roles (APP_DB_ROLE_SECRET) — without them it would run with access to every app'
    );
  }
  return c;
}

/** The preview: how many rows would the statement hit? Executed and rolled back. */
export async function planConsoleWrite(appId: number, sql: string): Promise<WritePlan> {
  const a = await analyse(appId, sql);
  const c = await writer(appId);
  try {
    await c.query('BEGIN');
    await c.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
    await c.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    const res = await c.query(sql).catch((err: unknown) => {
      throw writeError(err, a.table);
    });
    return {
      kind: a.kind,
      table: a.display,
      allRows: a.allRows,
      snapshot: a.snapshot,
      rowCount: res.rowCount ?? 0,
    };
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    c.release();
  }
}

/** Execute — with confirmation, snapshot and log. */
export async function runConsoleWrite(
  appId: number,
  sql: string,
  opts: { confirmTable?: string; username: string }
): Promise<WritePlan & { snapshotId?: number }> {
  const a = await analyse(appId, sql);
  if (a.allRows && opts.confirmTable !== a.display) {
    throw new AppError(
      409,
      'CONFLICT',
      `This statement changes ALL rows of '${a.display}' — type the table name to confirm`,
      { confirm: 'table', table: a.display }
    );
  }
  const c = await writer(appId);
  let snapshotId: number | undefined;
  try {
    if (a.snapshot) {
      const snap = await snapshotTable(pool, {
        appId: a.table.appId,
        collection: a.table.collection,
        ident: a.table.ident,
        schema: a.table.schema,
        reason: 'console',
        createdBy: opts.username,
      });
      snapshotId = snap?.id;
    }
    await c.query('BEGIN');
    await c.query(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT}'`);
    await c.query(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
    // Author for the history via trigger (ADR 0213).
    await c.query("SELECT set_config('morfira.user', $1, true)", [opts.username]);
    const res = await c.query(sql);
    await c.query('COMMIT');
    const rowCount = res.rowCount ?? 0;
    await audit({
      appId,
      username: opts.username,
      action: 'write',
      objectType: 'db_console',
      objectId: a.display,
      after: {
        sql,
        kind: a.kind,
        rowCount,
        ...(snapshotId !== undefined ? { snapshotId } : {}),
      },
    });
    return {
      kind: a.kind,
      table: a.display,
      allRows: a.allRows,
      snapshot: a.snapshot,
      rowCount,
      ...(snapshotId !== undefined ? { snapshotId } : {}),
    };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    // Nothing written — the snapshot beforehand would only be noise in the recycle bin.
    if (snapshotId !== undefined)
      await deleteSnapshot(a.table.appId, snapshotId).catch(() => false);
    throw writeError(err, a.table);
  } finally {
    c.release();
  }
}
