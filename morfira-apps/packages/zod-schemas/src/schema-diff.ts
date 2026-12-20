import { z } from 'zod';
import { collectionSchemaSchema, uniqueGroupKey } from './record.js';
import type { CollectionSchemaInput, RecordField, RecordFieldType } from './record.js';
import { hasLimits, limitsKey } from './field-limits.js';

/**
 * Schema change as a diff (data model assistant, phase 3) — **pure**, in `zod-schemas`, because
 * editor and server need the same classification: one displays it, the other measures it
 * against the data.
 *
 * The motivation: `saveCollectionSchema` replaces the schema and leaves the records untouched.
 * A renamed field therefore does not mean “column is now called differently”, but “column is empty,
 * the values sit under the old key” — and a later `required` applies only to
 * future writes, while the existing data silently violates it. Exactly this
 * difference between “schema changed” and “data changed” is what the diff makes visible.
 *
 * **A comparison of two schemas cannot detect renames** — `{old}` → `{new}` looks
 * like “removed + added”. The editor, in contrast, knows for sure (the row identity is preserved while
 * typing), so renames travel along as **information from the caller** instead of being guessed.
 */

/** Rename reported by the caller (editor: same row, new name). */
export const fieldRenameSchema = z.object({
  from: z.string().min(1).max(100),
  to: z.string().min(1).max(100),
});
export type FieldRename = z.infer<typeof fieldRenameSchema>;

export type SchemaChangeKind =
  | 'field_added'
  | 'field_removed'
  | 'field_renamed'
  | 'required_added'
  | 'unique_added'
  | 'type_changed'
  | 'option_removed'
  | 'key_field_changed'
  | 'auto_changed'
  | 'limits_changed'
  | 'unique_group_added'
  | 'protection_changed';

export interface SchemaChange {
  kind: SchemaChangeKind;
  /** Field name in the NEW schema (for `field_removed`: the old one). */
  field: string;
  /** Previous name (only `field_renamed`). */
  previousName?: string;
  from?: RecordFieldType;
  to?: RecordFieldType;
  /** Removed choice values (only `option_removed`). */
  removedOptions?: string[];
  /** The fields of the new combination (only `unique_group_added`, ADR 0302), in the new schema. */
  groupFields?: string[];
  /** The new limits (only `limits_changed`, ADR 0300) — the preview measures the existing data against them. */
  limits?: { min?: number | string; max?: number | string; maxLength?: number };
  /**
   * Can this change **silently** invalidate existing records? Controls whether the preview must
   * query the data at all — and what is highlighted in the UI.
   */
  touchesData: boolean;
}

function byName(fields: RecordField[]): Map<string, RecordField> {
  return new Map(fields.map((f) => [f.name, f]));
}

/**
 * Compares two schema states. `renames` lifts pairs out of “removed + added” and
 * turns them into a rename — the only case in which the data loses its reference
 * without any action.
 */
export function diffCollectionSchema(
  before: CollectionSchemaInput | null,
  after: CollectionSchemaInput,
  renames: FieldRename[] = []
): SchemaChange[] {
  // Without a predecessor everything is new — and nothing can invalidate existing data.
  if (before === null) {
    return after.fields.map((f) => ({ kind: 'field_added', field: f.name, touchesData: false }));
  }

  const changes: SchemaChange[] = [];
  const oldFields = byName(before.fields);
  const newFields = byName(after.fields);

  // Only renames that fit the diff count (old gone, new present) — a reported rename
  // onto a field that already existed would be a mix-up and would otherwise overwrite data.
  const applied = renames.filter(
    (r) => oldFields.has(r.from) && newFields.has(r.to) && !oldFields.has(r.to)
  );
  const renamedFrom = new Set(applied.map((r) => r.from));
  const renamedTo = new Map(applied.map((r) => [r.to, r.from]));

  for (const rename of applied) {
    changes.push({
      kind: 'field_renamed',
      field: rename.to,
      previousName: rename.from,
      touchesData: true,
    });
  }

  for (const [name] of oldFields) {
    if (!newFields.has(name) && !renamedFrom.has(name)) {
      // The values stay in `data` (unknown fields travel along) — they are no longer visible.
      // No data loss, but a decision: keep or clean up.
      changes.push({ kind: 'field_removed', field: name, touchesData: true });
    }
  }

  for (const [name, next] of newFields) {
    const previousName = renamedTo.get(name);
    const prev = oldFields.get(previousName ?? name);
    if (!prev) {
      if (previousName === undefined) {
        changes.push({ kind: 'field_added', field: name, touchesData: false });
      }
      continue;
    }

    if (prev.type !== next.type) {
      changes.push({
        kind: 'type_changed',
        field: name,
        from: prev.type,
        to: next.type,
        touchesData: true,
      });
    }
    if (next.required === true && prev.required !== true) {
      changes.push({ kind: 'required_added', field: name, touchesData: true });
    }
    if (next.unique === true && prev.unique !== true) {
      changes.push({ kind: 'unique_added', field: name, touchesData: true });
    }
    // Auto value (ADR 0259) on, off or different: no data loss, but a statement about every
    // future creation — and when switching on, the counter continues from the existing data.
    if (JSON.stringify(prev.auto ?? null) !== JSON.stringify(next.auto ?? null)) {
      changes.push({ kind: 'auto_changed', field: name, touchesData: false });
    }
    // Value limits (ADR 0300): a new or tighter limit can violate the existing data — then
    // the database rejects the constraint. Limits that are dropped invalidate nothing.
    if (limitsKey(prev) !== limitsKey(next) || (hasLimits(next) && prev.type !== next.type)) {
      changes.push({
        kind: 'limits_changed',
        field: name,
        to: next.type,
        limits: {
          ...(next.min !== undefined ? { min: next.min } : {}),
          ...(next.max !== undefined ? { max: next.max } : {}),
          ...(next.maxLength !== undefined ? { maxLength: next.maxLength } : {}),
        },
        touchesData: hasLimits(next),
      });
    }
    const removedOptions = (prev.options ?? []).filter((o) => !(next.options ?? []).includes(o));
    if (next.type === 'select' && removedOptions.length > 0) {
      changes.push({ kind: 'option_removed', field: name, removedOptions, touchesData: true });
    }
  }

  // Unique combinations (ADR 0302): new is what did not exist before — read with the old names
  // of renamed fields. A new combination can fail on existing data (duplicates).
  const neuerName = (n: string) => applied.find((r) => r.from === n)?.to ?? n;
  const vorher = new Set(
    (before.uniqueGroups ?? []).map((g) => uniqueGroupKey(g.fields.map(neuerName)))
  );
  for (const g of after.uniqueGroups ?? []) {
    if (vorher.has(uniqueGroupKey(g.fields))) continue;
    changes.push({
      kind: 'unique_group_added',
      field: g.fields.join(', '),
      groupFields: [...g.fields],
      touchesData: true,
    });
  }

  // Lock/retention (ADR 0320): no value changes — but what may still be changed
  // or deleted in future does. Whether the change loosens the protection is stated by `protectionWeakened`.
  if (protectionKey(before, neuerName) !== protectionKey(after, (n) => n)) {
    changes.push({
      kind: 'protection_changed',
      field: after.lock?.field ?? '',
      touchesData: false,
    });
  }

  if ((before.keyField ?? '') !== (after.keyField ?? '')) {
    // The key determines the identity of future records; existing ones keep their
    // `record_key`. No silent invalidation, but a statement about everything still to come.
    changes.push({
      kind: 'key_field_changed',
      field: after.keyField ?? '',
      touchesData: false,
    });
  }

  return changes;
}

function protectionKey(s: CollectionSchemaInput, name: (n: string) => string): string {
  return JSON.stringify([
    s.lock
      ? [name(s.lock.field), [...s.lock.values].sort(), (s.lock.editable ?? []).map(name).sort()]
      : null,
    s.retention?.years ?? null,
    // Locked together with the parent record (ADR 0501) — otherwise the preview would say “no change” (I1, 0502).
    s.parentLock ? name(s.parentLock.via) : null,
  ]);
}

/**
 * Does the change loosen the protection (ADR 0320)? Lock loosened means: rule gone, different
 * lock field, one fewer locked value or one more changeable field; retention loosened: gone
 * or shorter. It may always get stricter — loosening only as long as no row is protected (the
 * server counts that). Renamed fields are compared by their new name.
 */
export function protectionWeakened(
  before: Pick<CollectionSchemaInput, 'lock' | 'retention' | 'appendOnly'>,
  after: Pick<CollectionSchemaInput, 'lock' | 'retention' | 'appendOnly'>,
  renames: FieldRename[] = []
): { lock: boolean; retention: boolean; appendOnly: boolean } {
  const neu = (n: string) => renames.find((r) => r.from === n)?.to ?? n;
  const b = before.lock;
  const a = after.lock;
  const lock =
    !!b &&
    (!a ||
      neu(b.field) !== a.field ||
      b.values.some((v) => !a.values.includes(v)) ||
      (a.editable ?? []).some((f) => !(b.editable ?? []).map(neu).includes(f)));
  const retention =
    !!before.retention && (!after.retention || after.retention.years < before.retention.years);
  // “Nur anhängen” (append only) (ADR 0406) is lock for every row — removing it means loosening.
  const appendOnly = before.appendOnly === true && after.appendOnly !== true;
  return { lock, retention, appendOnly };
}

/** Does this diff need a look into the data at all? */
export function diffTouchesData(changes: SchemaChange[]): boolean {
  return changes.some((c) => c.touchesData);
}

/**
 * Body of the schema save, extended by the two phase-3 details. Both are **optional** — the
 * agent (`define_collection`) and every existing caller keep sending only `fields`/`keyField`
 * and get exactly the previous behavior.
 *
 * `renames` is the information that a schema comparison cannot derive (see above);
 * `backfill` arms the carrying along of the data — without the flag **only** the
 * schema changes, as before.
 */
/**
 * Reading of a type change (ADR 0267): how existing values are read or written when a
 * field changes its type. Texts are parsed — `de`/`en` for numbers (comma or period as
 * decimal separator), `dmy`/`mdy` for dates with `/` or `-` (day or month first; ISO and
 * `TT.MM.JJJJ` (DD.MM.YYYY) are unambiguous). Values going out into a text use `iso` (machine form, as
 * before) or `de` (`03.08.2014`, `ja`, `1.234,5`).
 */
export const typeConversionReadings = ['de', 'en', 'dmy', 'mdy', 'iso'] as const;
export type TypeConversionReading = (typeof typeConversionReadings)[number];

export const saveCollectionSchemaBodySchema = collectionSchemaSchema.extend({
  renames: z.array(fieldRenameSchema).optional(),
  /** No effect since ADR 0212: renaming is `RENAME COLUMN`, the values always move along. */
  backfill: z.boolean().optional(),
  /**
   * Confirms that values may be lost (ADR 0212, O3): removed fields with values,
   * type changes with non-matching values. Without the confirmation the server answers with 409.
   */
  confirmLoss: z.boolean().optional(),
  /**
   * Saved queries that depend on changed fields (ADR 0219): `recreate` recreates them after
   * the change, `drop` removes them. If unspecified: 409 with the list.
   */
  dependentQueries: z.enum(['recreate', 'drop']).optional(),
  /**
   * Chosen reading per field with a type change (field name in the new schema, ADR 0267). If unspecified, the server
   * takes the reading that loses the fewest values — the same one the preview recommends.
   */
  conversions: z.record(z.string(), z.enum(typeConversionReadings)).optional(),
});
export type SaveCollectionSchemaBody = z.infer<typeof saveCollectionSchemaBodySchema>;

/** Request of the impact preview — the same target schema, but without any write operation. */
export const schemaImpactRequestSchema = collectionSchemaSchema.extend({
  renames: z.array(fieldRenameSchema).optional(),
});
export type SchemaImpactRequest = z.infer<typeof schemaImpactRequestSchema>;
