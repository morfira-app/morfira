/**
 * **Relative date values** (Apps ADR 0572, gap W11): `today`, `today+7`, `week_start`,
 * `month_start-1m` … — an expression a query carries instead of a fixed date, resolved against a
 * calendar day. Shared since ADR 0600: the backend resolves filters with it, the evidence below an
 * answer shows them as the date the answer meant — one rule, not two.
 */

const RELATIV = /^(today|week_start|month_start|year_start)\s*(?:([+-])\s*(\d{1,4})\s*([dwmy])?)?$/;

/** Is `wert` a relative date expression (pure)? */
export function istRelativesDatum(wert: unknown): wert is string {
  return typeof wert === 'string' && RELATIV.test(wert.trim());
}

function datum(tag: string): Date {
  return new Date(`${tag}T12:00:00Z`); // Noon: no jump across the daylight saving switch
}

/** Resolves an expression to `YYYY-MM-DD`, relative to the calendar day `heute` (pure). */
export function loeseRelativesDatum(wert: string, heute: string): string {
  const m = RELATIV.exec(wert.trim());
  if (!m) return wert;
  const [, basis, vorzeichen, zahl, einheit] = m;
  const d = datum(heute);
  if (basis === 'week_start') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (basis === 'month_start') d.setUTCDate(1);
  if (basis === 'year_start') d.setUTCMonth(0, 1);
  if (zahl) {
    const n = (vorzeichen === '-' ? -1 : 1) * Number(zahl);
    const e = einheit ?? 'd';
    if (e === 'd') d.setUTCDate(d.getUTCDate() + n);
    if (e === 'w') d.setUTCDate(d.getUTCDate() + 7 * n);
    if (e === 'y') d.setUTCFullYear(d.getUTCFullYear() + n);
    if (e === 'm') {
      // Month end stays month end: Mar 31 − 1 month is Feb 28/29, not Mar 3.
      const tag = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + n);
      const letzter = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(tag, letzter));
    }
  }
  return d.toISOString().slice(0, 10);
}
