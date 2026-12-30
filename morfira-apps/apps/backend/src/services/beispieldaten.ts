import type { AppBundle, CollectionSchemaInput } from '@morfira/zod-schemas';
import type { ImportDeactivation } from './import-vertrauen.js';
import { loeseDatumsausdruecke } from './records/datums-ausdruecke.js';
import { validateAndCoerce } from './records/record-schema.js';

/**
 * Which values of a template's sample data fit their tables (ADR 0638).
 *
 * Sample data is for illustration: a field the table does not have and a value its field rule does not
 * accept are dropped instead of tipping over the import (ADR 0401). Until ADR 0638 that happened in
 * silence — a template from another version lost a column of its sample data, and the new app looked
 * as if nobody had ever filled it. Now each loss is counted per field and reported, by the import **and**
 * in advance by the preview of the file: one calculation for both.
 */

export interface DroppedValue {
  field: string;
  reason: 'unknown_field' | 'invalid_value';
  value: unknown;
  /** What the field rule said (English, for log and API). */
  message?: string;
}

/** Nothing was entered — dropping it loses nothing. */
const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === '';

/** Checks one sample row against the table: what is written, and what does not fit. Pure. */
export function checkSampleRow(
  schema: CollectionSchemaInput,
  row: Record<string, unknown>,
  today: string
): { values: Record<string, unknown>; dropped: DroppedValue[] } {
  const known = new Set(schema.fields.map((f) => f.name));
  const values: Record<string, unknown> = {};
  const dropped: DroppedValue[] = [];
  for (const [field, value] of Object.entries(row)) {
    if (!known.has(field)) {
      if (!isEmpty(value)) dropped.push({ field, reason: 'unknown_field', value });
      continue;
    }
    try {
      // Values are never reinterpreted by Postgres (`03.08.2014` would be 8 March under MDY).
      const resolved = loeseDatumsausdruecke({ [field]: value }, today);
      Object.assign(values, validateAndCoerce(schema, resolved, { isInsert: false }));
    } catch (err) {
      // Does not fit — also a date expression that is not understood.
      dropped.push({
        field,
        reason: 'invalid_value',
        value,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { values, dropped };
}

const MAX_EXAMPLE_CHARS = 60;

/** A dropped value as a person reads it in the report — one line, shortened. */
function exampleOf(value: unknown): string {
  const text = (typeof value === 'string' ? value : JSON.stringify(value)).replace(/\s+/g, ' ');
  return text.length > MAX_EXAMPLE_CHARS ? `${text.slice(0, MAX_EXAMPLE_CHARS - 1)}…` : text;
}

/** Collects dropped values into one entry per table, field and reason, with a count and an example. */
export class DroppedValues {
  private readonly entries = new Map<string, ImportDeactivation & { count: number }>();

  add(collection: string, dropped: readonly DroppedValue[]): void {
    for (const d of dropped) {
      const key = `${collection}\n${d.field}\n${d.reason}`;
      const known = this.entries.get(key);
      if (known) {
        known.count++;
        continue;
      }
      this.entries.set(key, {
        kind: 'sample_value',
        name: `${collection}.${d.field}`,
        reasons: [d.reason],
        count: 1,
        example: exampleOf(d.value),
        ...(d.message ? { detail: d.message } : {}),
      });
    }
  }

  list(): ImportDeactivation[] {
    return [...this.entries.values()];
  }
}

/**
 * What the sample data of a bundle would lose here — for the preview, without a database. Rows for a
 * table the bundle does not describe are no loss: the creation fails on them with an error of its own.
 */
export function droppedSampleValues(
  bundle: Pick<AppBundle, 'recordSchemas' | 'sampleRecords'>,
  today: string
): ImportDeactivation[] {
  const schemas = new Map(
    (bundle.recordSchemas ?? []).map((rs) => [
      rs.collection,
      { fields: rs.fields } as CollectionSchemaInput,
    ])
  );
  const dropped = new DroppedValues();
  for (const set of bundle.sampleRecords ?? []) {
    const schema = schemas.get(set.collection);
    if (!schema) continue;
    for (const row of set.rows) {
      dropped.add(set.collection, checkSampleRow(schema, row, today).dropped);
    }
  }
  return dropped.list();
}
