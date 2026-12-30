import { REFERENCE_LABEL_SUFFIX } from '@morfira/builder-shared';
import type { RecordField, RecordLookup } from '@morfira/zod-schemas';

/**
 * Derive lookups from the reference fields of a collection schema (data model assistant —
 * the read path of the reference type). **Pure**, without DB.
 *
 * This closes the circle that ADR 0030 opened with the reference field type: the relationship
 * is declared in the schema, but on **reading** it was still configured by hand on every single
 * element as `lookups` — the same statement in two places, with the familiar result that
 * one of them eventually no longer matches. Now it falls out of the declaration.
 *
 * **Opt-in** (`resolveReferences` on the data source), not automatic: every lookup is an
 * additional query, and a table that only needs the foreign keys should not pay for it. Manually
 * configured lookups take precedence — whoever deliberately resolves a relationship differently
 * (other target field, other projection) is not overruled.
 */

/** Target key of the resolved record if no display field is declared. */
export const REF_SUFFIX = '_ref';
/** Target key of the plain display value if `display` is declared — shared with table and checks. */
export const LABEL_SUFFIX = REFERENCE_LABEL_SUFFIX;

/** A reference to flatten: `<field>_ref.<display>` becomes `<field>_label`. */
export interface ReferenceLabel {
  /** Intermediate key under which `resolveLookups` stores the target record. */
  from: string;
  /** Final key of the display value. */
  to: string;
  /** Field in the target record that carries the display value. */
  field: string;
  /** The reference field in the own record (the foreign key). */
  ref: string;
  /** The target table of the reference — needed to filter or sort by the label in SQL. */
  collection: string;
}

export interface DerivedLookups {
  lookups: RecordLookup[];
  labels: ReferenceLabel[];
}

/**
 * Derives a lookup per reference field. With `display` the **plain display value** ends up under
 * `<field>_label` (directly usable in a table column); without `display` the whole
 * target record under `<field>_ref`. Two forms instead of one, because both cases are real: the
 * table wants a name, the detail view the record.
 *
 * `existing` are the manually configured lookups — their `field` is skipped.
 */
export function deriveReferenceLookups(
  fields: RecordField[],
  existing: RecordLookup[] = []
): DerivedLookups {
  const taken = new Set(existing.map((l) => l.field));
  const lookups: RecordLookup[] = [];
  const labels: ReferenceLabel[] = [];

  for (const field of fields) {
    if (field.type !== 'reference') continue;
    const target = field.reference?.collection;
    if (!target || taken.has(field.name)) continue;

    const display = field.reference?.display;
    // Always `_ref` first — with `display` this becomes `_label` below (the intermediate key is dropped).
    const as = `${field.name}${REF_SUFFIX}`;
    lookups.push({
      field: field.name,
      collection: target,
      as,
      ...(display ? { fields: [display] } : {}),
    });
    if (display) {
      labels.push({
        from: as,
        to: `${field.name}${LABEL_SUFFIX}`,
        field: display,
        ref: field.name,
        collection: target,
      });
    }
  }
  return { lookups, labels };
}

/**
 * Flattens the resolved target records to their display value. The intermediate key is dropped
 * in the process — a cell with `{"name":"Muster GmbH"}` would be unusable for a table, and leaving
 * both side by side would only double the payload.
 */
export function applyReferenceLabels(
  rows: Array<Record<string, unknown>>,
  labels: Array<Pick<ReferenceLabel, 'from' | 'to' | 'field'>>
): void {
  if (labels.length === 0) return;
  for (const row of rows) {
    for (const label of labels) {
      const resolved = row[label.from];
      row[label.to] =
        resolved && typeof resolved === 'object'
          ? ((resolved as Record<string, unknown>)[label.field] ?? null)
          : null;
      delete row[label.from];
    }
  }
}
