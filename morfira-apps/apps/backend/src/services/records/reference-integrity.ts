import { pool } from '../../db/pool.js';
import { recordSource, resolveCollectionTable } from './collection-table.js';
import type { RecordField } from '@morfira/zod-schemas';

/**
 * Who points to this record? (Reference integrity, ADR 0030 — the last open item of the
 * reference field type.)
 *
 * **Advisory, not blocking** — deliberately, and for the same reason as the missing
 * existence check on write: the record store does not enforce referential integrity. If it
 * suddenly did so here, the behavior would be self-contradictory (a reference to a record that
 * never existed is allowed, but deleting the target is not?) and a cleanup deletion
 * of test data would become impossible. The platform handles comparable places the same way: the
 * usage search (ADR 0056) is advisory, and so is the live linter.
 *
 * What this check delivers is the number — the decision is made by the human beforehand.
 */

export interface IncomingReference {
  /** Collection the references come from. */
  collection: string;
  /** Field that carries the reference. */
  field: string;
  count: number;
  /** Up to 5 example keys — enough to look up, without bloating the answer. */
  examples: string[];
}

const EXAMPLE_LIMIT = 5;

interface SchemaRow {
  collection: string;
  fields: unknown;
}

/** Reference fields of a stored schema that point to `target`. */
function referencingFields(fields: unknown, target: string): string[] {
  if (!Array.isArray(fields)) return [];
  return (fields as RecordField[])
    .filter((f) => f?.type === 'reference' && f.reference?.collection === target)
    .map((f) => f.name)
    .filter((name): name is string => typeof name === 'string');
}

/**
 * Finds all records of the app that point to `collection`/`recordKey` via a **declared**
 * reference field.
 *
 * The basis is the collection schemas: only what is declared as a relationship is found. A
 * collection that merely happens to hold the key in a text field deliberately does not show up —
 * otherwise the number would be arbitrary and thus worthless.
 */
export async function findIncomingReferences(
  appId: number,
  collection: string,
  recordKey: string
): Promise<IncomingReference[]> {
  const schemas = await pool.query<SchemaRow>(
    'SELECT collection, fields FROM app.application_record_schema WHERE app_id = $1',
    [appId]
  );

  const targets: Array<{ collection: string; field: string }> = [];
  for (const row of schemas.rows) {
    for (const field of referencingFields(row.fields, collection)) {
      targets.push({ collection: row.collection, field });
    }
  }
  if (targets.length === 0) return [];

  const results = await Promise.all(
    targets.map(async ({ collection: source, field }) => {
      const table = await resolveCollectionTable(pool, appId, source);
      if (!table) return { collection: source, field, count: 0, examples: [] as string[] };
      const res = await pool.query<{ record_key: string; total: string }>(
        `SELECT record_key, COUNT(*) OVER () AS total
         FROM ${recordSource(table)} r
         WHERE data->>$1 = $2
         ORDER BY updated_at DESC LIMIT ${EXAMPLE_LIMIT}`,
        [field, recordKey]
      );
      return {
        collection: source,
        field,
        count: Number(res.rows[0]?.total ?? 0),
        examples: res.rows.map((r) => r.record_key),
      };
    })
  );
  return results.filter((r) => r.count > 0);
}
