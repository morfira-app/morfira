/**
 * Value limits on the field (ADR 0300): `min`/`max` for number, date and
 * timestamp, `maxLength` for text. **Pure** and here because three places need the same rule —
 * the server's write check (message **before** the database, with the limit), the DDL service
 * (the `CHECK` condition that holds every write path) and the form (input limits).
 *
 * Deliberately without a pattern (regex): JavaScript and Postgres read regular expressions differently, and a
 * pattern that the browser lets through and the database rejects is worse than none (E3).
 */

/** What the limit rules read from a field — kept small so that `record.ts` can use it without a cycle. */
export interface LimitedField {
  name: string;
  type: string;
  min?: number | string | undefined;
  max?: number | string | undefined;
  maxLength?: number | undefined;
}

/** Field types that may carry `min`/`max`. */
export const RANGE_LIMIT_TYPES = ['number', 'date', 'datetime'] as const;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A valid calendar day `YYYY-MM-DD` (no February 31). */
function isCalendarDay(s: string): boolean {
  if (!ISO_DAY.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Comparable number of a value — `null` if it is not readable for the type. */
function comparable(type: string, value: unknown): number | null {
  if (type === 'number') {
    const n = typeof value === 'number' ? value : Number(value);
    return typeof value !== 'boolean' && value !== '' && Number.isFinite(n) ? n : null;
  }
  if (type === 'date') {
    const s = String(value);
    return isCalendarDay(s) ? Number(s.replaceAll('-', '')) : null;
  }
  if (type === 'datetime') {
    const t = Date.parse(String(value));
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

export function hasLimits(field: LimitedField): boolean {
  return field.min !== undefined || field.max !== undefined || field.maxLength !== undefined;
}

/** A stable key of the limits — equal means: no change to the condition. */
export function limitsKey(field: LimitedField): string {
  return JSON.stringify([field.min ?? null, field.max ?? null, field.maxLength ?? null]);
}

export type FieldLimitIssueCode = 'limit_type' | 'limit_value' | 'limit_order';

/** Objections to the limit statements themselves (editor, admin endpoint, assistant). */
export function fieldLimitIssues(field: LimitedField): FieldLimitIssueCode[] {
  const out: FieldLimitIssueCode[] = [];
  const range = field.min !== undefined || field.max !== undefined;
  if (range && !(RANGE_LIMIT_TYPES as readonly string[]).includes(field.type))
    out.push('limit_type');
  if (field.maxLength !== undefined && field.type !== 'text') out.push('limit_type');
  if (range && (RANGE_LIMIT_TYPES as readonly string[]).includes(field.type)) {
    const lo = field.min === undefined ? undefined : comparable(field.type, field.min);
    const hi = field.max === undefined ? undefined : comparable(field.type, field.max);
    // A number limit must be a number — “10” as text would be a different thing for a date.
    const wrongKind =
      field.type === 'number' &&
      [field.min, field.max].some((b) => b !== undefined && typeof b !== 'number');
    if (lo === null || hi === null || wrongKind) out.push('limit_value');
    else if (lo !== undefined && hi !== undefined && lo > hi) out.push('limit_order');
  }
  if (
    field.maxLength !== undefined &&
    (!Number.isInteger(field.maxLength) || field.maxLength < 1)
  ) {
    out.push('limit_value');
  }
  return [...new Set(out)];
}

export interface LimitViolation {
  code: 'below_min' | 'above_max' | 'too_long';
  /** The violated limit as it stands in the schema — the message names it. */
  bound: string;
}

/**
 * Does a (already checked, converted) value violate the limits of its field? Never empty values —
 * “required” is a rule of its own. An unreadable value neither: the type check reports that.
 */
export function limitViolation(field: LimitedField, value: unknown): LimitViolation | null {
  if (value === null || value === undefined || value === '') return null;
  if (field.type === 'text' && field.maxLength !== undefined) {
    // Counted as Postgres `char_length` counts: code points, not UTF-16 units.
    if ([...String(value)].length > field.maxLength) {
      return { code: 'too_long', bound: String(field.maxLength) };
    }
    return null;
  }
  if (!(RANGE_LIMIT_TYPES as readonly string[]).includes(field.type)) return null;
  const v = comparable(field.type, value);
  if (v === null) return null;
  if (field.min !== undefined) {
    const lo = comparable(field.type, field.min);
    if (lo !== null && v < lo) return { code: 'below_min', bound: String(field.min) };
  }
  if (field.max !== undefined) {
    const hi = comparable(field.type, field.max);
    if (hi !== null && v > hi) return { code: 'above_max', bound: String(field.max) };
  }
  return null;
}
