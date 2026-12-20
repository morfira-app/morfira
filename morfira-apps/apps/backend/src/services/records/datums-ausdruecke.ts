/**
 * Date expressions relative to “today” in record values (demo finding L12, ADR 0390).
 *
 * Sample data that a build assistant creates was tied to the day of the build: best-before warnings, pickups,
 * deadlines and time bookings were right only on that one day. In three days every batch
 * had expired, the start page was empty. With an expression the assistant writes “today + 3” instead of
 * “2026-11-06” — and can thus at least create data that fits the build day, without calculating it.
 *
 * Form: `{ "$date": "today+3" }` → `YYYY-MM-DD`, `{ "$datetime": "today-14 07:30" }` →
 * `YYYY-MM-DDTHH:mm`. Allowed are `today`, `today+N`, `today-N` (days), for `$datetime` optionally a
 * time `HH:mm`. “Today” is the calendar day in the instance's time zone.
 */

const AUSDRUCK = /^today(?:\s*([+-])\s*(\d{1,4}))?(?:\s+([01]\d|2[0-3]):([0-5]\d))?$/;

export class DatumsAusdruckFehler extends Error {}

/** The calendar day `jetzt` in `zeitzone` as `YYYY-MM-DD`. */
export function kalendertag(jetzt: Date, zeitzone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: zeitzone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(jetzt);
}

function tagPlus(tag: string, tage: number): string {
  const d = new Date(`${tag}T12:00:00Z`); // Noon: no jump across the clock change
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

function berechne(art: '$date' | '$datetime', text: string, heute: string): string {
  const m = AUSDRUCK.exec(text.trim());
  if (!m) {
    throw new DatumsAusdruckFehler(
      `${art}: "${text}" is not understood — use "today", "today+3", "today-14"${
        art === '$datetime' ? ' or "today-14 07:30"' : ''
      }`
    );
  }
  const [, vorzeichen, zahl, stunde, minute] = m;
  const tag = tagPlus(heute, zahl ? (vorzeichen === '-' ? -1 : 1) * Number(zahl) : 0);
  if (art === '$date') {
    if (stunde) throw new DatumsAusdruckFehler(`$date: "${text}" has a time — use $datetime`);
    return tag;
  }
  return `${tag}T${stunde ?? '00'}:${minute ?? '00'}`;
}

/** Replaces every value `{ $date: … }` or `{ $datetime: … }` of the first level with the date. */
export function loeseDatumsausdruecke(
  daten: Record<string, unknown>,
  heute: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [feld, wert] of Object.entries(daten)) {
    if (wert && typeof wert === 'object' && !Array.isArray(wert)) {
      const keys = Object.keys(wert);
      const art = keys[0];
      if (keys.length === 1 && (art === '$date' || art === '$datetime')) {
        const text = (wert as Record<string, unknown>)[art];
        if (typeof text !== 'string') {
          throw new DatumsAusdruckFehler(`${feld}: ${art} needs a text like "today+3"`);
        }
        try {
          out[feld] = berechne(art, text, heute);
        } catch (err) {
          throw new DatumsAusdruckFehler(`${feld}: ${(err as Error).message}`);
        }
        continue;
      }
    }
    out[feld] = wert;
  }
  return out;
}
