import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';

/**
 * **"Später" (Later) — put a matter off** (ADR 0558).
 *
 * The person says about an entry on the "Heute" (Today) page: not now. Until the day they choose,
 * it is missing from the page, from the daily summary, from "Dringendes" (Urgent) and from the worded text
 * — all read the same collection. On the day after it is back, as it is then. Nothing is
 * completed by this: whether a task is done is told by the data (I3).
 *
 * Counting is done on the calendar day of the instance — the same one on which "Heute" measures deadlines.
 */

/** For how long: until tomorrow, or a week. A "nicht jetzt" (not now) needs no more settings. */
export const DAUERN = { morgen: 1, woche: 7 } as const;
export type Dauer = keyof typeof DAUERN;

/** A person may have this many matters put off at the same time. */
export const ZURUECKGESTELLT_HOECHSTENS = 200;

/**
 * The form of a key as the collector assigns it (`aufgabe:17`, `vorlage:4`, `freigabe:…`,
 * `notiz:<id>:<checksum>`). What does not look like that cannot be an entry.
 */
const SCHLUESSEL = /^(aufgabe|vorlage|freigabe|notiz|erinnerung):[A-Za-z0-9._:-]{1,200}$/;

export function istSchluessel(v: unknown): v is string {
  return typeof v === 'string' && SCHLUESSEL.test(v);
}

/** `tag` + `tage` calendar days (pure). Noon: no jump across the clock change. */
export function tagPlus(tag: string, tage: number): string {
  const d = new Date(`${tag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

/** What the person has put off on calendar day `tag`: key → until (exclusive). */
export async function zurueckgestellt(person: string, tag: string): Promise<Map<string, string>> {
  const { rows } = await pool.query<{ schluessel: string; bis: string }>(
    `SELECT schluessel, to_char(bis, 'YYYY-MM-DD') AS bis FROM app.heute_spaeter
      WHERE person = $1 AND bis > $2::date`,
    [person, tag]
  );
  return new Map(rows.map((r) => [r.schluessel, r.bis]));
}

/**
 * Puts a matter off — until day `tag + duration`; the entry comes back on that day.
 * Expired entries of the person are cleared away by the call as well.
 */
export async function stelleZurueck(
  person: string,
  schluessel: string,
  dauer: Dauer,
  tag: string
): Promise<string> {
  const bis = tagPlus(tag, DAUERN[dauer]);
  await pool.query('DELETE FROM app.heute_spaeter WHERE person = $1 AND bis <= $2::date', [
    person,
    tag,
  ]);
  const { rows } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM app.heute_spaeter WHERE person = $1 AND schluessel <> $2`,
    [person, schluessel]
  );
  if ((rows[0]?.n ?? 0) >= ZURUECKGESTELLT_HOECHSTENS) {
    throw new AppError(
      409,
      'CONFLICT',
      `At most ${ZURUECKGESTELLT_HOECHSTENS} entries can be snoozed at the same time`,
      { grund: 'zu-viele-zurueckgestellt' }
    ).withMessageKey('serverErrors.spaeter.tooManySnoozed', { max: ZURUECKGESTELLT_HOECHSTENS });
  }
  await pool.query(
    `INSERT INTO app.heute_spaeter (person, schluessel, bis) VALUES ($1, $2, $3::date)
     ON CONFLICT (person, schluessel) DO UPDATE SET bis = EXCLUDED.bis, angelegt = now()`,
    [person, schluessel, bis]
  );
  return bis;
}

/** Brings a put-off matter back immediately. `false`: there was none. */
export async function holeZurueck(person: string, schluessel: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    'DELETE FROM app.heute_spaeter WHERE person = $1 AND schluessel = $2',
    [person, schluessel]
  );
  return (rowCount ?? 0) > 0;
}
