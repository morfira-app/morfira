/**
 * A cell value as a point in time — **one** reader for display, header filter and date input (ADR 0266).
 *
 * Until now every place read it by itself, namely with `Date.parse`. That has two traps:
 *
 * - A plain calendar day (`2022-03-15`) counts there as **UTC** midnight, an input from the
 *   date field of the filter likewise — a cell with a time of day, however, as local time. Whoever
 *   compares both shifts the day boundary by the time zone offset (ADR 0262).
 * - A German date (`13.02.2018`) is read by the engine as **month.day**: `05.03.2014` becomes
 *   3 May, `26.09.2014` nothing at all. Live, exactly that stood in a text column with a date filter;
 *   the filter left out some rows and included others on the wrong day.
 *
 * Therefore: calendar day and `TT.MM.JJJJ [HH:MM[:SS]]` (DD.MM.YYYY) are built explicitly as local time and checked for
 * validity (`31.02.` does not silently roll into March), everything else goes to `new Date`.
 */

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const GERMAN_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

/** A point in local time — `null` if the day does not exist. */
function localDate(y: number, m: number, d: number, h = 0, min = 0, s = 0): Date | null {
  const date = new Date(y, m - 1, d, h, min, s);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  if (h > 23 || min > 59 || s > 59) return null;
  return date;
}

/** The point in time for a cell value; `null` for empty and unreadable values. */
export function parseCellDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') return Number.isFinite(value) ? new Date(value) : null;
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (text === '') return null;

  const iso = ISO_DAY.exec(text);
  if (iso) return localDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const de = GERMAN_DAY.exec(text);
  if (de) {
    return localDate(
      Number(de[3]),
      Number(de[2]),
      Number(de[1]),
      Number(de[4] ?? 0),
      Number(de[5] ?? 0),
      Number(de[6] ?? 0)
    );
  }

  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The calendar day of local time as a comparable number (`20260813`). */
export function dayNumber(date: Date): number {
  return date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate();
}

/**
 * The value for an `<input type="date">` (`JJJJ-MM-TT`, i.e. YYYY-MM-DD). A date field shows every other form as
 * **empty** — whoever wanted to edit a `13.02.2018` found an empty field. Unreadable stays
 * as it is; the field then shows it empty, as before.
 */
export function toDateInputValue(value: string): string {
  const date = parseCellDate(value);
  if (!date) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  // The year always four digits: while typing, the date field reports intermediate states like `0202-11-26`;
  // it does not accept `202-11-26` and empties itself — the year could never be typed to the end.
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
