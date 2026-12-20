/**
 * The time range that a calendar shows and loads (ADR 0307) — **one** calculation for browser and
 * server.
 *
 * With `loadVisibleRange` the calendar fetches only the appointments that reach into the visible
 * range. On the first load the server does not know this range, because the calendar is not yet
 * mounted. It therefore calculates it from the same view and the same day as the browser will
 * shortly. Two interpretations of it would make the first look lose appointments.
 */

/** The views of the calendar (ADR 0301/0303). */
export type CalendarRangeView = 'month' | 'week' | 'resources';

/** A range of calendar days (`YYYY-MM-DD`), both ends included. */
export interface DayRange {
  from: string;
  to: string;
}

/**
 * This many days the calendar loads on both sides of the visible range.
 *
 * For two reasons: paging one week further then needs no request, and an appointment with a time of
 * day does not drop out through the difference between local time and the database's time.
 * Today it is already Monday on the server, still Sunday in the browser — the buffer covers that.
 */
export const CALENDAR_RANGE_PADDING_DAYS = 7;

/**
 * The time zone in which the server calculates “today” when it loads the first range — the same default
 * as the evaluation of AI usage. The browser uses it to recheck what the server loaded:
 * if its own today lies elsewhere (another day, another week, another month), it reloads.
 */
export const CALENDAR_INSTANCE_TIMEZONE = 'Europe/Berlin';

/** The calendar day of the instance (`YYYY-MM-DD`). */
export function instanceDayKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: CALENDAR_INSTANCE_TIMEZONE }).format(now);
}

const TAG = /^\d{4}-\d{2}-\d{2}$/;

/** Is this a calendar day `YYYY-MM-DD` that exists as a date? */
export function isDayKey(value: unknown): value is string {
  if (typeof value !== 'string' || !TAG.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** `day` plus `n` days, calculated without a time zone. */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * The view with which a calendar opens — the same rule as in the element: resources only with a
 * resource column, otherwise the month.
 */
export function calendarStartView(
  config: Record<string, unknown> | null | undefined
): CalendarRangeView {
  const view = config?.['view'];
  const resourceColumn = config?.['resourceColumn'];
  if (view === 'week') return 'week';
  if (view === 'resources' && typeof resourceColumn === 'string' && resourceColumn !== '')
    return 'resources';
  return 'month';
}

/**
 * The visible range: in the month the grid of six weeks from the Monday before the first, in
 * week and resources Monday to Sunday of the week around `anchor`.
 */
export function calendarVisibleRange(view: CalendarRangeView, anchor: string): DayRange {
  const [y, m, d] = anchor.split('-').map(Number) as [number, number, number];
  if (view === 'month') {
    const erster = new Date(Date.UTC(y, m - 1, 1));
    const versatz = (erster.getUTCDay() + 6) % 7;
    const from = shiftDay(erster.toISOString().slice(0, 10), -versatz);
    return { from, to: shiftDay(from, 41) };
  }
  const wochentag = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const from = shiftDay(anchor, -wochentag);
  return { from, to: shiftDay(from, 6) };
}

/** The range that is loaded for a visible one: wider by the buffer on both sides. */
export function calendarLoadRange(visible: DayRange): DayRange {
  return {
    from: shiftDay(visible.from, -CALENDAR_RANGE_PADDING_DAYS),
    to: shiftDay(visible.to, CALENDAR_RANGE_PADDING_DAYS),
  };
}

/** Does `inner` lie entirely within `outer`? ISO days compare correctly as text. */
export function rangeCovers(outer: DayRange, inner: DayRange): boolean {
  return outer.from <= inner.from && inner.to <= outer.to;
}

/** Does this element load only its visible range? */
export function loadsVisibleRange(
  elementType: string,
  config: Record<string, unknown> | null | undefined
): boolean {
  return elementType === 'calendar' && config?.['loadVisibleRange'] === true;
}

/** The columns by which filtering happens — the same defaults as in the element. */
export function calendarRangeColumns(config: Record<string, unknown> | null | undefined): {
  start: string;
  end: string | null;
} {
  const start = config?.['dateColumn'];
  const end = config?.['endColumn'];
  return {
    start: typeof start === 'string' && start !== '' ? start : 'date',
    end: typeof end === 'string' && end !== '' ? end : null,
  };
}
