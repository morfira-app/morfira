import type { RecordFilter } from '@morfira/zod-schemas';

/**
 * Pure WHERE clause builder of the `record` data source (app record store). Translates the declarative
 * operator filters into parameterized SQL against `app.application_record.data` (JSONB). Field names
 * **and** values are bound as `$n` — never concatenated (coding rule 22). Kept separate from
 * the DB access so that the operator→SQL mapping stays purely unit-testable (cf. transform-ops).
 *
 * Numeric comparisons (`gt`/`gte`/`lt`/`lte`/`between` with a number value) cast the text value via
 * regex-protected `::numeric` — non-numeric cells fall to NULL and thereby out of the
 * comparison, instead of blowing up the whole query. ISO date strings compare lexicographically
 * correctly and therefore need no cast.
 */

// SQL-side regex: value is a (possibly negative, possibly decimal) number → safely castable.
const NUMERIC_RE = '^-?[0-9]+(\\.[0-9]+)?$';

/** Pushes `v` into the value list and returns the `$n` placeholder. */
function bind(values: unknown[], v: unknown): string {
  values.push(v);
  return `$${values.length}`;
}

/** Left comparison expression for numeric operators — casts only castable cells. */
function numericLeft(fieldPh: string): string {
  return `(CASE WHEN data->>${fieldPh} ~ '${NUMERIC_RE}' THEN (data->>${fieldPh})::numeric END)`;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [value];
}

/**
 * The record key as a filter field (ADR 0137).
 *
 * Filters go to `data->>'field'` — to the user data. But `record_key` lives in a **column of its
 * own**, and thus “show exactly this one record” could not be expressed: the basic pattern of
 * every detail dialog. Whoever tried it got an empty list without an error.
 *
 * On 2026-09-06 two independent parties got it wrong the same way — the build assistant
 * wrote `filters: { record_key: … }`, and the same wording was in the brief that a human had
 * formulated. When both make the same assumption, it is obvious enough to be
 * fulfilled.
 */
const SCHLUESSEL_FELD = 'record_key';

/** The left side of a condition: the key column itself or a field from `data`. */
function linkeSeite(field: string, values: unknown[]): string {
  // No placeholder for the column name — it does not come from the input but from this
  // comparison; a bound value would be a literal here, not a column.
  return field === SCHLUESSEL_FELD ? 'record_key' : `data->>${bind(values, field)}`;
}

/**
 * Builds the WHERE partial clause for a single operator filter and appends its bind values to
 * `values`. Returns `null` if the filter (e.g. because of a missing value) makes no sense.
 */
function buildCondition(f: RecordFilter, values: unknown[]): string | null {
  const isNumeric = typeof f.value === 'number';

  switch (f.op) {
    case 'is_null':
      return `data->>${bind(values, f.field)} IS NULL`;
    case 'not_null':
      return `data->>${bind(values, f.field)} IS NOT NULL`;
    case 'eq':
      if (f.value === null || f.value === undefined)
        return `${linkeSeite(f.field, values)} IS NULL`;
      return `${linkeSeite(f.field, values)} = ${bind(values, String(f.value))}`;
    case 'ne':
      if (f.value === null || f.value === undefined)
        return `${linkeSeite(f.field, values)} IS NOT NULL`;
      return `${linkeSeite(f.field, values)} IS DISTINCT FROM ${bind(values, String(f.value))}`;
    case 'like':
      return `data->>${bind(values, f.field)} LIKE ${bind(values, String(f.value ?? ''))}`;
    case 'ilike':
      return `data->>${bind(values, f.field)} ILIKE ${bind(values, String(f.value ?? ''))}`;
    case 'in':
    case 'nin': {
      const arr = asArray(f.value).map(String);
      const fieldPh = bind(values, f.field);
      const clause = `data->>${fieldPh} = ANY(${bind(values, arr)}::text[])`;
      return f.op === 'in' ? clause : `NOT (${clause})`;
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const sqlOp = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[f.op];
      const fieldPh = bind(values, f.field);
      if (isNumeric) return `${numericLeft(fieldPh)} ${sqlOp} ${bind(values, f.value)}`;
      return `data->>${fieldPh} ${sqlOp} ${bind(values, String(f.value ?? ''))}`;
    }
    case 'between': {
      const [lo, hi] = asArray(f.value);
      const fieldPh = bind(values, f.field);
      if (typeof lo === 'number' && typeof hi === 'number') {
        return `${numericLeft(fieldPh)} BETWEEN ${bind(values, lo)} AND ${bind(values, hi)}`;
      }
      return `data->>${fieldPh} BETWEEN ${bind(values, String(lo))} AND ${bind(values, String(hi))}`;
    }
    default:
      return null;
  }
}

/**
 * Builds all WHERE clauses of a `record` query: first the old equality `filters` map
 * (backward compatible), then the operator `where` list. Mutates `values` (bind values) and returns the
 * clause strings; the caller attaches them with `AND` to the fixed `app_id`/`collection` filters.
 */
export function buildRecordWhere(
  filters: Record<string, string> | undefined,
  where: RecordFilter[] | undefined,
  values: unknown[]
): string[] {
  const clauses: string[] = [];
  for (const [field, value] of Object.entries(filters ?? {})) {
    clauses.push(`${linkeSeite(field, values)} = ${bind(values, value)}`);
  }
  for (const f of where ?? []) {
    const clause = buildCondition(f, values);
    if (clause) clauses.push(clause);
  }
  return clauses;
}

/** A period of calendar days over a start and an (optional) end field (ADR 0307). */
export interface RecordRangeFilter {
  start: string;
  end: string | null;
  from: string;
  to: string;
}

/**
 * “Reaches into the period”: start ≤ `to` and end ≥ `from`; without an end the start counts.
 *
 * The first ten characters are compared — the calendar day. So `2026-10-19` and
 * `2026-10-19T08:00:00Z` count the same, and an appointment at 8 o'clock on the last day does not drop out, because
 * `2026-10-19T08…` sorts after `2026-10-19` as text. With `where` this would not work: it knows only
 * AND, and an appointment without an end would drop out at `end >= from`.
 */
export function buildRangeCondition(range: RecordRangeFilter, values: unknown[]): string {
  const start = `left(data->>${bind(values, range.start)}, 10)`;
  const ende = range.end
    ? `left(coalesce(nullif(data->>${bind(values, range.end)}, ''), data->>${bind(values, range.start)}), 10)`
    : start;
  return `(${start} <= ${bind(values, range.to)} AND ${ende} >= ${bind(values, range.from)})`;
}
