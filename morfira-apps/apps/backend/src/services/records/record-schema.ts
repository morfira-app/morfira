import { limitViolation, type CollectionSchemaInput, type RecordField } from '@morfira/zod-schemas';
import { getRecordFieldType, type CoerceResult } from './field-types/index.js';

/**
 * Pure field validation/coercion of the collection schema (typed app record store). Kept separate from
 * the DB access so that the validation rules stay purely unit-testable. If a schema is stored for a
 * collection, every write operation (`upsert_record`, file import) runs through here:
 * known fields are type-checked + coerced, `required`/`default` apply on creation,
 * unknown fields travel along unchanged (the schema is an additive guardrail, not a whitelist filter
 * — `unique` is checked DB-side in record-store.ts).
 */

/**
 * A single field finding. `message` is the English API version (it goes to agents and into
 * HTTP responses), `code` the **translatable** form for a UI — the same separation as with
 * `collectionSchemaIssues`. A field type that names no code returns only the text; the UI
 * then shows it raw instead of guessing.
 */
export interface RecordFieldIssue {
  /** Missing for findings of the whole record (still in use, foreign check condition). */
  field?: string;
  /** What the data model calls the field (ADR 0641) — a person reads “Mitarbeiter”, not `ma_id`. */
  label?: string;
  code?: string;
  message: string;
  /** The allowed values of a closed list — the information what applies instead. */
  allowed?: string[];
  /** The violated value limit (ADR 0300) — the message names it (“höchstens 100”, at most 100). */
  bound?: string;
  /** All fields of a violated unique combination (ADR 0302); `field` is the first. */
  fields?: string[];
}

/**
 * Names the fields of the findings as the data model labels them. The sentence about a unique
 * combination lists its fields itself (`bound`) — there the labels go into it; `fields` keeps the
 * names for whoever computes with them.
 */
export function labelIssues(
  issues: readonly RecordFieldIssue[],
  fields: readonly { name: string; label?: string | undefined }[]
): RecordFieldIssue[] {
  const labels = new Map(
    fields.flatMap((f) => (f.label?.trim() ? [[f.name, f.label.trim()] as const] : []))
  );
  return issues.map((issue) => {
    const label = issue.field === undefined ? undefined : labels.get(issue.field);
    return {
      ...issue,
      ...(label !== undefined ? { label } : {}),
      ...(issue.code === 'unique_combination' && issue.fields
        ? { bound: issue.fields.map((name) => labels.get(name) ?? name).join(', ') }
        : {}),
    };
  });
}

/** Validation error with the list of all field problems (→ AppError(400) at the write boundary). */
export class RecordValidationError extends Error {
  /** The table, when several are reconciled at once (bundle) and the finding does not say which (ADR 0642). */
  collection?: string;

  constructor(
    public readonly errors: string[],
    public readonly issues: RecordFieldIssue[] = []
  ) {
    super(errors.join('; '));
    this.name = 'RecordValidationError';
  }
}

/**
 * The same finding, but **with the number of the record** at which it occurred.
 *
 * Without it a check message on import is useless: “nr: required” over 838 rows does not tell
 * a human where to look. Deliberately the number of the record and not the file line —
 * a JSON bundle has no lines, and with CSV with a header row the line would be off by one
 * anyway; the import names both where it knows both.
 */
export class RecordRowError extends Error {
  constructor(
    /** 1-based number of the record in the read-in list. */
    public readonly record: number,
    public readonly issues: RecordFieldIssue[],
    public readonly errors: string[]
  ) {
    super(`record ${record}: ${errors.join('; ')}`);
    this.name = 'RecordRowError';
  }
}

/**
 * Coerces a single value via the **field type registry** (`field-types/`). An unknown type
 * lets the value through unchanged — the same tolerance as the `default` branch before, so that a
 * schema from a newer version does not topple every write operation here.
/** API version of the limit findings (English; the UI translates via the code). */
const LIMIT_TEXT = {
  below_min: 'below the minimum',
  above_max: 'above the maximum',
  too_long: 'longer than the maximum length',
} as const;

function coerceValue(field: RecordField, value: unknown): CoerceResult {
  const handler = getRecordFieldType(field.type);
  if (!handler) return { ok: true, value };
  return handler.coerce(value, field);
}

/**
 * Validates/coerces the write data against the collection schema. `isInsert` (= no `recordKey`)
 * enforces `required` and sets `default`s; on patch update (existing key) only the
 * fields sent along are checked. Throws `RecordValidationError` with all problems at once.
 */
export function validateAndCoerce(
  schema: CollectionSchemaInput,
  data: Record<string, unknown>,
  opts: { isInsert: boolean }
): Record<string, unknown> {
  const errors: string[] = [];
  const issues: RecordFieldIssue[] = [];
  const result: Record<string, unknown> = { ...data };

  const note = (field: string, message: string, code?: string, allowed?: string[]): void => {
    errors.push(message);
    issues.push({ field, message, ...(code ? { code } : {}), ...(allowed ? { allowed } : {}) });
  };

  for (const field of schema.fields) {
    const present = Object.prototype.hasOwnProperty.call(data, field.name);
    let value = present ? data[field.name] : undefined;

    if (!present || value === undefined || value === null || value === '') {
      // Auto value (ADR 0259): on creation the database assigns it — no violation of a required field, and
      // a field sent along empty must not overwrite the assignment with `NULL`.
      if (opts.isInsert && field.auto) {
        delete result[field.name];
        continue;
      }
      if (opts.isInsert && field.default !== undefined) {
        value = field.default;
      } else {
        if (opts.isInsert && field.required) {
          note(field.name, `${field.name}: required`, 'required');
        }
        if (!present) continue;
        if (value === null || value === undefined || value === '') {
          result[field.name] = value;
          continue;
        }
      }
    }

    const coerced = coerceValue(field, value);
    if (!coerced.ok) {
      note(field.name, coerced.error, coerced.code, coerced.allowed);
      continue;
    }
    // Value limits (ADR 0300) — before the database, so that the message names the limit; the
    // `CHECK` condition holds the same rule for the paths that do not pass through here.
    const verstoss = limitViolation(field, coerced.value);
    if (verstoss) {
      const message = `${field.name}: ${LIMIT_TEXT[verstoss.code]} ${verstoss.bound}`;
      errors.push(message);
      issues.push({ field: field.name, code: verstoss.code, message, bound: verstoss.bound });
      continue;
    }
    result[field.name] = coerced.value;
  }

  if (errors.length > 0) {
    throw new RecordValidationError(errors, labelIssues(issues, schema.fields));
  }
  return result;
}
