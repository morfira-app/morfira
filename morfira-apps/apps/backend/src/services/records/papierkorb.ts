import type { Pool, PoolClient } from 'pg';
import { pool as standardPool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { spaltenVon, wiederherstellenSql } from './lauf-ruecknahme.js';

/**
 * Recycle bin of an app (ADR 0612): deleted records can be restored for `PAPIERKORB_TAGE` days.
 *
 * The content is the history entry of the delete — since mig. 324 the log trigger records the state
 * before every delete in `vorher`. A record is in the bin while its delete is the **latest** history
 * entry for its key (restoring it or creating the key anew ends that) and the period has not run
 * out. Afterwards `papierkorbLeeren` removes the content (`app.papierkorb_leeren`).
 */
export const PAPIERKORB_TAGE = 30;

export interface PapierkorbEintrag {
  /** The history entry of the delete — the handle for restoring. */
  id: number;
  collection: string;
  recordKey: string;
  geloeschtAm: string;
  geloeschtVon: string | null;
  /** What the record held — for recognizing it in the list. */
  daten: Record<string, unknown>;
}

const LISTE_SQL = `
  SELECT h.id, h.collection, h.record_key, h.changed_at, h.changed_by, h.vorher
    FROM app.application_record_history h
   WHERE h.app_id = $1 AND h.action = 'delete' AND h.vorher IS NOT NULL
     AND h.changed_at > now() - make_interval(days => $2::int)
     AND ($3::bigint IS NULL OR h.id = $3)
     AND NOT EXISTS (
       SELECT 1 FROM app.application_record_history n
        WHERE n.app_id = h.app_id AND n.collection = h.collection
          AND n.record_key = h.record_key AND n.id > h.id)
   ORDER BY h.id DESC
   LIMIT 500`;

interface Zeile {
  id: string;
  collection: string;
  record_key: string;
  changed_at: Date;
  changed_by: string | null;
  vorher: Record<string, unknown>;
}

const alsEintrag = (z: Zeile): PapierkorbEintrag => ({
  id: Number(z.id),
  collection: z.collection,
  recordKey: z.record_key,
  geloeschtAm: z.changed_at.toISOString(),
  geloeschtVon: z.changed_by,
  daten: z.vorher,
});

/** The deleted records of the app that can still be restored, newest first (at most 500). */
export async function papierkorbListe(
  appId: number,
  db: Pick<Pool, 'query'> = standardPool
): Promise<PapierkorbEintrag[]> {
  const res = await db.query<Zeile>(LISTE_SQL, [appId, PAPIERKORB_TAGE, null]);
  return res.rows.map(alsEintrag);
}

/**
 * Puts the record back with its key and content. Fails with 404 if the entry is not (or no longer)
 * in the bin, with 409 if the table lost a column the record had — restoring would lose values.
 * Writes history like any insert, under the name of the person.
 */
export async function papierkorbWiederherstellen(
  appId: number,
  eintragId: number,
  username: string,
  db: Pick<Pool, 'connect'> = standardPool
): Promise<PapierkorbEintrag> {
  const client: PoolClient = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('morfira.user', $1, true), set_config('morfira.run', '', true)",
      [username]
    );
    // No FOR UPDATE: the runtime role may not lock the append-only history. Two restores of the same
    // entry at once write the same state twice (upsert) — harmless.
    const res = await client.query<Zeile>(LISTE_SQL, [appId, PAPIERKORB_TAGE, eintragId]);
    const zeile = res.rows[0];
    if (!zeile) {
      throw new AppError(
        404,
        'NOT_FOUND',
        'Not in the recycle bin (restored, replaced or expired)'
      );
    }
    const tabelle = await spaltenVon(client, appId, zeile.collection);
    if (!tabelle) throw new AppError(404, 'NOT_FOUND', 'The table no longer exists');
    const fehlend = Object.keys(zeile.vorher).filter((k) => !tabelle.spalten.includes(k));
    if (fehlend.length > 0) {
      throw new AppError(
        409,
        'CONFLICT',
        `Column(s) ${fehlend.join(', ')} no longer exist — restoring would lose values`,
        { reason: 'schema', columns: fehlend }
      );
    }
    await client.query(wiederherstellenSql(tabelle.ident, tabelle.spalten), [
      zeile.record_key,
      JSON.stringify(zeile.vorher),
    ]);
    await client.query('COMMIT');
    return alsEintrag(zeile);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Removes the content of deletes older than the period (daily, `papierkorb-scheduler.ts`). */
export async function papierkorbLeeren(
  jetzt: Date = new Date(),
  db: Pick<Pool, 'query'> = standardPool
): Promise<number> {
  const grenze = new Date(jetzt.getTime() - PAPIERKORB_TAGE * 24 * 60 * 60 * 1000);
  const res = await db.query<{ n: string }>('SELECT app.papierkorb_leeren($1) AS n', [grenze]);
  return Number(res.rows[0]?.n ?? 0);
}
