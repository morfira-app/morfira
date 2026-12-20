import { pool } from '../../db/pool.js';

/**
 * **Up to where "Neu" (New) is seen** (ADR 0548). The mark moves only when the person says so. Without a
 * mark "Neu" begins with the previous day of the instance; it never reaches further back than `FENSTER_TAGE` —
 * whoever was away for three weeks does not read three weeks of changes, but opens their apps.
 */

export const FENSTER_TAGE = 7;

export interface Fenster {
  /** From here "Neu" counts. */
  seit: Date;
  /** The mark was further back than the window — the page does not show anything older. */
  gekuerzt: boolean;
  /** Has the person ever said "gesehen" (seen)? */
  markiert: boolean;
}

/** The start of calendar day `tag` in `zeitzone` — the database knows the clock change. */
async function tagesbeginn(tag: string, zeitzone: string): Promise<Date> {
  const { rows } = await pool.query<{ t: Date }>(
    'SELECT ($1::date::timestamp AT TIME ZONE $2) AS t',
    [tag, zeitzone]
  );
  return rows[0]!.t;
}

export async function fenster(
  person: string,
  jetzt: Date,
  gestern: string,
  zeitzone: string
): Promise<Fenster> {
  const { rows } = await pool.query<{ gesehen_bis: Date }>(
    'SELECT gesehen_bis FROM app.heute_stand WHERE person = $1',
    [person]
  );
  const grenze = new Date(jetzt.getTime() - FENSTER_TAGE * 86_400_000);
  const marke = rows[0]?.gesehen_bis ?? null;
  if (!marke)
    return { seit: await tagesbeginn(gestern, zeitzone), gekuerzt: false, markiert: false };
  return marke < grenze
    ? { seit: grenze, gekuerzt: true, markiert: true }
    : { seit: marke, gekuerzt: false, markiert: true };
}

/** "Seen up to `bis`" — never into the future and never back behind a later mark. */
export async function alsGesehen(
  person: string,
  bis: Date,
  jetzt: Date = new Date()
): Promise<Date> {
  const wert = bis > jetzt ? jetzt : bis;
  const { rows } = await pool.query<{ gesehen_bis: Date }>(
    `INSERT INTO app.heute_stand (person, gesehen_bis) VALUES ($1, $2)
     ON CONFLICT (person) DO UPDATE
       SET gesehen_bis = greatest(app.heute_stand.gesehen_bis, EXCLUDED.gesehen_bis),
           geaendert_am = now()
     RETURNING gesehen_bis`,
    [person, wert]
  );
  return rows[0]!.gesehen_bis;
}
