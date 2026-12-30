/**
 * How the calendar writes a day (ADR 0590): words in the interface language, order and separators of the
 * region. A day is a date without a time (`2026-10-19`), so everything is computed in UTC. The locale comes
 * from `lib/format-locale.ts`.
 */

const format = (locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });

/** The day through `write`; what is no day (a drop target without one) stays as it is. */
function written(day: string, write: (date: Date) => string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : write(date);
}

/** Month and year of a day: `Oktober 2026`, `October 2026`. */
export const monthTitle = (day: string, locale: string): string =>
  written(day, (d) => format(locale, { month: 'long', year: 'numeric' }).format(d));

/** Day and month: `19.10.`, `19/10`. */
export const shortDay = (day: string, locale: string): string =>
  written(day, (d) => format(locale, { day: '2-digit', month: '2-digit' }).format(d));

/** The day alone, as it stands next to a weekday: `19.` in German, `19` in English. */
export const dayOfMonth = (day: string, locale: string): string =>
  written(day, (d) => {
    const parts = format(locale, { weekday: 'short', day: '2-digit' }).formatToParts(d);
    const at = parts.findIndex((p) => p.type === 'day');
    return `${parts[at]!.value}${parts[at + 1]?.value.startsWith('.') ? '.' : ''}`;
  });

/** The weekdays from Monday on: `Mo` … `So`, `Mon` … `Sun`. */
export function weekdayNames(locale: string): string[] {
  const name = format(locale, { weekday: 'short' });
  // 5 January 1970 was a Monday.
  return Array.from({ length: 7 }, (_, i) => name.format(new Date(Date.UTC(1970, 0, 5 + i))));
}
