/**
 * Reshaping localized values on **import** (ADR 0079).
 *
 * The inferrer long recognized German numbers and dates (`LOCAL_NUMBER_RE`,
 * `LOCAL_DATE_RE`) — and still suggested `text`, because `validateAndCoerce` would have rejected
 * exactly these rows. The user had to reformat the values in Excel, otherwise they lost
 * calculability, sorting and date filters.
 *
 * **The reshaping sits in the import path, not in `validateAndCoerce`.** The write path must stay
 * strict — it also protects forms and actions. The import, by contrast, is a declared,
 * one-time translation of a known source: a field has exactly **one** source format,
 * no per-row heuristic. Rows that do not fit are errors in the report.
 */

/** Number with thousands dot and/or decimal comma, optionally currency/percent: “1.234,56 €”. */
const LOCAL_NUMBER_RE = /^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?\s*(€|%|EUR|CHF)?$/i;
/** German/European date: 3.7.2026, 03.07.2026, 3/7/26. */
const LOCAL_DATE_RE = /^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/;
/** The same with a time behind it: “03.07.2026 14:30” (also with seconds). */
const LOCAL_DATETIME_RE = /^(\d{1,2})[./](\d{1,2})[./](\d{2,4})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/;

/** Which source format a field has on import. `none` = take over unchanged. */
export type SourceFormat = 'none' | 'de-number' | 'de-date' | 'de-datetime' | 'de-boolean';

/**
 * Boolean values as they appear in German tables. The same list the **inferrer** uses for
 * type detection — it must be the same: it suggests `boolean` *because* it sees “ja”/“nein”
 * (yes/no), and if the import then rejects those values, its suggestion is a trap.
 *
 * Noticed in the browser acceptance: the inferrer recognized `ja`/`nein` as boolean, the
 * write path knew only `true`/`false`/`1`/`0`, and the import failed on exactly the column
 * the suggestion had produced. Both sides were tested on their own.
 */
const BOOL_TRUE = new Set(['true', 'ja', 'j', 'yes', 'y', 'wahr', 'x', '1', 'an', 'on', '✓', '✔']);
const BOOL_FALSE = new Set(['false', 'nein', 'n', 'no', 'falsch', '0', 'aus', 'off', '✗', '✘', '']);

/**
 * Two-digit years: 26 → 2026, 89 → 1989. The cutoff at 70 is a convention (POSIX/`strptime`)
 * and the more useful half for business data — hire date 1989 is plausible, 2089 is not.
 */
export function fullYear(raw: string): number {
  const n = Number(raw);
  if (raw.length !== 2) return n;
  return n < 70 ? 2000 + n : 1900 + n;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * “1.234,56 €” → 1234.56. Also recognizes the bracket notation of accounting for negatives:
 * “(1.250,00)” → -1250. **In spike V1 this case was the cause of every single
 * rejected value** — without it the reshaping eats exactly the reversal rows of an
 * invoice journal.
 */
export function parseLocalNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;

  let s = value.trim();
  if (s === '') return null;

  let negative = false;
  const paren = /^\((.+)\)$/.exec(s);
  if (paren) {
    negative = true;
    s = paren[1]!.trim();
  }

  if (!LOCAL_NUMBER_RE.test(s)) return null;
  const bare = s
    .replace(/\s*(€|%|EUR|CHF)$/i, '')
    .trim()
    .replace(/\./g, '')
    .replace(',', '.');
  const n = Number(bare);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** “15.03.2026” → “2026-03-15”. An impossible day (32.13.) yields `null`, no correction. */
export function parseLocalDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = LOCAL_DATE_RE.exec(value.trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = fullYear(m[3]!);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // The calendar decides, not the regex: Feb 31 is syntactically valid and still
  // not a day. `Date` silently normalizes it to Mar 3 — that would be an invented
  // value in the data.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * The platform's local time (ADR 0259, ADR 0267): a time without an offset means a clock here.
 * Lives here instead of in `type-conversion.ts`, because that one imports this module.
 */
export const ORTSZEIT = 'Europe/Berlin';

const ORTSZEIT_TEILE = new Intl.DateTimeFormat('en-CA', {
  timeZone: ORTSZEIT,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Offset of local time to UTC in minutes, at the instant `ms`. */
function ortszeitVersatz(ms: number): number {
  const p = Object.fromEntries(ORTSZEIT_TEILE.formatToParts(ms).map((x) => [x.type, x.value]));
  const lokal = Date.UTC(
    +p['year']!,
    +p['month']! - 1,
    +p['day']!,
    +p['hour']!,
    +p['minute']!,
    +p['second']!
  );
  return Math.round((lokal - ms) / 60000);
}

/**
 * A local-time clock reading as an instant with offset: `2026-10-21`, 14:30 → `…T14:30:00+02:00`.
 * Without an offset the database (time zone UTC) would read the time as UTC, and every imported
 * time would be 1–2 hours off (finding V2-B2). The doubled hour at the
 * switch to winter time counts as winter time; a time in the gap of daylight saving time counts
 * as winter time (it thereby becomes an hour later, like a clock that is set forward).
 */
export function ortszeitMitVersatz(date: string, hh: number, mi: number, ss: number): string {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const wand = Date.UTC(y, mo - 1, d, hh, mi, ss);
  const erste = ortszeitVersatz(wand);
  const versatz = ortszeitVersatz(wand - erste * 60000);
  const sign = versatz < 0 ? '-' : '+';
  const abs = Math.abs(versatz);
  return `${date}T${pad(hh)}:${pad(mi)}:${pad(ss)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** ISO instant without offset, as `datetime-local` delivers it: `2026-11-06T10:00`, also with seconds. */
const ISO_OHNE_VERSATZ_RE = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?$/;

/**
 * An ISO instant **without** offset as local time with offset (ADR 0408): `2026-11-06T10:00` →
 * `2026-11-06T10:00:00+01:00`, a plain date as midnight here. `null` if the value already
 * carries an offset (`Z`, `+02:00`) or has no such shape — then it stays as it is.
 *
 * Without this the database (session time zone UTC) read the time of a form as UTC, and every
 * appointment was 1–2 hours off the input (physio demo, finding PH4).
 */
export function isoInOrtszeit(value: string): string | null {
  const m = ISO_OHNE_VERSATZ_RE.exec(value.trim());
  if (!m) return null;
  const hh = m[2] ? Number(m[2]) : 0;
  const mi = m[3] ? Number(m[3]) : 0;
  const ss = m[4] ? Number(m[4]) : 0;
  if (hh > 23 || mi > 59 || ss > 59) return null;
  const mitVersatz = ortszeitMitVersatz(m[1]!, hh, mi, ss);
  // Fractions of a second are kept — before the offset, where ISO expects them.
  return m[5] ? `${mitVersatz.slice(0, 19)}${m[5]}${mitVersatz.slice(19)}` : mitVersatz;
}

/**
 * An instant as local time with offset: `2026-11-06T09:00:00.000Z` → `2026-11-06T10:00:00+01:00`.
 * For the assistant's model (ADR 0408): it reads a `Z` value as the time it
 * entered, and takes a correct appointment to be shifted by an hour.
 */
export function zeitpunktInOrtszeit(d: Date): string {
  const ms = d.getTime();
  const versatz = ortszeitVersatz(ms);
  const w = new Date(ms + versatz * 60000);
  const sign = versatz < 0 ? '-' : '+';
  const abs = Math.abs(versatz);
  return (
    `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}` +
    `T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}:${pad(w.getUTCSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/**
 * Record rows for the model: every first-level instant in local time with offset
 * (`zeitpunktInOrtszeit`), everything else unchanged.
 */
export function zeilenInOrtszeit<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((row) => {
    let kopie: Record<string, unknown> | null = null;
    for (const [k, v] of Object.entries(row)) {
      if (v instanceof Date && !Number.isNaN(v.getTime())) {
        kopie ??= { ...row };
        kopie[k] = zeitpunktInOrtszeit(v);
      }
    }
    return (kopie ?? row) as T;
  });
}

/**
 * The local time for a transaction (ADR 0408): authored SQL in actions and read queries
 * then reads `'2026-11-06T10:00'::timestamptz` as 10:00 here, and `::date`/`current_date`
 * mean the calendar day here instead of the one in UTC. What is stored remains an instant —
 * `timestamptz` has no time zone, only the session's way of reading it changes.
 */
export const ORTSZEIT_SETZEN_SQL = `SET LOCAL TIME ZONE '${ORTSZEIT}'`;

/** „03.07.2026 14:30" → „2026-07-03T14:30:00+02:00" (Ortszeit, `ortszeitMitVersatz`). */
export function parseLocalDatetime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = LOCAL_DATETIME_RE.exec(value.trim());
  if (!m) return null;
  const date = parseLocalDate(`${m[1]}.${m[2]}.${m[3]}`);
  if (!date) return null;
  const hh = Number(m[4]);
  const mi = Number(m[5]);
  const ss = m[6] ? Number(m[6]) : 0;
  if (hh > 23 || mi > 59 || ss > 59) return null;
  return ortszeitMitVersatz(date, hh, mi, ss);
}

/** „ja"/„nein"/„wahr"/„x" → echter Wahrheitswert. Alles andere ergibt `null`. */
export function parseLocalBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1 ? true : value === 0 ? false : null;
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (BOOL_TRUE.has(s)) return true;
  if (BOOL_FALSE.has(s)) return false;
  return null;
}

/**
 * Applies the declared source format to **one** value. `null` means: does not fit —
 * the caller decides whether that is an error or a skipped row.
 *
 * Empty values stay empty: an empty cell is not a format error but a missing value.
 */
export function coerceLocalValue(
  value: unknown,
  format: SourceFormat
): { ok: true; value: unknown } | { ok: false } {
  if (format === 'none') return { ok: true, value };
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
    return { ok: true, value };
  }
  const parsed =
    format === 'de-number'
      ? parseLocalNumber(value)
      : format === 'de-date'
        ? parseLocalDate(value)
        : format === 'de-datetime'
          ? parseLocalDatetime(value)
          : parseLocalBoolean(value);
  return parsed === null ? { ok: false } : { ok: true, value: parsed };
}

/** Source format per field — as passed along on import. */
export type SourceFormats = Record<string, SourceFormat>;

/**
 * Share of the values that could be reshaped with `format` — the basis of the suggestion in the
 * inferrer. Empty values do not count; a column of nothing but blanks would otherwise yield 100 %.
 */
export function coercionRate(values: readonly unknown[], format: SourceFormat): number {
  const present = values.filter(
    (v) => !(v === null || v === undefined || (typeof v === 'string' && v.trim() === ''))
  );
  if (present.length === 0) return 0;
  const ok = present.filter((v) => coerceLocalValue(v, format).ok).length;
  return ok / present.length;
}

/**
 * From which share a column counts as reshapable.
 *
 * Measured (spike V1, five replicated German Excel exports, 28 columns): at this threshold
 * 62 % of the text columns become `number`/`date` **without a single lost value**. It is
 * also the protection — a column “Zahlungsziel” (payment term) with dates and the word
 * “sofort” (immediately) in between came to 89 % and thus correctly stayed text. 5 % loss counts
 * as the limit of the tolerable; at this threshold it is 0 %.
 */
export const COERCION_THRESHOLD = 0.9;

/** The source format that best fits a column — or `none`. */
export function suggestSourceFormat(values: readonly unknown[]): SourceFormat {
  // Order: the more specific format first, otherwise `de-date` swallows every `de-datetime`
  // at its date half.
  for (const format of ['de-datetime', 'de-date', 'de-number', 'de-boolean'] as const) {
    if (coercionRate(values, format) >= COERCION_THRESHOLD) return format;
  }
  return 'none';
}
