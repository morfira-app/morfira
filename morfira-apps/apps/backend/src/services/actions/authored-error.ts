import { createRequire } from 'node:module';

import { pool } from '../../db/pool.js';
import {
  COLLECTION_NAME_PATTERN,
  collectionTableBySchema,
  toRecordError,
  type CollectionTable,
} from '../records/collection-table.js';
import { RecordValidationError } from '../records/record-schema.js';
import { sqlState, withDatabaseParts } from '../database-error.js';
import { schrittFehlerInfo } from '../schritt-fehler-sicht.js';

/**
 * What a rejected **authored** statement (`query`/`write` step) tells the person who pressed the button
 * (ADR 0641).
 *
 * Occasion: a craftsman booked the same hours twice and read `duplicate key value violates unique
 * constraint "c_3db256b57ca21c0a4dc2f98b"`. The record steps have translated their constraints for a
 * long time (`toRecordError`); authored SQL writes the same tables and passed the text of Postgres on.
 *
 * - A violated constraint or an own rule of a table (`AK…`) becomes the finding of the data model — the
 *   same one a form gets, with the labels of the fields. Does it name no field (an index or a check
 *   somebody wrote by hand, a record still in use), the text of Postgres stays with it for admins.
 * - Everything else keeps its error, but carries parts (ADR 0440): the sentence for the person, the
 *   text of Postgres for admins only.
 *
 * Never throws: a lookup that fails leaves the original error.
 */
export async function explainAuthoredError(
  err: unknown,
  sql: string,
  appId: number
): Promise<unknown> {
  const e = err as { code?: unknown; schema?: unknown; table?: unknown } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  if (/^(23|AK)/.test(code) || code === '42501') {
    const table = await tableOf(e ?? {}, sql, appId).catch(() => null);
    // A rule of the data model explains itself even without its table — only the labels are missing.
    const known = table ?? (code.startsWith('AK') ? NO_TABLE : null);
    const translated = known ? toRecordError(err, known) : err;
    if (translated !== err) return withDatabaseText(translated, err);
  }
  return withDatabaseParts(err);
}

/** Adds the text of Postgres to a finding that names no field — otherwise the sentence says it all. */
function withDatabaseText(translated: unknown, err: unknown): unknown {
  // A rule of the data model (`AK…`) speaks for itself, with the words of whoever wrote it.
  if (!(translated instanceof RecordValidationError) || !sqlState(err)?.startsWith('23'))
    return translated;
  const info = translated.issues.some((i) => i.field !== undefined)
    ? undefined
    : schrittFehlerInfo(translated);
  return info
    ? Object.assign(translated, { info: { ...info, gegenstelle: (err as Error).message } })
    : translated;
}

const NO_TABLE: CollectionTable = {
  appId: 0,
  collection: '',
  dbSchema: '',
  ident: '',
  schema: { collection: '', fields: [] },
};

/**
 * The table a rejection is about. For a constraint Postgres names it. The rules of the data model
 * (locked, status chain, rule across rows) come from a trigger, whose error names no table — there it is
 * the one the statement writes.
 */
async function tableOf(
  e: { schema?: unknown; table?: unknown },
  sql: string,
  appId: number
): Promise<CollectionTable | null> {
  if (typeof e.schema === 'string' && typeof e.table === 'string') {
    return collectionTableBySchema(pool, e.schema, e.table);
  }
  const target = writtenTable(sql);
  if (!target || !(appId > 0)) return null;
  const schema =
    target.schema ??
    (
      await pool.query<{ db_schema: string | null }>(
        'SELECT db_schema FROM app.application WHERE id = $1',
        [appId]
      )
    ).rows[0]?.db_schema;
  return schema ? collectionTableBySchema(pool, schema, target.name) : null;
}

const require = createRequire(import.meta.url);
const { Parser } = require('node-sql-parser/build/postgresql') as {
  Parser: new () => { tableList: (sql: string, opt?: object) => string[] };
};
const parser = new Parser();

/** The one table a statement writes — `null` if it writes none, several or the parser gives up. */
export function writtenTable(sql: string): { schema: string | null; name: string } | null {
  let entries: string[];
  try {
    entries = parser.tableList(sql, { database: 'PostgresQL' });
  } catch {
    return null;
  }
  const written = new Set(
    entries.filter((x) => /^(insert|update|delete)::/.test(x)).map((x) => x.replace(/^\w+::/, ''))
  );
  if (written.size !== 1) return null;
  const [schema, name] = [...written][0]!.split('::');
  if (!name || !COLLECTION_NAME_PATTERN.test(name)) return null;
  return { schema: schema && schema !== 'null' ? schema : null, name };
}
