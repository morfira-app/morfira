import type { InferSchemaRequest } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { recordSource, resolveCollectionTable } from './collection-table.js';
import { AppError } from '../../middleware/error-handler.js';
import { parseFile } from '../file-parsers/service.js';
import { introspectSchema } from '../schema-introspect.js';
import {
  inferSchemaFromColumns,
  inferSchemaFromRows,
  inferNote,
  type SchemaInference,
} from './schema-infer.js';

/**
 * Source connection of the schema inference (data model assistant, phase 1): fetches the sample data
 * or columns and passes them to the **pure** inferrer (`schema-infer.ts`). The separation
 * is deliberate — the inference rules stay unit-testable without a DB, only the fetching lives here.
 *
 * All three sources are purely read-only. What comes back is a suggestion; it is written
 * only via `saveCollectionSchema` (endpoint `PUT …/records/schemas/:collection` or the
 * agent tool `define_collection`).
 */

/** Maximum number of existing records read — the inference additionally caps at its own limit. */
const COLLECTION_SAMPLE_LIMIT = 1000;

export async function inferSchemaForApp(
  appId: number,
  request: InferSchemaRequest
): Promise<SchemaInference> {
  switch (request.source) {
    case 'file':
      return inferFromFile(request.format, request.content);
    case 'table':
      return inferFromTable(appId, request.table, request.dbSchema, request.connectorId);
    case 'collection':
      return inferFromCollection(appId, request.collection);
  }
}

async function inferFromFile(format: string, content: string): Promise<SchemaInference> {
  let rows: Array<Record<string, unknown>>;
  try {
    const records = await parseFile(format, content);
    rows = records.map((r) => r.data);
  } catch (err) {
    // An unreadable upload is an input of the user, not a server error — it goes back with the
    // parser message that says what the problem was (same handling as on import).
    const message = err instanceof Error ? err.message : String(err);
    throw new AppError(400, 'IMPORT_FAILED', message);
  }
  const result = inferSchemaFromRows(rows);
  if (result.fields.length === 0) {
    result.notes.push(inferNote('fileEmpty', 'The file contains no rows that can be evaluated.'));
  }
  return result;
}

async function inferFromTable(
  appId: number,
  table: string,
  dbSchema?: string,
  connectorId?: number
): Promise<SchemaInference> {
  const introspection = await introspectSchema(appId, connectorId);
  const matches = introspection.tables.filter(
    (t) => t.name === table && (dbSchema === undefined || t.schema === dbSchema)
  );
  const found = matches[0];
  if (!found) {
    throw new AppError(
      404,
      'NOT_FOUND',
      `Table '${dbSchema ? `${dbSchema}.` : ''}${table}' not found in the introspected schema`
    );
  }

  const result = inferSchemaFromColumns(found.columns);
  if (matches.length > 1) {
    result.notes.push(
      inferNote(
        'tableInSchemas',
        `The table name occurs in ${matches.length} schemas — '${found.schema}' was evaluated. 'dbSchema' selects one.`,
        { count: matches.length, schema: found.schema }
      )
    );
  }
  // Foreign keys are the most interesting piece of information of the introspection — and since the
  // reference field type exists, the relationship can be taken over instead of merely mentioned: the
  // column becomes `reference` to the target table. The hint stays, because the target collection must
  // first exist in the record store (the table of the source DB is not automatically a
  // collection of this app) — that is a decision, not an inference.
  for (const fk of introspection.foreignKeys) {
    if (fk.table !== found.name || (dbSchema !== undefined && fk.schema !== dbSchema)) continue;
    const field = result.fields.find((f) => f.label === fk.column);
    if (field) {
      field.type = 'reference';
      field.reference = { collection: fk.refTable };
    }
    result.notes.push(
      inferNote(
        'foreignKey',
        `Points to ${fk.refTable}.${fk.refColumn} in the source — taken over as a reference to the collection '${fk.refTable}'. This collection must exist in the app; the display field of the selection is still to be set.`,
        { target: `${fk.refTable}.${fk.refColumn}`, collection: fk.refTable },
        field?.name ?? fk.column
      )
    );
  }
  return result;
}

async function inferFromCollection(appId: number, collection: string): Promise<SchemaInference> {
  const table = await resolveCollectionTable(pool, appId, collection);
  const res = table
    ? await pool.query<{ data: Record<string, unknown> | null }>(
        `SELECT data FROM ${recordSource(table)} r ORDER BY updated_at DESC LIMIT $1`,
        [COLLECTION_SAMPLE_LIMIT]
      )
    : { rows: [] as Array<{ data: Record<string, unknown> | null }> };
  const result = inferSchemaFromRows(res.rows.map((r) => r.data ?? {}));
  if (res.rows.length === 0) {
    result.notes.push(
      inferNote(
        'collectionEmpty',
        `The collection '${collection}' holds no records yet — there is nothing to derive fields from.`,
        { collection }
      )
    );
  }
  return result;
}
