import type { SchemaChange, TypeConversionReading } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { columnIdent, recordSource, resolveCollectionTable } from './collection-table.js';
import { columnType } from './ddl.js';
import {
  analyseConversion,
  readDistinctValues,
  type ColumnKind,
  type ConversionSample,
  type DistinctValue,
} from './type-conversion.js';

/**
 * Impact preview of a schema change (data model assistant, phase 3): counts for every
 * classified change **how many existing records it affects**.
 *
 * The reason is the gap that ADR 0030 leaves open: `saveCollectionSchema` replaces the schema,
 * the data stays. Whoever adds `required` afterwards never learns that 12 of 412
 * records violate it — the check only applies on the next write, and until then
 * a broken model looks like a valid one. This measurement turns that into a number **before**
 * saving.
 *
 * Purely read-only. Everything parameterized; field names travel as `$n` value in `data->>$n`, never as
 * concatenated text (coding rule 22).
 *
 * Since ADR 0211 it counts on the real table (projection `recordSource`) — and with consequences that
 * did not exist before: a removed field is a **dropped column**, a type change **empties**
 * what does not fit. The DDL service saves both only after confirmation (`confirmLoss`); this number
 * is the basis for that.
 */

export interface ChangeImpact {
  change: SchemaChange;
  /** Number of affected records (0 = the change is harmless for the existing data). */
  affected: number;
  /** Up to 5 example keys — enough to look up, without bloating the answer. */
  examples: string[];
  /**
   * Can the existing data be carried along? `rename` and `default` can be applied losslessly;
   * for `required`/`unique`/type change there is no automatically right answer — there the
   * number is the statement, not the repair.
   */
  backfillable: boolean;
  /**
   * Only for a type change (ADR 0267): what each reading does with the existing data. `affected` is then the
   * loss of the recommended reading — the one that is saved with when no choice is made.
   */
  conversion?: ConversionPreview;
}

export interface ConversionPreview {
  from: ColumnKind;
  to: ColumnKind;
  emptied: number;
  recommended: TypeConversionReading | null;
  ambiguous: boolean;
  readings: Array<{
    reading: TypeConversionReading | null;
    converted: number;
    lost: number;
    samples: ConversionSample[];
    failures: DistinctValue[];
  }>;
}

export interface SchemaImpact {
  collection: string;
  /** Records of the collection in total — reference size for every number below. */
  totalRecords: number;
  impacts: ChangeImpact[];
}

const EXAMPLE_LIMIT = 5;

/** Counts records for a condition over `data` and delivers a few example keys with it. */
async function countWhere(
  source: string,
  condition: string,
  params: unknown[]
): Promise<{ affected: number; examples: string[] }> {
  const res = await pool.query<{ record_key: string; total: string }>(
    `SELECT record_key, COUNT(*) OVER () AS total
     FROM ${source} r
     WHERE ${condition}
     ORDER BY updated_at DESC LIMIT ${EXAMPLE_LIMIT}`,
    params
  );
  return {
    affected: Number(res.rows[0]?.total ?? 0),
    examples: res.rows.map((r) => r.record_key),
  };
}

async function measureChange(
  source: string,
  ident: string,
  change: SchemaChange
): Promise<ChangeImpact> {
  const none = { affected: 0, examples: [] as string[] };

  switch (change.kind) {
    case 'field_renamed': {
      // The column is renamed — the values move along (RENAME COLUMN). What is counted is how many
      // it affects.
      const result = await countWhere(source, 'data ? $1', [change.previousName ?? '']);
      return { change, ...result, backfillable: true };
    }
    case 'field_removed': {
      // The column is dropped — these values are lost (only after confirmation).
      const result = await countWhere(source, 'data ? $1', [change.field]);
      return { change, ...result, backfillable: false };
    }
    case 'required_added': {
      const result = await countWhere(source, `NOT (data ? $1)`, [change.field]);
      return { change, ...result, backfillable: false };
    }
    case 'unique_added': {
      const result = await countWhere(
        source,
        `data ? $1 AND data->>$1 IN (
           SELECT data->>$1 FROM ${source} d WHERE data ? $1 GROUP BY 1 HAVING COUNT(*) > 1)`,
        [change.field]
      );
      return { change, ...result, backfillable: false };
    }
    case 'type_changed': {
      // The same calculation with which the DDL service converts (`type-conversion.ts`, ADR 0267): read via the
      // real column, converted per reading. What the chosen reading does not accept becomes empty.
      const from = columnType(change.from ?? 'text');
      const to = columnType(change.to ?? 'text');
      if (from === to) return { change, ...none, backfillable: false };
      const values = await readDistinctValues(pool, ident, columnIdent(change.field), from);
      const a = analyseConversion(values, from, to);
      const chosen = a.outcomes.find((o) => o.reading === a.recommended) ?? a.outcomes[0]!;
      return {
        change,
        affected: chosen.lost,
        examples: chosen.failures.map((f) => f.value),
        backfillable: false,
        conversion: {
          from,
          to,
          emptied: a.emptied,
          recommended: a.recommended,
          ambiguous: a.ambiguous,
          readings: a.outcomes.map(({ mapping: _mapping, ...rest }) => rest),
        },
      };
    }
    case 'option_removed': {
      const result = await countWhere(source, `data->>$1 = ANY($2::text[])`, [
        change.field,
        change.removedOptions ?? [],
      ]);
      return { change, ...result, backfillable: false };
    }
    case 'unique_group_added': {
      // Unique combination (ADR 0302): every record is affected that shares its combination with
      // another one — empty values counted as equal, like `UNIQUE NULLS NOT DISTINCT`.
      const felder = change.groupFields ?? [];
      if (felder.length < 2) return { change, ...none, backfillable: false };
      const gleich = felder
        .map((_f, i) => `d.data->>$${i + 1} IS NOT DISTINCT FROM r.data->>$${i + 1}`)
        .join(' AND ');
      const result = await countWhere(
        source,
        `EXISTS (SELECT 1 FROM ${source} d WHERE d.record_key <> r.record_key AND ${gleich})`,
        felder
      );
      return { change, ...result, backfillable: false };
    }
    case 'limits_changed': {
      // Value limits (ADR 0300): the column is already typed, so `data->>field` is readable as its type.
      // What is counted is what the new constraint would reject — then the DDL service rejects.
      const l = change.limits ?? {};
      const kind = columnType(change.to ?? 'text');
      const parts: string[] = [];
      const params: unknown[] = [change.field];
      if (l.maxLength !== undefined && kind === 'text') {
        params.push(l.maxLength);
        parts.push(`char_length(data->>$1) > $${params.length}`);
      }
      if (kind !== 'text' && kind !== 'boolean') {
        for (const [bound, op] of [
          [l.min, '<'],
          [l.max, '>'],
        ] as const) {
          if (bound === undefined) continue;
          params.push(String(bound));
          parts.push(`(data->>$1)::${kind} ${op} $${params.length}::${kind}`);
        }
      }
      if (parts.length === 0) return { change, ...none, backfillable: false };
      const condition = `data->>$1 IS NOT NULL AND (${parts.join(' OR ')})`;
      const result = await countWhere(source, condition, params);
      return { change, ...result, backfillable: false };
    }
    default:
      // `field_added`, `key_field_changed` and `auto_changed` affect only future records
      // (the gaps of a field that just became automatic are filled by the DDL service, ADR 0259).
      return { change, ...none, backfillable: false };
  }
}

export async function measureSchemaImpact(
  appId: number,
  collection: string,
  changes: SchemaChange[]
): Promise<SchemaImpact> {
  const table = await resolveCollectionTable(pool, appId, collection);
  const zero = () =>
    changes.map((change) => ({
      change,
      affected: 0,
      examples: [] as string[],
      backfillable: false,
    }));
  if (!table) return { collection, totalRecords: 0, impacts: zero() };

  const source = recordSource(table);
  const totalRes = await pool.query<{ n: string }>(`SELECT COUNT(*) AS n FROM ${source} r`);
  const total = Number(totalRes.rows[0]?.n ?? 0);

  // Without records every impact is zero — the measurement is unnecessary, and the most common case
  // (new collection under construction) costs no query.
  if (total === 0) return { collection, totalRecords: 0, impacts: zero() };

  // Renames: the projection still knows the old column names, so `field_renamed` measures
  // under `previousName` and everything else under the old name of the renamed field.
  const renamedFrom = new Map(
    changes
      .filter((c) => c.kind === 'field_renamed')
      .map((c) => [c.field, c.previousName ?? c.field])
  );
  // If a field becomes required and automatic at the same time (ADR 0259), the DDL service fills its gaps with
  // numbers before the requirement applies — then no row stays without a value.
  const autoFields = new Set(changes.filter((c) => c.kind === 'auto_changed').map((c) => c.field));
  const impacts = await Promise.all(
    changes.map((change) =>
      change.kind === 'required_added' && autoFields.has(change.field)
        ? Promise.resolve({ change, affected: 0, examples: [] as string[], backfillable: true })
        : measureChange(
            source,
            table.ident,
            change.kind === 'field_renamed'
              ? change
              : {
                  ...change,
                  field: renamedFrom.get(change.field) ?? change.field,
                  // A combination measures under the old name of each renamed field (ADR 0302).
                  ...(change.groupFields
                    ? { groupFields: change.groupFields.map((f) => renamedFrom.get(f) ?? f) }
                    : {}),
                }
          ).then((impact) => ({ ...impact, change }))
    )
  );
  return { collection, totalRecords: total, impacts };
}
