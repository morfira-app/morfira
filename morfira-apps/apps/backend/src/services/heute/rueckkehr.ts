import { pool } from '../../db/pool.js';

/**
 * **Return briefing** (ADR 0582): whoever comes back after vacation or illness sees once on "Heute"
 * (Today) what happened in between — without a model, counted from what Morfira keeps anyway.
 *
 * "Weg gewesen" (been away) means: **three days** without a visit to the page (`heute_stand.zuletzt_da`). The start
 * is recorded at the first visit afterwards in `rueckkehr_seit` — **before** the visit itself
 * updates `zuletzt_da`, otherwise the gap would already be closed again. The briefing stays until the person
 * closes it; a reload does not take it away.
 */

export const ABWESEND_AB_TAGEN = 3;

export interface Rueckkehr {
  seit: string;
  tage: number;
  /** Messages in the bell without an app (Heute, reminders, routines) since the last visit. */
  meldungen: number;
  erinnerungen: number;
  routinen: number;
  /** Conditional resubmissions that lapsed without a report in the meantime (ADR 0581). */
  entfallen: number;
}

/** Records the start of an absence if there is one — before `zuletzt_da` is updated. */
export async function rueckkehrMerken(person: string): Promise<void> {
  await pool.query(
    `UPDATE app.heute_stand SET rueckkehr_seit = zuletzt_da
      WHERE person = $1 AND rueckkehr_seit IS NULL
        AND zuletzt_da < now() - make_interval(days => $2)`,
    [person, ABWESEND_AB_TAGEN]
  );
}

export async function rueckkehrVon(
  person: string,
  jetzt: Date = new Date()
): Promise<Rueckkehr | null> {
  const { rows } = await pool.query<{ seit: Date | null }>(
    'SELECT rueckkehr_seit AS seit FROM app.heute_stand WHERE person = $1',
    [person]
  );
  const seit = rows[0]?.seit;
  if (!seit) return null;
  const zahl = async (sql: string): Promise<number> => {
    const r = await pool.query<{ n: string }>(sql, [person, seit]);
    return Number(r.rows[0]?.n ?? 0);
  };
  const [meldungen, erinnerungen, routinen, entfallen] = await Promise.all([
    zahl(
      `SELECT count(*) AS n FROM app.application_notification
        WHERE recipient = $1 AND app_id IS NULL AND created_at > $2`
    ),
    zahl(`SELECT count(*) AS n FROM app.erinnerung WHERE person = $1 AND gemeldet_am > $2`),
    zahl(`SELECT count(*) AS n FROM app.routine WHERE person = $1 AND letzte_meldung_am > $2`),
    zahl(
      `SELECT count(*) AS n FROM app.erinnerung
        WHERE person = $1 AND entfallen IS NOT NULL AND erledigt_am > $2`
    ),
  ]);
  return {
    seit: new Date(seit).toISOString(),
    tage: Math.floor((jetzt.getTime() - new Date(seit).getTime()) / 86_400_000),
    meldungen,
    erinnerungen,
    routinen,
    entfallen,
  };
}

/** The person has read the briefing. */
export async function rueckkehrGelesen(person: string): Promise<void> {
  await pool.query('UPDATE app.heute_stand SET rueckkehr_seit = NULL WHERE person = $1', [person]);
}
