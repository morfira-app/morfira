import type { FilterFn } from '@tanstack/react-table';
import { dayNumber, parseCellDate } from './cell-date.js';

/**
 * The filter functions of the table header row — pure predicates, no React.
 *
 * Extracted like `row-format`, `computed` and `aggregates`: inside the component they could not be
 * tested, and this is exactly where the domain logic sits. Whether "t" counts as yes and whether an
 * upper bound includes the whole day decides what the user sees.
 */

/** `[from, to]` of a range filter; empty bounds stay open. */
export type RangeValue = [string | undefined, string | undefined];

/** Numeric range filter; non-numeric cell values never match. */
const numberRangeFilter: FilterFn<unknown> = (row, columnId, filterValue: RangeValue) => {
  const [min, max] = filterValue;
  const n = parseFloat(String(row.getValue(columnId) ?? ''));
  if (Number.isNaN(n)) return false;
  if (min !== undefined && min !== '' && n < parseFloat(min)) return false;
  if (max !== undefined && max !== '' && n > parseFloat(max)) return false;
  return true;
};

/**
 * Date range, compared **by calendar day in local time**; both bounds include their day. Cell and
 * bounds are read by the same `parseCellDate` (ADR 0266): a `13.02.2018` from a text column is
 * February 13, not "month 13", and a calendar day from the filter field is not a UTC instant that
 * pushes a cell with a time of day back to the previous day.
 */
const dateRangeFilter: FilterFn<unknown> = (row, columnId, filterValue: RangeValue) => {
  const [from, to] = filterValue;
  const cell = parseCellDate(row.getValue(columnId));
  if (!cell) return false;
  const day = dayNumber(cell);
  const fromDate = from ? parseCellDate(from) : null;
  if (fromDate && day < dayNumber(fromDate)) return false;
  const toDate = to ? parseCellDate(to) : null;
  if (toDate && day > dayNumber(toDate)) return false;
  return true;
};

/**
 * Range filter over timestamps or times of day. Unlike `date`, the upper bound here is
 * **inclusive to the second**, not to the day: whoever picks 14:00 to 16:00 means those two times,
 * not the whole day.
 */
const datetimeRangeFilter: FilterFn<unknown> = (row, columnId, filterValue: RangeValue) => {
  const [from, to] = filterValue;
  const cell = parseCellDate(row.getValue(columnId));
  if (!cell) return false;
  const ts = cell.getTime();
  const fromDate = from ? parseCellDate(from) : null;
  if (fromDate && ts < fromDate.getTime()) return false;
  const toDate = to ? parseCellDate(to) : null;
  if (toDate && ts > toDate.getTime()) return false;
  return true;
};

/** Minutes since midnight from `HH:MM` or a timestamp — `null` if both fail. */
function minutesOfDay(raw: string): number | null {
  const hhmm = /^(\d{1,2}):(\d{2})/.exec(raw);
  if (hhmm) return Number(hhmm[1]) * 60 + Number(hhmm[2]);
  const d = parseCellDate(raw);
  if (!d) return null;
  return d.getHours() * 60 + d.getMinutes();
}

/** Time-of-day range, independent of the date — "everything between 08:00 and 12:00", across days. */
const timeRangeFilter: FilterFn<unknown> = (row, columnId, filterValue: RangeValue) => {
  const [from, to] = filterValue;
  const value = minutesOfDay(String(row.getValue(columnId) ?? ''));
  if (value === null) return false;
  if (from) {
    const f = minutesOfDay(from);
    if (f !== null && value < f) return false;
  }
  if (to) {
    const t = minutesOfDay(to);
    if (t !== null && value > t) return false;
  }
  return true;
};

/**
 * Yes/no filter. "True" is whatever a database would also take it to mean: `true`, `1`, `"true"`,
 * `"t"`, `"ja"`, `"yes"`. A text filter on "true" matched only some of those — that was the reason
 * this type was missing.
 */
const TRUTHY = new Set(['true', 't', '1', 'ja', 'yes', 'y']);
const booleanFilter: FilterFn<unknown> = (row, columnId, filterValue: string) => {
  const raw = row.getValue(columnId);
  if (raw === null || raw === undefined || raw === '') return false;
  const isTrue = raw === true || TRUTHY.has(String(raw).trim().toLowerCase());
  return filterValue === 'true' ? isTrue : !isTrue;
};

/** Exact match on the stringified cell value (select filter). */
const selectEqualsFilter: FilterFn<unknown> = (row, columnId, filterValue: string) =>
  String(row.getValue(columnId) ?? '') === filterValue;

/** Multiple selection: the row matches if its value is **one** of the selected ones (OR). */
const multiSelectFilter: FilterFn<unknown> = (row, columnId, filterValue: string[]) => {
  if (!Array.isArray(filterValue) || filterValue.length === 0) return true;
  return filterValue.includes(String(row.getValue(columnId) ?? ''));
};

/**
 * Filter kind → predicate. `text` is missing on purpose: the built-in substring search of
 * TanStack Table is enough for it, and an entry of our own would only be a second source of truth.
 */
export const FILTER_FNS: Record<string, FilterFn<unknown> | undefined> = {
  select: selectEqualsFilter,
  multiselect: multiSelectFilter,
  boolean: booleanFilter,
  number: numberRangeFilter,
  date: dateRangeFilter,
  datetime: datetimeRangeFilter,
  time: timeRangeFilter,
};

/**
 * Dependent filters (ADR 0260): narrows the choice list of a filter to the values that still occur
 * under the other filters. Selected values stay, even if they currently match nothing — otherwise a
 * checkmark would vanish from the list and could no longer be unchecked. The order of the initial
 * list is preserved.
 */
export function narrowFilterOptions<O extends { value: string }>(
  options: readonly O[],
  available: ReadonlySet<string>,
  chosen: readonly string[]
): O[] {
  return options.filter((o) => available.has(o.value) || chosen.includes(o.value));
}
