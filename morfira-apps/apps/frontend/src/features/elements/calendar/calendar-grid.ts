/**
 * Pure helpers for the `calendar` element: build a Monday-first month grid and
 * bucket data rows onto their day. Kept separate so the date math is unit-testable.
 */

import { parseCellDate } from '../table/cell-date.js';

export interface CalendarDay {
  /** ISO yyyy-mm-dd. */
  date: string;
  day: number;
  inMonth: boolean;
}

/** Returns 6×7 = 42 cells covering the month of `year`/`month` (month: 0-11). */
export function buildMonthGrid(year: number, month: number): CalendarDay[] {
  const first = new Date(Date.UTC(year, month, 1));
  // JS getUTCDay: 0=Sun..6=Sat. Shift so Monday=0.
  const startOffset = (first.getUTCDay() + 6) % 7;
  const gridStart = new Date(Date.UTC(year, month, 1 - startOffset));

  const days: CalendarDay[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setUTCDate(gridStart.getUTCDate() + i);
    days.push({
      date: d.toISOString().slice(0, 10),
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === month,
    });
  }
  return days;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The calendar day of a value **in local time** (`YYYY-MM-DD`), `null` for empty and unreadable values.
 *
 * Until 2026-10 the calendar assigned by UTC (`toISOString().slice(0, 10)`): A point in time
 * between 0 and 2 o'clock German time landed on the previous day, as did a date that the server delivers as
 * midnight of its time zone. A pure calendar day stays as it is; it is read
 * with the same reader as in the table (`parseCellDate`, ADR 0266), also `DD.MM.YYYY`.
 */
export function localDayKey(value: unknown): string | null {
  const date = parseCellDate(value);
  if (!date) return null;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Groups rows by their `dateColumn` value — the local calendar day (`localDayKey`). */
export function bucketByDay(
  rows: Record<string, unknown>[],
  dateColumn: string
): Map<string, Record<string, unknown>[]> {
  const map = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const key = localDayKey(row[dateColumn]);
    if (!key) continue;
    const list = map.get(key) ?? [];
    list.push(row);
    map.set(key, list);
  }
  return map;
}

// ── Periods as bars (ADR 0301) ─────────────────────────────────────────────────────────

/** An appointment of the calendar: start and end as calendar days of local time (both inclusive). */
export interface CalendarItem {
  row: Record<string, unknown>;
  start: string;
  end: string;
}

/**
 * The rows as appointments. Without `endColumn` or with an empty end an appointment is single-day, as before
 * ADR 0301. An end **before** the start is a typo in the record, no reason to hide the
 * appointment — it appears single-day at the start.
 */
export function calendarItems(
  rows: Record<string, unknown>[],
  dateColumn: string,
  endColumn?: string
): CalendarItem[] {
  const items: CalendarItem[] = [];
  for (const row of rows) {
    const start = localDayKey(row[dateColumn]);
    if (!start) continue;
    const ende = endColumn ? localDayKey(row[endColumn]) : null;
    items.push({ row, start, end: ende && ende >= start ? ende : start });
  }
  return items;
}

/**
 * The working days as ISO weekdays (1 = Monday … 7 = Sunday). Empty or invalid means “not
 * set”: bars then run through all days, the weekend is only marked.
 */
export function normalizeWorkdays(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const tage = [...new Set(value.map(Number))].filter(
    (d) => Number.isInteger(d) && d >= 1 && d <= 7
  );
  return tage.length > 0 ? tage.sort((a, b) => a - b) : null;
}

/** A piece of a bar in a calendar week. */
export interface BarSegment {
  item: CalendarItem;
  /** Index of the week in the grid (0–5). */
  week: number;
  /** Erste Spalte (0 = Montag). */
  col: number;
  /** Number of columns. */
  span: number;
  /** Lane within the week (0 = top). */
  lane: number;
  /** The appointment began before this piece (previous week or before a day off). */
  continuesBefore: boolean;
  /** The appointment continues after this piece. */
  continuesAfter: boolean;
}

export interface WeekLayout {
  /** Visible pieces — lane less than `maxLanes`. */
  segments: BarSegment[];
  /** Per calendar day the number of appointments that got no visible lane anymore (“+N”). */
  hidden: Map<string, number>;
}

/** Is the day in column `col` (0 = Monday) off? Without working days only the weekend counts. */
export function isFreeColumn(col: number, workdays: number[] | null): boolean {
  return workdays ? !workdays.includes(col + 1) : col >= 5;
}

/** The holidays a calendar knows — only the question “is this day one?” (ADR 0306). */
export interface HolidaySet {
  has(day: string): boolean;
}

/**
 * Is `day` a working day? A weekday from `workdays` that is not a holiday. Holidays count
 * as off only with working days — without them bars run through all days, and a holiday is only marked,
 * like the weekend.
 */
export function isWorkday(
  day: string,
  workdays: readonly number[],
  holidays?: HolidaySet | null
): boolean {
  return workdays.includes(isoWeekday(day)) && !holidays?.has(day);
}

/**
 * Lays the appointments as bars over the month grid: per calendar week one piece, with working days
 * one per contiguous sequence of working days. The lanes are assigned by the week itself — the
 * appointment that begins earlier, the longer one on a tie, gets the upper one —, so that two bars
 * never overlap. What exceeds `maxLanes` counts per day as “+N”.
 *
 * An appointment that falls **only** on days off (a Saturday job with working days Mon–Fri) stays
 * visible: Skipping means not continuing the bar over days off, not deleting it.
 */
export function layoutWeeks(
  grid: CalendarDay[],
  items: CalendarItem[],
  opts: { workdays?: number[] | null; holidays?: HolidaySet | null; maxLanes: number }
): WeekLayout {
  const workdays = opts.workdays ?? null;
  const holidays = opts.holidays ?? null;
  const roh: Omit<BarSegment, 'lane'>[] = [];

  for (let week = 0; week * 7 < grid.length; week++) {
    const tage = grid.slice(week * 7, week * 7 + 7).map((c) => c.date);
    const erster = tage[0]!;
    const letzter = tage[tage.length - 1]!;
    for (const item of items) {
      if (item.end < erster || item.start > letzter) continue;
      const von = tage.findIndex((d) => d >= item.start);
      let bis = tage.length - 1;
      while (bis > 0 && tage[bis]! > item.end) bis--;
      // Without a single working day in the whole appointment nothing is skipped (see above).
      const ganzFrei =
        workdays !== null &&
        !enumerateDays(item.start, item.end).some((d) => isWorkday(d, workdays, holidays));
      const laeufe: Array<[number, number]> = [];
      let lauf: number | null = null;
      for (let c = von; c <= bis; c++) {
        const frei = workdays !== null && !ganzFrei && !isWorkday(tage[c]!, workdays, holidays);
        if (frei) {
          if (lauf !== null) laeufe.push([lauf, c - 1]);
          lauf = null;
        } else if (lauf === null) {
          lauf = c;
        }
      }
      if (lauf !== null) laeufe.push([lauf, bis]);
      for (const [a, b] of laeufe) {
        roh.push({
          item,
          week,
          col: a,
          span: b - a + 1,
          continuesBefore: tage[a]! > item.start,
          continuesAfter: tage[b]! < item.end,
        });
      }
    }
  }

  const segments: BarSegment[] = [];
  const hidden = new Map<string, number>();
  for (let week = 0; week * 7 < grid.length; week++) {
    const stuecke = roh
      .filter((s) => s.week === week)
      .sort(
        (x, y) =>
          x.item.start.localeCompare(y.item.start) ||
          y.item.end.localeCompare(x.item.end) ||
          x.col - y.col
      );
    // Lane assignment: An appointment keeps the same lane in its week, even if a day off splits it
    // into two pieces — otherwise the pieces of one job would jump on top of each other.
    const belegt: boolean[][] = [];
    const spurJeTermin = new Map<CalendarItem, number>();
    const frei = (lane: number, s: Omit<BarSegment, 'lane'>) =>
      Array.from({ length: s.span }, (_, i) => !belegt[lane]?.[s.col + i]).every(Boolean);
    for (const s of stuecke) {
      let lane = spurJeTermin.get(s.item);
      if (lane === undefined || !frei(lane, s)) {
        lane = 0;
        while (!frei(lane, s)) lane++;
        spurJeTermin.set(s.item, lane);
      }
      belegt[lane] ??= [];
      for (let i = 0; i < s.span; i++) belegt[lane]![s.col + i] = true;
      if (lane < opts.maxLanes) {
        segments.push({ ...s, lane });
      } else {
        for (let i = 0; i < s.span; i++) {
          const tag = grid[week * 7 + s.col + i]!.date;
          hidden.set(tag, (hidden.get(tag) ?? 0) + 1);
        }
      }
    }
  }
  return { segments, hidden };
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a calendar day `YYYY-MM-DD`. */
function isoWeekday(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** All calendar days from `start` to `end` (inclusive). */
function enumerateDays(start: string, end: string): string[] {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  const out: string[] = [];
  const cur = new Date(Date.UTC(y, m - 1, d));
  // Upper bound against data errors (end in the year 9999): a calendar shows weeks at most.
  for (let i = 0; i < 400; i++) {
    const key = cur.toISOString().slice(0, 10);
    if (key > end) break;
    out.push(key);
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

// ── Week and resources (ADR 0303) ─────────────────────────────────────────────────────────

/** Kalendertag `JJJJ-MM-TT` + `n` Tage. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The Monday of the week in which `day` lies. */
export function weekStart(day: string): string {
  return addDays(day, 1 - isoWeekday(day));
}

/** The seven days of the week around `day` (Monday first) as the grid of a week. */
export function buildWeekGrid(day: string): CalendarDay[] {
  const montag = weekStart(day);
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(montag, i);
    return { date, day: Number(date.slice(8, 10)), inMonth: true };
  });
}

/** The ISO calendar week of a day (the week with the first Thursday of the year is week 1). */
export function isoWeekNumber(day: string): number {
  const donnerstag = addDays(day, 4 - isoWeekday(day));
  const jahresanfang = `${donnerstag.slice(0, 4)}-01-01`;
  const tage =
    (Date.parse(`${donnerstag}T00:00:00Z`) - Date.parse(`${jahresanfang}T00:00:00Z`)) / 86_400_000;
  return Math.floor(tage / 7) + 1;
}

/** A row of the resource view. `key` is the value of the resource column, `''` = unassigned. */
export interface ResourceRow {
  key: string;
  /** From the data model (selection value) — appears even without an appointment. */
  declared: boolean;
}

/** The resource value of a row as text; empty means “unassigned”. */
export function resourceKey(row: Record<string, unknown>, resourceColumn: string): string {
  const v = row[resourceColumn];
  return v === null || v === undefined ? '' : String(v).trim();
}

/**
 * The rows of the resource view: first the selection values of the
 * data model in their order — a crew without a job is shown anyway, otherwise you would not see
 * who is free —, then occurring values that the model does not know (alphabetical), last
 * “unassigned”, if an appointment has none.
 */
export function resourceRows(
  items: CalendarItem[],
  resourceColumn: string,
  declared: readonly string[] | null
): ResourceRow[] {
  const bekannt = new Set(declared ?? []);
  const vorkommend = new Set(items.map((i) => resourceKey(i.row, resourceColumn)));
  const out: ResourceRow[] = (declared ?? []).map((key) => ({ key, declared: true }));
  const fremd = [...vorkommend]
    .filter((k) => k !== '' && !bekannt.has(k))
    .sort((a, b) => a.localeCompare(b, 'de'));
  out.push(...fremd.map((key) => ({ key, declared: false })));
  if (vorkommend.has('')) out.push({ key: '', declared: false });
  return out;
}

/** Per resource row the bars of the week — the same arrangement as in the month, only per row. */
export function layoutResources(
  week: CalendarDay[],
  items: CalendarItem[],
  resourceColumn: string,
  rowsOfResources: ResourceRow[],
  opts: { workdays?: number[] | null; holidays?: HolidaySet | null; maxLanes: number }
): Map<string, WeekLayout> {
  const out = new Map<string, WeekLayout>();
  for (const r of rowsOfResources) {
    const eigene = items.filter((i) => resourceKey(i.row, resourceColumn) === r.key);
    out.set(r.key, layoutWeeks(week, eigene, opts));
  }
  return out;
}

/**
 * Colors per resource when no color column is set: dark enough for white text, readable in both
 * color schemes. Explicitly set colors (`resourceColors`) win.
 */
export const RESOURCE_PALETTE = [
  '#2563eb',
  '#ea580c',
  '#16a34a',
  '#9333ea',
  '#db2777',
  '#0891b2',
  '#ca8a04',
  '#4f46e5',
];

/** The color of a resource: set (checked by the caller) or from the palette by position. */
export function resourceColor(
  key: string,
  index: number,
  explicit: Record<string, string | null> | null
): string {
  const gesetzt = explicit?.[key];
  if (gesetzt) return gesetzt;
  if (key === '') return '#64748b';
  return RESOURCE_PALETTE[index % RESOURCE_PALETTE.length]!;
}

// ── Ziehen (ADR 0305) ───────────────────────────────────────────────────────────────────────

/** Number of working days from `start` to `end` (both inclusive), holidays not counted. */
export function countWorkdays(
  start: string,
  end: string,
  workdays: readonly number[],
  holidays?: HolidaySet | null
): number {
  return enumerateDays(start, end).filter((d) => isWorkday(d, workdays, holidays)).length;
}

/**
 * The day on which, from `start`, the `n`-th working day is reached (`start` counts if it is one).
 * If an appointment falls on a day off, it begins there and ends after `n` working days.
 */
export function endAfterWorkdays(
  start: string,
  n: number,
  workdays: readonly number[],
  holidays?: HolidaySet | null
): string {
  let tag = start;
  let gezaehlt = isWorkday(tag, workdays, holidays) ? 1 : 0;
  // Upper bound like `enumerateDays`: Working days without a single hit do not exist
  // (`normalizeWorkdays` lets no empty list through), but a data error should not hang.
  for (let i = 0; gezaehlt < n && i < 400; i++) {
    tag = addDays(tag, 1);
    if (isWorkday(tag, workdays, holidays)) gezaehlt++;
  }
  return tag;
}

/** Days from `a` to `b` (negative if `b` lies before). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** The new period of an appointment. */
export interface PlannedRange {
  start: string;
  end: string;
}

/**
 * Moving: The appointment moves by as many days as lie between the grabbed and the target day.
 * With working days it keeps its duration **in working days** — three working days stay
 * three, even if a weekend now lies in between.
 * Without working days, or if the appointment lies only on days off, it keeps its calendar days.
 * Holidays are days off like the weekend (ADR 0306): A two-day appointment that begins on the Thursday
 * before Good Friday ends on the Tuesday after Easter.
 */
export function planMove(
  item: CalendarItem,
  grabDay: string,
  dropDay: string,
  workdays: readonly number[] | null,
  holidays?: HolidaySet | null
): PlannedRange {
  const start = addDays(item.start, daysBetween(grabDay, dropDay));
  const arbeitstage = workdays ? countWorkdays(item.start, item.end, workdays, holidays) : 0;
  if (!workdays || arbeitstage === 0) {
    return { start, end: addDays(item.end, daysBetween(item.start, start)) };
  }
  return { start, end: endAfterWorkdays(start, arbeitstage, workdays, holidays) };
}

/** Dragging the end: The end becomes the target day, never earlier than the start. */
export function planResize(item: CalendarItem, dropDay: string): PlannedRange {
  return { start: item.start, end: dropDay < item.start ? item.start : dropDay };
}

const NUR_TAG = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The value that is written for the new calendar day. A pure calendar day (or a
 * point in time at midnight local time, which is how some sources deliver a date) becomes `YYYY-MM-DD`;
 * a point in time with a time of day keeps it — an appointment at 7:30 is, after moving, on the new
 * day at 7:30, not at midnight.
 */
export function shiftDateValue(raw: unknown, day: string): string {
  if (typeof raw === 'string' && NUR_TAG.test(raw.trim())) return day;
  const alt = parseCellDate(raw);
  if (!alt) return day;
  const mitternacht =
    alt.getHours() === 0 &&
    alt.getMinutes() === 0 &&
    alt.getSeconds() === 0 &&
    alt.getMilliseconds() === 0;
  if (mitternacht) return day;
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const neu = new Date(alt);
  neu.setFullYear(y, m - 1, d);
  return neu.toISOString();
}
