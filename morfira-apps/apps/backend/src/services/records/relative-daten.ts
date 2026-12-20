/**
 * **Relative date values in filters** (ADR 0572; spike V9).
 *
 * A query that a routine repeats every week must not carry “today” as a fixed date —
 * otherwise next week it reports the previous week's result (V9: replayed literally, every
 * sliding deadline stayed silent). So a filter value accepts, instead of `2026-12-02`, also an expression that
 * Morfira resolves on **every** run:
 *
 * - `today`, `today+7`, `today-1` — days;
 * - `week_start` (Monday), `month_start`, `year_start` — calendar boundaries;
 * - an offset with unit: `+3d`, `-2w`, `-1m`, `+1y` (without unit: days).
 *   “Previous month” is `month_start-1m` to `month_start-1`, “this and next week” is `week_start` to
 *   `week_start+13`.
 *
 * A fixed date stays fixed (the follow-up “until Friday”, V9 L4). “Today” is the
 * calendar day in the instance's time zone — as with `{ "$date": "today+3" }` (ADR 0390), whose
 * notation this continues.
 */

import { istRelativesDatum, loeseRelativesDatum } from '@morfira/builder-shared';

// The pure core lives in the shared package since ADR 0600 — re-exported so that no caller changes.
export { istRelativesDatum, loeseRelativesDatum };

interface FilterArt {
  field?: unknown;
  value?: unknown;
  values?: unknown;
}

/**
 * Replaces every relative expression in operator filters with the date (pure). Other values stay
 * as they are — also a text that happens to read that way, in a field that is not a date according to the schema.
 */
export function loeseRelativeFilter<T extends FilterArt>(
  where: readonly T[] | undefined,
  heute: string,
  istDatumsfeld: (feld: string) => boolean = () => true
): T[] | undefined {
  if (!where) return undefined;
  return where.map((w) => {
    if (typeof w.field === 'string' && !istDatumsfeld(w.field)) return w;
    const out: T = { ...w };
    if (istRelativesDatum(w.value)) out.value = loeseRelativesDatum(w.value, heute);
    if (Array.isArray(w.values)) {
      out.values = (w.values as unknown[]).map((v) =>
        istRelativesDatum(v) ? loeseRelativesDatum(v, heute) : v
      );
    }
    return out;
  });
}

export function loeseRelativeGleichheit(
  filters: Record<string, string>,
  heute: string,
  istDatumsfeld: (feld: string) => boolean = () => true
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(filters)) {
    out[k] = istDatumsfeld(k) && istRelativesDatum(v) ? loeseRelativesDatum(v, heute) : v;
  }
  return out;
}

/** The sentence for tool descriptions — one place, so that reading and view say the same thing. */
export const RELATIVE_DATEN_HINWEIS =
  'Date values in filters may be relative and are resolved anew on every call: today, ' +
  'today+7, today-1, week_start (Monday), month_start, year_start, with unit d/w/m/y ' +
  '(month_start-1m to month_start-1 = previous month). A fixed date YYYY-MM-DD stays fixed.';
