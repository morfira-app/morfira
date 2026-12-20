import {
  calendarLoadRange,
  calendarRangeColumns,
  calendarStartView,
  calendarVisibleRange,
  instanceDayKey,
  isDayKey,
  loadsVisibleRange,
} from '@morfira/builder-shared';
import type { ContextTree } from '@morfira/types';
import type { VisibleRangeFilter } from './types.js';

/**
 * Load only a calendar's visible period (ADR 0307).
 *
 * Until now a calendar fetched **all** rows of its source and paged in the browser. A
 * `record` source silently truncates at 1000 (ADR 0078), sorted by last change, not by
 * appointment. A business with several years of jobs would eventually have had gaps in the plan,
 * and no hint would have explained them.
 *
 * Filtering happens here and not via `${page.elements.<calendar>.from}` in the source. That way
 * stays open for **other** elements, the calendar reports `from`/`to`. For its own source it would
 * be a trap, though: `where` only knows AND, an appointment without an end would drop out, on first load
 * the value is missing, and the calendar would be its own dependent in the graph.
 */

interface RangeElement {
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown> | null;
}

/**
 * The filter for this element's source — `undefined` if it does not load by period.
 *
 * If the browser reports a period (`/resolve`), that applies. Otherwise — on first load — the one the
 * calendar is about to open with. In both cases with the buffer on both sides.
 */
export function visibleRangeFor(
  el: RangeElement,
  context: ContextTree,
  today = instanceDayKey()
): VisibleRangeFilter | undefined {
  if (!loadsVisibleRange(el.element_type, el.config)) return undefined;
  const gemeldet = el.ref_name ? context.page.elements[el.ref_name] : undefined;
  const sichtbar =
    gemeldet && isDayKey(gemeldet.from) && isDayKey(gemeldet.to) && gemeldet.from <= gemeldet.to
      ? { from: gemeldet.from, to: gemeldet.to }
      : calendarVisibleRange(calendarStartView(el.config), today);
  const { start, end } = calendarRangeColumns(el.config);
  return { start, end, ...calendarLoadRange(sichtbar) };
}

const spalte = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * Wraps the period around a SQL query: `SELECT * FROM (<query>) WHERE …`. The columns are those
 * the query **returns**, i.e. also renamed ones (`AS datum`). Bounds are bound.
 *
 * The calendar day is compared as text (`left(…, 10)`), so that `date`, `timestamp`, `timestamptz`
 * and text behave the same. The database session's time zone can shift an appointment at midnight onto the
 * neighboring day; the one-week buffer absorbs that.
 */
export function wrapSqlInRange(
  text: string,
  values: unknown[],
  range: VisibleRangeFilter
): { text: string; values: unknown[] } {
  // A trailing semicolon does not belong in a subquery; a line comment at the end
  // ends at the line break before the closing parenthesis.
  const innen = text.replace(/[\s;]+$/, '');
  const werte = [...values];
  const bind = (v: unknown) => {
    werte.push(v);
    return `$${werte.length}`;
  };
  const beginn = `CAST(kalender_zeitraum.${spalte(range.start)} AS text)`;
  const ende = range.end
    ? `coalesce(nullif(CAST(kalender_zeitraum.${spalte(range.end)} AS text), ''), ${beginn})`
    : beginn;
  return {
    text:
      `SELECT * FROM (\n${innen}\n) AS kalender_zeitraum ` +
      `WHERE left(${beginn}, 10) <= ${bind(range.to)} AND left(${ende}, 10) >= ${bind(range.from)}`,
    values: werte,
  };
}
