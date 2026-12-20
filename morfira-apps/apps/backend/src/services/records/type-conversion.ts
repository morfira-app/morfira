import type { TypeConversionReading } from '@morfira/zod-schemas';
import { ORTSZEIT, fullYear, parseLocalBoolean } from './locale-coerce.js';

/**
 * Conversion of existing values on a type change of a field (ADR 0267).
 *
 * Until now the type change took only what was already in machine form (`2014-08-03`, `1234.5`,
 * `true`) — a text column full of `03.08.2014` lost **every** value when switched to “Datum” (date).
 * Now every value is read by rules a human expects: German and English numbers,
 * dates with dot, slash, month names, truth words like `ja`/`x`/`✓` — and where a
 * notation can have two meanings (`03/04/2014`, `1.234`), there are **readings** that the
 * human chooses (`conversionReadings`). What does not fit even so becomes empty — after confirmation, as
 * before (ADR 0212, O3).
 *
 * **One source for preview and execution:** both read the existing values via the same
 * expression (`sourceTextSql`) as text, both convert with `convertValue` — the calculation happens here, in
 * TypeScript, not in an SQL function on the side. The database receives only the finished mapping
 * “old text → new value” (`applyTypeConversion`).
 *
 * Local time is `Europe/Berlin`, as with the auto values (ADR 0259): an instant becomes the day
 * that a clock showed here, and `03.08.2014 14:30` means 14:30 here.
 */

/** Column type of the table — the mapping of `columnType` (ddl.ts). */
export type ColumnKind = 'text' | 'numeric' | 'boolean' | 'date' | 'timestamptz';

export { ORTSZEIT };

/**
 * Which readings a type pair has, in display order. Empty = there is exactly one
 * sensible rule (boolean → number is 1/0, date → instant is midnight).
 */
export function conversionReadings(from: ColumnKind, to: ColumnKind): TypeConversionReading[] {
  if (from === to) return [];
  if (to === 'text') return ['iso', 'de'];
  if (from !== 'text') return [];
  if (to === 'numeric') return ['de', 'en'];
  if (to === 'date' || to === 'timestamptz') return ['dmy', 'mdy'];
  return [];
}

/**
 * On a tie of the losses, the reading that preserves the previous behavior wins: `en` reads
 * `1.5` like the database, `iso` writes into the text what was there before. For dates there
 * was no before (only ISO was accepted) — there the German order applies.
 */
const TIE_PREFERENCE: TypeConversionReading[] = ['en', 'dmy', 'iso', 'de', 'mdy'];

/**
 * The expression with which a column is read as text — independent of `DateStyle` and
 * the session time zone. An instant travels as UTC with `Z`, a day as `YYYY-MM-DD`.
 */
export function sourceTextSql(col: string, from: ColumnKind): string {
  if (from === 'timestamptz') {
    return `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  }
  if (from === 'date') return `to_char(${col}, 'YYYY-MM-DD')`;
  return `${col}::text`;
}

// ── Zahlen ─────────────────────────────────────────────────────────────────────────────────────

const CURRENCY = /^(?:€|\$|£|EUR|USD|CHF|GBP)\s*|\s*(?:€|\$|£|%|EUR|USD|CHF|GBP)$/gi;
/** What the database itself reads as a number — the rule of `app.collection_value_fits`. */
const MACHINE_NUMBER = /^[-+]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][-+]?[0-9]+)?$/;
const DE_NUMBER = /^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;
const EN_NUMBER = /^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;

/**
 * Text → number as a string (without a detour via `Number`, otherwise `12345678901234567890,12` would lose
 * digits). `de`: comma separates the decimals, dots group the thousands — the same rule as
 * `parseLocalNumber` on import. `en`: the other way round, plus everything the database itself reads.
 * Both know currency/percent before or after and the accounting bracket for negatives.
 */
export function parseNumberText(raw: string, reading: 'de' | 'en'): string | null {
  let s = raw.trim().replace(/[\u00a0\u202f]/g, ' ');
  let negative = false;
  const paren = /^\((.+)\)$/.exec(s);
  if (paren) {
    negative = true;
    s = paren[1]!.trim();
  }
  s = s.replace(CURRENCY, '').trim();
  if (s === '') return null;
  let plain: string;
  if (reading === 'de') {
    if (!DE_NUMBER.test(s)) return null;
    plain = s.replace(/\./g, '').replace(',', '.');
  } else if (EN_NUMBER.test(s)) {
    plain = s.replace(/,/g, '');
  } else if (MACHINE_NUMBER.test(s)) {
    plain = s;
  } else {
    return null;
  }
  plain = plain.replace(/^\+/, '');
  if (negative) plain = plain.startsWith('-') ? plain.slice(1) : `-${plain}`;
  return plain;
}

/** `1234.50` → `1.234,50` — the decimal places stay as the column holds them. */
function formatDeNumber(machine: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?(e.*)?$/i.exec(machine);
  if (!m) return machine;
  const grouped = m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${m[1]}${grouped}${m[3] !== undefined ? `,${m[3]}` : ''}${m[4] ?? ''}`;
}

// ── Date and time ──────────────────────────────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {};
for (const [n, names] of [
  [1, 'jan januar january jän jänner'],
  [2, 'feb februar february'],
  [3, 'mär märz mrz mar march'],
  [4, 'apr april'],
  [5, 'mai may'],
  [6, 'jun juni june'],
  [7, 'jul juli july'],
  [8, 'aug august'],
  [9, 'sep sept september'],
  [10, 'okt oktober oct october'],
  [11, 'nov november'],
  [12, 'dez dezember dec december'],
] as const) {
  for (const name of names.split(' ')) MONTHS[name] = n;
}

const TIME = String.raw`(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,6}))?)?(?:\s*Uhr)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?`;
const ISO_RE = new RegExp(
  String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:(?:T|\s+)${TIME})?$`,
  'i'
);
const COMPACT_RE = /^(\d{4})(\d{2})(\d{2})$/;
const DOTTED_RE = new RegExp(
  String.raw`^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:,?\s+${TIME})?$`,
  'i'
);
const SLASHED_RE = new RegExp(
  String.raw`^(\d{1,2})([/-])(\d{1,2})\2(\d{2}|\d{4})(?:,?\s+${TIME})?$`,
  'i'
);
const DAY_NAME_RE = new RegExp(
  String.raw`^(\d{1,2})\.?\s*([a-zäöü]+)\.?,?\s*(\d{4}|\d{2})(?:,?\s+${TIME})?$`,
  'i'
);
const NAME_DAY_RE = new RegExp(
  String.raw`^([a-zäöü]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:,?\s+${TIME})?$`,
  'i'
);

interface ParsedMoment {
  date: string;
  /** `HH:MM:SS` or with fraction; missing for a plain date. */
  time?: string;
  /** `Z` or `+02:00`; missing for local time. */
  offset?: string;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** A calendar day or `null` — `31.02.` never silently becomes March 3 (like `parseLocalDate`). */
function calendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1 || year > 9999) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  probe.setUTCFullYear(year);
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
}

/** The time groups from `TIME` (five of them, from `at`). `false` = present but impossible. */
function timeOf(m: RegExpExecArray, at: number): Omit<ParsedMoment, 'date'> | false {
  if (m[at] === undefined) return {};
  const hh = Number(m[at]);
  const mi = Number(m[at + 1]);
  const ss = m[at + 2] !== undefined ? Number(m[at + 2]) : 0;
  if (hh > 23 || mi > 59 || ss > 59) return false;
  const frac = m[at + 3] !== undefined ? `.${m[at + 3]}` : '';
  const out: Omit<ParsedMoment, 'date'> = { time: `${pad(hh)}:${pad(mi)}:${pad(ss)}${frac}` };
  const off = m[at + 4];
  if (off !== undefined) {
    if (off.toUpperCase() === 'Z') out.offset = 'Z';
    else {
      const o = /^([+-])(\d{2}):?(\d{2})?$/.exec(off)!;
      if (Number(o[2]) > 14 || Number(o[3] ?? '0') > 59) return false;
      out.offset = `${o[1]}${o[2]}:${o[3] ?? '00'}`;
    }
  }
  return out;
}

function moment(
  year: number,
  month: number,
  day: number,
  m: RegExpExecArray,
  timeAt: number
): ParsedMoment | null {
  const date = calendarDate(year, month, day);
  if (!date) return null;
  const time = timeOf(m, timeAt);
  if (time === false) return null;
  return { date, ...time };
}

/**
 * Text → day (and time, if one is present). Unambiguous are ISO (`2014-08-03`, also with `/` or
 * `.`, also `20140803`), the dot notation (`3.8.2014`, `03.08.14` — always day first) and
 * month names (`3. August 2014`, `Aug 3, 2014`). Only with `/` and `-` with the year at the end does
 * the reading decide: `dmy` reads `03/04/2014` as April 3, `mdy` as March 4.
 */
export function parseMomentText(raw: string, reading: 'dmy' | 'mdy'): ParsedMoment | null {
  const s = raw.trim().replace(/\s+/g, ' ');
  let m = ISO_RE.exec(s);
  if (m) return moment(Number(m[1]), Number(m[2]), Number(m[3]), m, 4);
  m = COMPACT_RE.exec(s);
  if (m) return moment(Number(m[1]), Number(m[2]), Number(m[3]), m, 4);
  m = DOTTED_RE.exec(s);
  if (m) return moment(fullYear(m[3]!), Number(m[2]), Number(m[1]), m, 4);
  m = SLASHED_RE.exec(s);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[3])];
    return reading === 'dmy'
      ? moment(fullYear(m[4]!), b, a, m, 5)
      : moment(fullYear(m[4]!), a, b, m, 5);
  }
  m = DAY_NAME_RE.exec(s);
  if (m) {
    const month = MONTHS[m[2]!.toLowerCase()];
    return month ? moment(fullYear(m[3]!), month, Number(m[1]), m, 4) : null;
  }
  m = NAME_DAY_RE.exec(s);
  if (m) {
    const month = MONTHS[m[1]!.toLowerCase()];
    return month ? moment(Number(m[3]), month, Number(m[2]), m, 4) : null;
  }
  return null;
}

const ORTSZEIT_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: ORTSZEIT,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** An instant (UTC text from `sourceTextSql`) in local time: day, time, offset. */
function inOrtszeit(utc: string): { date: string; time: string; offset: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(utc);
  if (!m) return null;
  const ms = Date.parse(`${m[1]}Z`);
  if (Number.isNaN(ms)) return null;
  const p = Object.fromEntries(ORTSZEIT_FORMAT.formatToParts(ms).map((x) => [x.type, x.value]));
  const local = Date.UTC(
    +p['year']!,
    +p['month']! - 1,
    +p['day']!,
    +p['hour']!,
    +p['minute']!,
    +p['second']!
  );
  const minutes = Math.round((local - ms) / 60000);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const frac = m[2] && /[1-9]/.test(m[2]) ? `.${m[2].replace(/0+$/, '')}` : '';
  return {
    date: `${p['year']}-${p['month']}-${p['day']}`,
    time: `${p['hour']}:${p['minute']}:${p['second']}${frac}`,
    offset: `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`,
  };
}

function deDate(iso: string): string {
  const [y, mo, d] = iso.split('-');
  return `${d}.${mo}.${y}`;
}

// ── The conversion of a value ──────────────────────────────────────────────────────────────────

/**
 * Converts **one** existing value (as text, as `sourceTextSql` reads it) into the text form of the
 * target type that the database accepts without further ado — or `null`: does not fit. An instant without
 * offset is local time (`applyTypeConversion` sets it that way).
 */
export function convertValue(
  value: string,
  from: ColumnKind,
  to: ColumnKind,
  reading: TypeConversionReading | null
): string | null {
  if (from === to) return value;
  switch (to) {
    case 'text':
      return toText(value, from, reading === 'de' ? 'de' : 'iso');
    case 'numeric':
      if (from === 'text') return parseNumberText(value, reading === 'en' ? 'en' : 'de');
      if (from === 'boolean') return value === 'true' ? '1' : value === 'false' ? '0' : null;
      return null;
    case 'boolean': {
      if (from === 'text') {
        const b = value.trim() === '' ? null : parseLocalBoolean(value);
        return b === null ? null : String(b);
      }
      if (from === 'numeric') {
        const n = Number(value);
        return n === 0 ? 'false' : n === 1 ? 'true' : null;
      }
      return null;
    }
    case 'date':
      if (from === 'text')
        return parseMomentText(value, reading === 'mdy' ? 'mdy' : 'dmy')?.date ?? null;
      if (from === 'timestamptz') return inOrtszeit(value)?.date ?? null;
      return null;
    case 'timestamptz': {
      if (from === 'date') return `${value} 00:00:00`;
      if (from !== 'text') return null;
      const p = parseMomentText(value, reading === 'mdy' ? 'mdy' : 'dmy');
      if (!p) return null;
      return `${p.date} ${p.time ?? '00:00:00'}${p.offset ?? ''}`;
    }
  }
}

function toText(value: string, from: ColumnKind, style: 'iso' | 'de'): string | null {
  switch (from) {
    case 'numeric':
      return style === 'de' ? formatDeNumber(value) : value;
    case 'boolean':
      return style === 'de' ? (value === 'true' ? 'ja' : 'nein') : value;
    case 'date':
      return style === 'de' ? deDate(value) : value;
    case 'timestamptz': {
      const o = inOrtszeit(value);
      if (!o) return null;
      if (style === 'iso') return `${o.date}T${o.time}${o.offset}`;
      const hm = o.time.slice(0, 5);
      const sec = o.time.slice(6, 8);
      return `${deDate(o.date)} ${hm}${sec !== '00' ? `:${sec}` : ''}`;
    }
    default:
      return value;
  }
}

// ── Measuring: what each reading does to the existing data ─────────────────────────────────────

/** An existing value (as text) and how often it appears in the column. */
export interface DistinctValue {
  value: string;
  count: number;
}

export interface ConversionSample {
  value: string;
  result: string;
}

export interface ReadingOutcome {
  /** `null` if the type pair knows only one rule. */
  reading: TypeConversionReading | null;
  /** Records whose value is converted. */
  converted: number;
  /** Records whose value does not fit and becomes empty. */
  lost: number;
  /** Up to five examples “before → after” — first those in which the readings differ. */
  samples: ConversionSample[];
  /** Up to five values that do not fit, with their frequency. */
  failures: DistinctValue[];
  /** The complete mapping old text → new value (only for execution, never in the answer). */
  mapping: Map<string, string>;
}

export interface ConversionAnalysis {
  from: ColumnKind;
  to: ColumnKind;
  /** Empty texts: they become empty without loss — ADR 0211: `''` is no value except for text. */
  emptied: number;
  outcomes: ReadingOutcome[];
  /** The reading with the fewest losses (tie: `TIE_PREFERENCE`); `null` without readings. */
  recommended: TypeConversionReading | null;
  /**
   * Do several readings read the same number of values, but **differently** (`03/04/2014`, `1.234`)? Then
   * there is no right default — the human must choose.
   */
  ambiguous: boolean;
}

const LIMIT = 5;

export function analyseConversion(
  values: readonly DistinctValue[],
  from: ColumnKind,
  to: ColumnKind
): ConversionAnalysis {
  const readings = conversionReadings(from, to);
  const blank = (v: string) => from === 'text' && to !== 'text' && v.trim() === '';
  const emptied = values.filter((v) => blank(v.value)).reduce((s, v) => s + v.count, 0);
  const present = values.filter((v) => !blank(v.value));

  const results = (readings.length > 0 ? readings : [null]).map((reading) => ({
    reading,
    out: present.map((v) => convertValue(v.value, from, to, reading)),
  }));
  // Values that come out differently depending on the reading — they show the difference, so first.
  const differs = present.map((_, i) => new Set(results.map((r) => r.out[i] ?? '∅')).size > 1);

  const outcomes: ReadingOutcome[] = results.map(({ reading, out }) => {
    const mapping = new Map<string, string>();
    let converted = 0;
    let lost = 0;
    const failures: DistinctValue[] = [];
    present.forEach((v, i) => {
      const r = out[i];
      if (r === null || r === undefined) {
        lost += v.count;
        if (failures.length < LIMIT) failures.push(v);
      } else {
        converted += v.count;
        mapping.set(v.value, r);
      }
    });
    const order = present
      .map((v, i) => ({ v, i }))
      .filter(({ i }) => out[i] !== null)
      .sort((a, b) => Number(differs[b.i]) - Number(differs[a.i]));
    const samples = order.slice(0, LIMIT).map(({ v, i }) => ({ value: v.value, result: out[i]! }));
    return { reading, converted, lost, samples, failures, mapping };
  });

  let recommended: TypeConversionReading | null = null;
  let ambiguous = false;
  if (readings.length > 0) {
    const least = Math.min(...outcomes.map((o) => o.lost));
    const best = outcomes.filter((o) => o.lost === least);
    recommended = [...best].sort(
      (a, b) => TIE_PREFERENCE.indexOf(a.reading!) - TIE_PREFERENCE.indexOf(b.reading!)
    )[0]!.reading;
    // An output format (→ text) is a matter of taste, not an ambiguity.
    ambiguous =
      from === 'text' &&
      best.length > 1 &&
      present.some((v) => new Set(best.map((o) => o.mapping.get(v.value) ?? '∅')).size > 1);
  }
  return { from, to, emptied, outcomes, recommended, ambiguous };
}

/** The reading that is executed: chosen (if it fits the type pair) or recommended. */
export function chosenOutcome(
  analysis: ConversionAnalysis,
  requested: TypeConversionReading | undefined
): ReadingOutcome | { invalid: TypeConversionReading } {
  if (requested !== undefined && conversionReadings(analysis.from, analysis.to).length > 0) {
    const found = analysis.outcomes.find((o) => o.reading === requested);
    return found ?? { invalid: requested };
  }
  return analysis.outcomes.find((o) => o.reading === analysis.recommended) ?? analysis.outcomes[0]!;
}

// ── Database: read and execute ─────────────────────────────────────────────────────────────────

interface Db {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: R[] }>;
}

/** The existing values of a column, counted per distinct text — the basis of every measurement. */
export async function readDistinctValues(
  db: Db,
  table: string,
  col: string,
  from: ColumnKind
): Promise<DistinctValue[]> {
  const res = await db.query<{ v: string; n: string }>(
    `SELECT ${sourceTextSql(col, from)} AS v, count(*) AS n FROM ${table}
      WHERE ${col} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1`
  );
  return res.rows.map((r) => ({ value: r.v, count: Number(r.n) }));
}

const TARGET_CAST: Record<ColumnKind, string> = {
  text: 'neu',
  numeric: 'neu::numeric',
  boolean: 'neu::boolean',
  date: 'neu::date',
  // With offset it is an instant, without offset local time — `AT TIME ZONE` knows daylight saving time.
  timestamptz: `CASE WHEN neu ~ '(Z|[+-]\\d{2}:\\d{2})$' THEN neu::timestamptz
                     ELSE neu::timestamp AT TIME ZONE '${ORTSZEIT}' END`,
};

/**
 * Converts the column: the mapping goes into a temporary table, a temporary function
 * looks up in it, and `ALTER COLUMN … TYPE … USING` calls it per row. Anything not mapped becomes
 * `NULL`. Everything lives in `pg_temp` and disappears with the transaction; `USING` allows no
 * subquery, a function it does.
 */
export async function applyTypeConversion(
  db: Db,
  table: string,
  col: string,
  from: ColumnKind,
  to: ColumnKind,
  mapping: ReadonlyMap<string, string>
): Promise<void> {
  await db.query(
    'CREATE TEMP TABLE IF NOT EXISTS morfira_umwandlung (alt text PRIMARY KEY, neu text NOT NULL) ON COMMIT DROP'
  );
  await db.query('TRUNCATE pg_temp.morfira_umwandlung');
  const entries = [...mapping];
  for (let i = 0; i < entries.length; i += 5000) {
    const chunk = entries.slice(i, i + 5000);
    await db.query(
      'INSERT INTO pg_temp.morfira_umwandlung (alt, neu) SELECT * FROM unnest($1::text[], $2::text[])',
      [chunk.map((e) => e[0]), chunk.map((e) => e[1])]
    );
  }
  await db.query(
    `CREATE OR REPLACE FUNCTION pg_temp.morfira_umwandeln(v text) RETURNS ${to} LANGUAGE sql STABLE
       AS $$ SELECT ${TARGET_CAST[to]} FROM pg_temp.morfira_umwandlung WHERE alt = v $$`
  );
  await db.query(
    `ALTER TABLE ${table} ALTER COLUMN ${col} TYPE ${to}
       USING pg_temp.morfira_umwandeln(${sourceTextSql(col, from)})`
  );
  await db.query(`DROP FUNCTION pg_temp.morfira_umwandeln(text)`);
}
