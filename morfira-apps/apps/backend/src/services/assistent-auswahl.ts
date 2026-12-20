import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * Follow-up questions of the assistant with fixed answers (ADR 0580). One row per run and question; the
 * bar fetches them after the run via its identifier. They belong to the person's data (ADR 0578,
 * `TABELLEN_DER_PERSON`) and lapse after a day — like the trace of the runs.
 */

export interface Auswahl {
  frage: string;
  antworten: string[];
}

export async function legeAuswahlAn(
  person: string,
  runId: string,
  frage: string,
  antworten: string[]
): Promise<void> {
  const f = frage.trim();
  const a = [...new Set(antworten.map((x) => x.trim()).filter(Boolean))];
  if (!f || f.length > 300)
    throw new AppError(400, 'BAD_REQUEST', 'frage: 1 to 300 characters').withMessageKey(
      'serverErrors.assistentAuswahl.frageLength'
    );
  if (a.length < 2 || a.length > 5 || a.some((x) => x.length > 120)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'antworten: 2 to 5 distinct, each up to 120 characters'
    ).withMessageKey('serverErrors.assistentAuswahl.antwortenCount');
  }
  await pool.query(
    `INSERT INTO app.assistent_auswahl (person, run_id, frage, optionen) VALUES ($1, $2, $3, $4)`,
    [person, runId, f, JSON.stringify(a)]
  );
  await pool.query(
    `DELETE FROM app.assistent_auswahl WHERE angelegt_am < now() - interval '1 day'`
  );
}

/** The last follow-up question of a run — only one's own (filtered purely by `person`). */
export async function auswahlZumLauf(person: string, runId: string): Promise<Auswahl | null> {
  const { rows } = await pool.query<{ frage: string; optionen: unknown }>(
    `SELECT frage, optionen FROM app.assistent_auswahl
      WHERE person = $1 AND run_id = $2 ORDER BY id DESC LIMIT 1`,
    [person, runId]
  );
  const z = rows[0];
  if (!z || !Array.isArray(z.optionen)) return null;
  return {
    frage: z.frage,
    antworten: z.optionen.filter((x): x is string => typeof x === 'string'),
  };
}
