import type { PoolClient } from 'pg';

import { pool } from '../../../db/pool.js';
import { neueLaufKennung } from '../../request-context.js';
import { LEBENSZEICHEN_FRIST_MS } from '../../prozess.js';
import { legeLaufAn } from '../engine.js';
import { ANGELEGT_FRIST_TAGE, type GesehenEintrag } from './kern.js';

/**
 * The state of the poll trigger in the database (ADR 0445, migration 263): one row per workflow in
 * `app.workflow_abfrage_stand`, one per poll in `app.workflow_abfrage_protokoll`. Never in the bundle,
 * never in a version — the declaration travels, the state does not.
 *
 * **Lock instead of trusting a process:** a poll takes the row into possession by a conditional
 * statement (`sperre` = random token, `gesperrt_bis` = expiry). A second interval, a "poll now" or a
 * second process does not get it while it holds; if the process dies, it expires. Writing happens only
 * as long as the own token is still on it (fencing): whoever has lost its lock writes nothing — no
 * runs either.
 *
 * **Runs and state in one transaction:** `abschliessen` creates the runs for the new items
 * (`pending`, start variables on the run) and advances the state — both or nothing.
 */

export type Einrichtung = 'ab_jetzt' | 'alles';
export type FolgeArt = 'delta' | 'seite';
export type AbfrageErgebnisArt =
  | 'ok'
  | 'leer'
  | 'begrenzt'
  | 'eingerichtet'
  | 'uebersprungen'
  | 'fehler'
  | 'angehalten';

export interface StandZeile {
  workflowId: number;
  abdruck: string | null;
  /** Whether the first poll (after creating or resetting) is still pending — and how it is meant. */
  einrichtung: Einrichtung | null;
  /** Timestamp mark (ISO, UTC). */
  marke: string | null;
  /** Delta: next address or delta mark; `folgeArt` says whether in the middle of a round. */
  folge: string | null;
  folgeArt: FolgeArt | null;
  gesehen: GesehenEintrag[];
  letzterAbruf: Date | null;
  naechsterAbruf: Date | null;
  letzterErfolg: Date | null;
  fehlerArt: string | null;
  fehler: string | null;
  fehlerGegenstelle: string | null;
  fehlerInFolge: number;
  /** The remote end demanded a pause (Retry-After) until this point (M7). */
  pauseBis: Date | null;
  /** Anomaly of the last poll without an error, e.g. `zukunft:3` (M1). */
  hinweis: string | null;
  zugestellt: number;
  abrufe: number;
  sperre: string | null;
  gesperrtBis: Date | null;
}

/** What a poll changes on the state — complete, not as a difference. */
export interface StandNeu {
  abdruck: string;
  einrichtung: Einrichtung | null;
  marke: string | null;
  folge: string | null;
  folgeArt: FolgeArt | null;
  gesehen: GesehenEintrag[];
  letzterAbruf: Date;
  naechsterAbruf: Date;
  /** Set only after success; if missing, the old one stays. */
  letzterErfolg?: Date;
  fehlerArt: string | null;
  fehler: string | null;
  fehlerGegenstelle: string | null;
  fehlerInFolge: number;
  pauseBis: Date | null;
  hinweis: string | null;
  /** Items of this poll that were delivered (is added up). */
  zugestellt: number;
}

/** A poll in the log — numbers and names, **never payload data**. */
export interface ProtokollEintrag {
  begonnen: Date;
  dauerMs: number;
  connectorId: number | null;
  connector: string | null;
  operation: string | null;
  seiten: number;
  elemente: number;
  neu: number;
  laeufe: number;
  ergebnis: AbfrageErgebnisArt;
  fehlerArt: string | null;
  fehler: string | null;
  /** The remote end's text — for admins only (the routes for it are admin routes). */
  fehlerGegenstelle: string | null;
  hinweis: string | null;
  ausloeser: 'takt' | 'hand';
}

export interface FaelligerWorkflow {
  workflowId: number;
  triggerConfig: unknown;
}

/** Test point inside the transaction: after creating the runs, before advancing the state. */
export type Haken = (punkt: 'nach_abruf' | 'nach_laeufen') => void | Promise<void>;

export interface AbfrageSpeicher {
  /** Switched-on poll workflows whose poll is due and not locked. */
  faellige(jetzt: Date): Promise<FaelligerWorkflow[]>;
  /** Switched-on poll workflows with created runs that have not been started yet. */
  mitAngelegtenLaeufen(): Promise<number[]>;
  /**
   * Report this process's sign of life, recover orphaned runs (M4), and let created runs expire after
   * the deadline (M5) — once per interval and at start.
   */
  aufraeumen(prozess: string, jetzt: Date): Promise<{ geborgen: number; verfallen: number }>;
  /**
   * Take the row into possession (if missing, it is created with `neu`). `null`: another poll holds
   * it right now — unless its process no longer lives (then the lock is free).
   */
  sperren(
    workflowId: number,
    token: string,
    jetzt: Date,
    bis: Date,
    neu: { abdruck: string; einrichtung: Einrichtung }
  ): Promise<StandZeile | null>;
  /** Created runs of this workflow that have not been started yet (backlog). */
  angelegteLaeufe(workflowId: number): Promise<number>;
  /**
   * Create runs, write the state, append the log, release the lock — in **one** transaction and only
   * with a valid lock. `null`: the lock was lost, nothing was written.
   */
  abschliessen(
    workflowId: number,
    token: string,
    a: {
      laeufe: Array<Record<string, unknown>>;
      verantwortlich: string | null;
      stand: StandNeu;
      protokoll: ProtokollEintrag;
      haken?: Haken | undefined;
    }
  ): Promise<number[] | null>;
}

/** The expiry deadline of created runs (M5, N4) — defined in `kern.ts`. */
export { ANGELEGT_FRIST_TAGE };

/** How many log rows per workflow remain. */
export const PROTOKOLL_ZEILEN = 200;
/** Who starts created runs and to whom they belong. */
export const ABFRAGE_STARTED_BY = 'system:poll';

type Db = Pick<PoolClient, 'query'>;

interface DbStand {
  workflow_id: number;
  abdruck: string | null;
  einrichtung: Einrichtung | null;
  marke: string | null;
  folge: string | null;
  folge_art: FolgeArt | null;
  gesehen: GesehenEintrag[] | null;
  letzter_abruf: Date | null;
  naechster_abruf: Date | null;
  letzter_erfolg: Date | null;
  fehler_art: string | null;
  fehler: string | null;
  fehler_gegenstelle: string | null;
  fehler_in_folge: number;
  pause_bis: Date | null;
  hinweis: string | null;
  zugestellt: string | number;
  abrufe: string | number;
  sperre: string | null;
  gesperrt_bis: Date | null;
}

export function standAusZeile(r: DbStand): StandZeile {
  return {
    workflowId: r.workflow_id,
    abdruck: r.abdruck,
    einrichtung: r.einrichtung,
    marke: r.marke,
    folge: r.folge,
    folgeArt: r.folge_art,
    gesehen: Array.isArray(r.gesehen) ? r.gesehen : [],
    letzterAbruf: r.letzter_abruf,
    naechsterAbruf: r.naechster_abruf,
    letzterErfolg: r.letzter_erfolg,
    fehlerArt: r.fehler_art,
    fehler: r.fehler,
    fehlerGegenstelle: r.fehler_gegenstelle,
    fehlerInFolge: r.fehler_in_folge,
    pauseBis: r.pause_bis,
    hinweis: r.hinweis,
    zugestellt: Number(r.zugestellt),
    abrufe: Number(r.abrufe),
    sperre: r.sperre,
    gesperrtBis: r.gesperrt_bis,
  };
}

/** The store in Postgres — the operation. */
export const pgSpeicher: AbfrageSpeicher = {
  async faellige(jetzt) {
    const res = await pool.query<{ id: number; trigger_config: unknown }>(
      `SELECT w.id, w.trigger_config
         FROM app.workflow w
         LEFT JOIN app.workflow_abfrage_stand s ON s.workflow_id = w.id
        WHERE w.trigger_type = 'poll' AND w.is_active = true
          AND (s.workflow_id IS NULL OR s.naechster_abruf IS NULL OR s.naechster_abruf <= $1)
          -- Eine Pause der Gegenstelle gilt auch nach Zurücksetzen oder Einschalten (K-a).
          AND (s.workflow_id IS NULL OR s.pause_bis IS NULL OR s.pause_bis <= $1)
          AND (s.sperre IS NULL OR s.gesperrt_bis IS NULL OR s.gesperrt_bis < $1
               -- Die Sperre eines Prozesses ohne Lebenszeichen hält nicht (K-b) — dieselbe Regel
               -- wie in \`sperren\`, sonst wartete der Abruf trotzdem bis zum Ablauf.
               OR NOT EXISTS (SELECT 1 FROM app.backend_prozess p
                               WHERE p.kennung = split_part(s.sperre, '#', 1)
                                 AND p.lebenszeichen > $2))
        ORDER BY s.naechster_abruf NULLS FIRST, w.id`,
      [jetzt, new Date(jetzt.getTime() - LEBENSZEICHEN_FRIST_MS)]
    );
    return res.rows.map((r) => ({ workflowId: r.id, triggerConfig: r.trigger_config }));
  },

  async mitAngelegtenLaeufen() {
    const res = await pool.query<{ workflow_id: number }>(
      `SELECT DISTINCT r.workflow_id
         FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
        WHERE r.status = 'pending' AND r.started_by = $1 AND w.is_active = true`,
      [ABFRAGE_STARTED_BY]
    );
    return res.rows.map((r) => r.workflow_id);
  },

  async aufraeumen(prozess, jetzt) {
    const tot = new Date(jetzt.getTime() - LEBENSZEICHEN_FRIST_MS);
    await pool.query(
      `INSERT INTO app.backend_prozess (kennung, gestartet, lebenszeichen) VALUES ($1, $2, $2)
       ON CONFLICT (kennung) DO UPDATE SET lebenszeichen = EXCLUDED.lebenszeichen`,
      [prozess, jetzt]
    );
    await pool.query(
      "DELETE FROM app.backend_prozess WHERE lebenszeichen < $1::timestamptz - interval '1 day'",
      [jetzt]
    );
    const geborgen = await verwaisteLaeufeBergen(prozess, jetzt, tot);
    // Expire only for a **switched-off** workflow (N4): a switched-on one with an old backlog
    // loses nothing silently — it is reported as a fault (`rueckstau_alt`, operations check).
    const verfallen = await pool.query<{ id: number }>(
      `WITH alt AS (
         UPDATE app.workflow_run r
            SET status = 'aborted', finished_at = $2,
                error = 'Angelegter Lauf verfallen: Er wartete länger als ' || $3::int
                        || ' Tage, und der Workflow ist ausgeschaltet.',
                error_info = jsonb_build_object('art', 'lauf_verfallen',
                                                'teile', jsonb_build_object('tage', $3::int))
           FROM app.workflow w
          WHERE w.id = r.workflow_id AND w.is_active = false
            AND r.status = 'pending' AND r.started_by = $1
            AND r.started_at < $2::timestamptz - make_interval(days => $3::int)
         RETURNING r.id)
       , weg AS (DELETE FROM app.workflow_run_start s USING alt WHERE s.run_id = alt.id)
       SELECT id FROM alt`,
      [ABFRAGE_STARTED_BY, jetzt, ANGELEGT_FRIST_TAGE]
    );
    return { geborgen, verfallen: verfallen.rowCount ?? 0 };
  },

  async sperren(workflowId, token, jetzt, bis, neu) {
    await pool.query(
      `INSERT INTO app.workflow_abfrage_stand (workflow_id, abdruck, einrichtung)
       VALUES ($1, $2, $3) ON CONFLICT (workflow_id) DO NOTHING`,
      [workflowId, neu.abdruck, neu.einrichtung]
    );
    // The row is free without a lock, after its expiry — or if the process holding it no longer gives
    // a sign of life (K5: after a crash every poll would otherwise wait five minutes).
    const res = await pool.query<DbStand>(
      `UPDATE app.workflow_abfrage_stand SET sperre = $2, gesperrt_bis = $4
        WHERE workflow_id = $1
          AND (sperre IS NULL OR gesperrt_bis IS NULL OR gesperrt_bis < $3
               OR NOT EXISTS (SELECT 1 FROM app.backend_prozess p
                               WHERE p.kennung = split_part(sperre, '#', 1)
                                 AND p.lebenszeichen > $5))
        RETURNING *`,
      [workflowId, token, jetzt, bis, new Date(jetzt.getTime() - LEBENSZEICHEN_FRIST_MS)]
    );
    const row = res.rows[0];
    return row ? standAusZeile(row) : null;
  },

  async angelegteLaeufe(workflowId) {
    const res = await pool.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM app.workflow_run
        WHERE workflow_id = $1 AND status = 'pending' AND started_by = $2`,
      [workflowId, ABFRAGE_STARTED_BY]
    );
    return Number(res.rows[0]?.n ?? 0);
  },

  async abschliessen(workflowId, token, a) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const gehalten = await client.query(
        'SELECT 1 FROM app.workflow_abfrage_stand WHERE workflow_id = $1 AND sperre = $2 FOR UPDATE',
        [workflowId, token]
      );
      if ((gehalten.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return null;
      }
      const ids: number[] = [];
      for (const startVars of a.laeufe) {
        ids.push(
          await legeLaufAn(client, workflowId, {
            startedBy: ABFRAGE_STARTED_BY,
            verantwortlich: a.verantwortlich,
            startVars,
          })
        );
      }
      if (a.haken) await a.haken('nach_laeufen');
      await standSchreiben(client, workflowId, a.stand);
      await protokollAnhaengen(client, workflowId, a.protokoll);
      await client.query('COMMIT');
      return ids;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  },
};

async function standSchreiben(db: Db, workflowId: number, s: StandNeu): Promise<void> {
  await db.query(
    `UPDATE app.workflow_abfrage_stand
        SET abdruck = $2, einrichtung = $3, marke = $4, folge = $5, folge_art = $6, gesehen = $7,
            letzter_abruf = $8, naechster_abruf = $9, letzter_erfolg = COALESCE($10, letzter_erfolg),
            fehler_art = $11, fehler = $12, fehler_gegenstelle = $13, fehler_in_folge = $14,
            zugestellt = zugestellt + $15, abrufe = abrufe + 1, pause_bis = $16, hinweis = $17,
            sperre = NULL, gesperrt_bis = NULL, aktualisiert = $8
      WHERE workflow_id = $1`,
    [
      workflowId,
      s.abdruck,
      s.einrichtung,
      s.marke,
      s.folge,
      s.folgeArt,
      JSON.stringify(s.gesehen),
      s.letzterAbruf,
      s.naechsterAbruf,
      s.letzterErfolg ?? null,
      s.fehlerArt,
      s.fehler,
      s.fehlerGegenstelle,
      s.fehlerInFolge,
      s.zugestellt,
      s.pauseBis,
      s.hinweis,
    ]
  );
}

async function protokollAnhaengen(db: Db, workflowId: number, p: ProtokollEintrag): Promise<void> {
  await db.query(
    `INSERT INTO app.workflow_abfrage_protokoll
       (workflow_id, begonnen, dauer_ms, connector_id, connector, operation, seiten, elemente, neu,
        laeufe, ergebnis, fehler_art, fehler, fehler_gegenstelle, ausloeser, hinweis)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      workflowId,
      p.begonnen,
      p.dauerMs,
      p.connectorId,
      p.connector,
      p.operation,
      p.seiten,
      p.elemente,
      p.neu,
      p.laeufe,
      p.ergebnis,
      p.fehlerArt,
      p.fehler,
      p.fehlerGegenstelle,
      p.ausloeser,
      p.hinweis,
    ]
  );
  // Capped: the most recent rows per workflow remain.
  await db.query(
    `DELETE FROM app.workflow_abfrage_protokoll
      WHERE workflow_id = $1 AND id < (
        SELECT id FROM app.workflow_abfrage_protokoll WHERE workflow_id = $1
         ORDER BY id DESC OFFSET $2 LIMIT 1)`,
    [workflowId, PROTOKOLL_ZEILEN - 1]
  );
}

/**
 * Runs from the poll trigger that are `running` and whose process no longer gives a sign of life
 * (M4): they are ended **recognizably** (`aborted`, reason on the run) and created anew **once** —
 * with the same item (`workflow_run_start` moves to the new run), `versuch` + 1,
 * `wiederholung_von`. If the second attempt dies too, it stays as `error` (no third attempt on its
 * own), counts as a fault and **keeps** its item until the runs' retention — the admin redelivers it
 * in the health view or discards it (N5). If the workflow is deleted, nothing is created anew and
 * the item is discarded immediately (N3). A run can partly take effect twice (what it had already
 * done before the abort) — "at least once".
 *
 * Runs from every other trigger (event, schedule, by hand, sub-run) carry their process too since
 * 2026-12; if it is dead, they are ended as `aborted` with a reason and **not** started again — they
 * have no item to deliver anew, and what they had done before the abort may have taken effect.
 */
async function verwaisteLaeufeBergen(prozess: string, jetzt: Date, tot: Date): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query<{
      id: number;
      workflow_id: number;
      started_by: string;
      verantwortlich: string | null;
      versuch: number;
      geloescht: boolean;
    }>(
      `WITH tot AS (
         SELECT r.id, r.workflow_id, r.started_by, r.verantwortlich, r.versuch,
                (w.geloescht_am IS NOT NULL) AS geloescht
           FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
          WHERE r.status = 'running' AND r.started_by = $1 AND r.prozess IS NOT NULL
            AND r.prozess <> $2
            AND NOT EXISTS (SELECT 1 FROM app.backend_prozess p
                             WHERE p.kennung = r.prozess AND p.lebenszeichen > $3)
          FOR UPDATE OF r SKIP LOCKED)
       UPDATE app.workflow_run r
          SET status = CASE WHEN tot.geloescht OR tot.versuch < 2 THEN 'aborted' ELSE 'error' END,
              finished_at = $4,
              error = CASE
                WHEN tot.geloescht
                THEN 'Lauf abgebrochen: Der Prozess endete während des Laufs; der Workflow ist gelöscht — nicht erneut angelegt.'
                WHEN tot.versuch < 2
                THEN 'Lauf abgebrochen: Der Prozess endete während des Laufs (Neustart?) — einmal neu angelegt.'
                ELSE 'Lauf abgebrochen: Der Prozess endete auch beim ' || tot.versuch || '. Versuch während dieses Elements — nicht erneut angelegt; im Zustand erneut zustellen oder verwerfen.' END,
              error_info = CASE WHEN tot.geloescht
                THEN jsonb_build_object('art', 'lauf_verworfen',
                                        'teile', jsonb_build_object('grund', 'workflow_geloescht',
                                                                    'versuch', tot.versuch))
                ELSE jsonb_build_object('art', 'lauf_abgebrochen',
                                        'teile', jsonb_build_object('versuch', tot.versuch)) END
         FROM tot WHERE r.id = tot.id
       RETURNING tot.id, tot.workflow_id, tot.started_by, tot.verantwortlich, tot.versuch,
                 tot.geloescht`,
      [ABFRAGE_STARTED_BY, prozess, tot, jetzt]
    );
    // Runs of all other triggers: ended recognizably, never restarted (see above).
    const andere = await client.query(
      `UPDATE app.workflow_run r
          SET status = 'aborted', finished_at = $4,
              error = 'Lauf abgebrochen: Der Prozess endete während des Laufs (Neustart?). Nicht erneut gestartet — Schritte vor dem Abbruch können gewirkt haben.'
        WHERE r.id IN (
          SELECT r2.id FROM app.workflow_run r2
           WHERE r2.status = 'running' AND r2.started_by <> $1 AND r2.prozess IS NOT NULL
             AND r2.prozess <> $2
             AND NOT EXISTS (SELECT 1 FROM app.backend_prozess p
                              WHERE p.kennung = r2.prozess AND p.lebenszeichen > $3)
           FOR UPDATE SKIP LOCKED)`,
      [ABFRAGE_STARTED_BY, prozess, tot, jetzt]
    );
    for (const r of res.rows) {
      if (r.geloescht) {
        await client.query('DELETE FROM app.workflow_run_start WHERE run_id = $1', [r.id]);
        continue;
      }
      // The second death keeps its item (N5) — until the admin decides or retention deletes the
      // run.
      if (r.versuch >= 2) continue;
      await laufNeuAnlegen(client, r);
    }
    await client.query('COMMIT');
    return res.rows.length + (andere.rowCount ?? 0);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Create a new `pending` run for the item of an ended run — the item moves along (no second copy).
 * `null`: the old run has no item any more.
 */
async function laufNeuAnlegen(
  db: Db,
  alt: {
    id: number;
    workflow_id: number;
    started_by: string;
    verantwortlich: string | null;
    versuch: number;
  }
): Promise<number | null> {
  const hat = await db.query('SELECT 1 FROM app.workflow_run_start WHERE run_id = $1 FOR UPDATE', [
    alt.id,
  ]);
  if ((hat.rowCount ?? 0) === 0) return null;
  const neu = await db.query<{ id: number }>(
    `INSERT INTO app.workflow_run (workflow_id, status, started_by, verantwortlich, versuch,
                                   wiederholung_von, request_id)
     VALUES ($1, 'pending', $2, $3, $4, $5, $6) RETURNING id`,
    // A new run, a new identifier (ADR 0466) — the old one keeps its own.
    [
      alt.workflow_id,
      alt.started_by,
      alt.verantwortlich,
      alt.versuch + 1,
      alt.id,
      neueLaufKennung(),
    ]
  );
  const id = neu.rows[0]!.id;
  await db.query('UPDATE app.workflow_run_start SET run_id = $2 WHERE run_id = $1', [alt.id, id]);
  return id;
}

/**
 * A run aborted twice (N5) — redeliver its item by hand: a new created run, `versuch` + 1. Afterwards
 * the old run shows where it went. `null`: no such run or its item is already gone (discarded,
 * redelivered, deleted).
 */
export async function abgebrochenErneutZustellen(
  workflowId: number,
  runId: number
): Promise<number | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const alt = await client.query<{
      id: number;
      workflow_id: number;
      started_by: string;
      verantwortlich: string | null;
      versuch: number;
    }>(
      `SELECT r.id, r.workflow_id, r.started_by, r.verantwortlich, r.versuch
         FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
        WHERE r.id = $1 AND r.workflow_id = $2 AND r.status = 'error' AND r.started_by = $3
          AND r.error_info->>'art' = 'lauf_abgebrochen' AND w.geloescht_am IS NULL
        FOR UPDATE OF r`,
      [runId, workflowId, ABFRAGE_STARTED_BY]
    );
    const zeile = alt.rows[0];
    const neu = zeile ? await laufNeuAnlegen(client, zeile) : null;
    if (neu === null) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query(
      `UPDATE app.workflow_run
          SET error_info = jsonb_set(error_info, '{teile,erneut}', to_jsonb($2::int))
        WHERE id = $1`,
      [runId, neu]
    );
    await client.query('COMMIT');
    return neu;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Discard the item of a run aborted twice (N5). `false`: none left. */
export async function abgebrochenVerwerfen(
  db: Db,
  workflowId: number,
  runId: number
): Promise<boolean> {
  const res = await db.query(
    `WITH weg AS (
       DELETE FROM app.workflow_run_start s
        USING app.workflow_run r
        WHERE s.run_id = r.id AND r.id = $1 AND r.workflow_id = $2 AND r.status = 'error'
          AND r.started_by = $3 AND r.error_info->>'art' = 'lauf_abgebrochen'
       RETURNING s.run_id)
     UPDATE app.workflow_run r
        SET error_info = jsonb_set(r.error_info, '{teile,verworfen}', 'true'::jsonb)
       FROM weg WHERE r.id = weg.run_id
     RETURNING r.id`,
    [runId, workflowId, ABFRAGE_STARTED_BY]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Discard created runs that have not been started yet (button "Angelegte Läufe verwerfen", deleting
 * the workflow; M5): `aborted` with a reason, start variables cleared immediately.
 */
export async function angelegteVerwerfen(
  db: Db,
  workflowId: number,
  grund: 'verworfen' | 'workflow_geloescht',
  jetzt: Date = new Date()
): Promise<number> {
  const res = await db.query<{ id: number }>(
    `WITH weg AS (
       UPDATE app.workflow_run
          SET status = 'aborted', finished_at = $3,
              error = CASE WHEN $4::text = 'workflow_geloescht'
                THEN 'Angelegter Lauf verworfen: Der Workflow wurde gelöscht.'
                ELSE 'Angelegter Lauf verworfen (von Hand).' END,
              error_info = jsonb_build_object('art', 'lauf_verworfen',
                                              'teile', jsonb_build_object('grund', $4::text))
        WHERE workflow_id = $1 AND status = 'pending' AND started_by = $2
       RETURNING id)
     , start AS (DELETE FROM app.workflow_run_start s USING weg WHERE s.run_id = weg.id)
     SELECT id FROM weg`,
    [workflowId, ABFRAGE_STARTED_BY, jetzt, grund]
  );
  const verworfen = res.rowCount ?? 0;
  // Deleted: the items of runs aborted twice go too (N3) — there is nowhere left they could be
  // delivered to.
  if (grund === 'workflow_geloescht') {
    await db.query(
      `DELETE FROM app.workflow_run_start s USING app.workflow_run r
        WHERE s.run_id = r.id AND r.workflow_id = $1 AND r.started_by = $2 AND r.status <> 'running'
          AND r.status <> 'waiting'`,
      [workflowId, ABFRAGE_STARTED_BY]
    );
  }
  return verworfen;
}

/**
 * Discard the state of a deleted workflow (M5): mark, next address and memory list gone, lock
 * released — even during a poll; it writes nothing afterwards (fencing). The workflow comes back
 * only "from now on".
 */
export async function standVerwerfen(db: Db, workflowId: number): Promise<void> {
  await db.query(
    `UPDATE app.workflow_abfrage_stand
        SET einrichtung = 'ab_jetzt', marke = NULL, folge = NULL, folge_art = NULL,
            gesehen = '[]'::jsonb, fehler_art = NULL, fehler = NULL, fehler_gegenstelle = NULL,
            fehler_in_folge = 0, hinweis = NULL, naechster_abruf = NULL,
            sperre = NULL, gesperrt_bis = NULL, aktualisiert = now()
      WHERE workflow_id = $1`,
    [workflowId]
  );
}

/**
 * Reset the state (button "Stand zurücksetzen", changed declaration on save, restoring a version):
 * mark, next address and memory list gone, the next poll is the first — with `einrichtung`. Never
 * during a poll (`false`: locked) — it would write its old state back afterwards. Counters stay (they
 * count what was ever delivered) — and so does a pause the remote end asked for (K-a): it applies to
 * the remote end, not to the state.
 */
export async function standZuruecksetzen(
  db: Db,
  workflowId: number,
  abdruck: string,
  einrichtung: Einrichtung,
  jetzt: Date = new Date()
): Promise<boolean> {
  const res = await db.query(
    `INSERT INTO app.workflow_abfrage_stand (workflow_id, abdruck, einrichtung)
     VALUES ($1, $2, $3)
     ON CONFLICT (workflow_id) DO UPDATE
        SET abdruck = EXCLUDED.abdruck, einrichtung = EXCLUDED.einrichtung, marke = NULL,
            folge = NULL, folge_art = NULL, gesehen = '[]'::jsonb, naechster_abruf = NULL,
            fehler_art = NULL, fehler = NULL, fehler_gegenstelle = NULL, fehler_in_folge = 0,
            hinweis = NULL, aktualisiert = $4
      WHERE app.workflow_abfrage_stand.sperre IS NULL
         OR app.workflow_abfrage_stand.gesperrt_bis < $4`,
    [workflowId, abdruck, einrichtung, jetzt]
  );
  return (res.rowCount ?? 0) > 0;
}

/** Bring the next poll forward (the "poll now" button is a separate path; this one after switching on). */
export async function abrufVorziehen(db: Db, workflowId: number): Promise<void> {
  await db.query(
    'UPDATE app.workflow_abfrage_stand SET naechster_abruf = NULL WHERE workflow_id = $1',
    [workflowId]
  );
}

/** The pause the remote end asked for — `null`: none or expired (K-a). */
export async function abfragePause(
  workflowId: number,
  jetzt: Date = new Date()
): Promise<Date | null> {
  const res = await pool.query<{ pause_bis: Date | null }>(
    'SELECT pause_bis FROM app.workflow_abfrage_stand WHERE workflow_id = $1',
    [workflowId]
  );
  const bis = res.rows[0]?.pause_bis ?? null;
  return bis !== null && new Date(bis).getTime() > jetzt.getTime() ? new Date(bis) : null;
}

/** How many remembered identifiers the health view shows by itself (K6) — the rest on request. */
export const GESEHEN_BEISPIELE = 5;

export interface AbfrageZustandDaten {
  stand:
    | (Omit<StandZeile, 'gesehen'> & {
        /** Number of remembered identifiers and the most recent ones as an example — all only with `alleGesehen`. */
        gesehenAnzahl: number;
        gesehen: GesehenEintrag[];
        /** The lock is held by a process without a sign of life — an aborted poll (K5). */
        sperreVerwaist: boolean;
      })
    | null;
  abrufe: Array<ProtokollEintrag & { id: number }>;
  angelegt: number;
  /** When the oldest created run expires if the workflow stays switched off (M5). */
  angelegtVerfaelltAm: Date | null;
  /**
   * Runs whose process ended twice during the same item (N5) and whose item is still there — the
   * admin redelivers it or discards it.
   */
  abgebrochen: Array<{ runId: number; versuch: number; beendet: Date | null }>;
}

/** Health for the UI: state, the most recent polls, created runs. */
export async function abfrageZustand(
  workflowId: number,
  { limit = 20, alleGesehen = false }: { limit?: number; alleGesehen?: boolean } = {},
  jetzt: Date = new Date()
): Promise<AbfrageZustandDaten> {
  const [s, p, n, lebt, tot] = await Promise.all([
    pool.query<DbStand>('SELECT * FROM app.workflow_abfrage_stand WHERE workflow_id = $1', [
      workflowId,
    ]),
    pool.query<{
      id: string;
      begonnen: Date;
      dauer_ms: number;
      connector_id: number | null;
      connector: string | null;
      operation: string | null;
      seiten: number;
      elemente: number;
      neu: number;
      laeufe: number;
      ergebnis: AbfrageErgebnisArt;
      fehler_art: string | null;
      fehler: string | null;
      fehler_gegenstelle: string | null;
      hinweis: string | null;
      ausloeser: 'takt' | 'hand';
    }>(
      `SELECT id, begonnen, dauer_ms, connector_id, connector, operation, seiten, elemente, neu,
              laeufe, ergebnis, fehler_art, fehler, fehler_gegenstelle, hinweis, ausloeser
         FROM app.workflow_abfrage_protokoll WHERE workflow_id = $1 ORDER BY id DESC LIMIT $2`,
      [workflowId, limit]
    ),
    pool.query<{ n: string; aeltester: Date | null }>(
      `SELECT COUNT(*) AS n, MIN(started_at) AS aeltester FROM app.workflow_run
        WHERE workflow_id = $1 AND status = 'pending' AND started_by = $2`,
      [workflowId, ABFRAGE_STARTED_BY]
    ),
    pool.query<{ kennung: string }>(
      'SELECT kennung FROM app.backend_prozess WHERE lebenszeichen > $1',
      [new Date(jetzt.getTime() - LEBENSZEICHEN_FRIST_MS)]
    ),
    pool.query<{ id: number; versuch: number; finished_at: Date | null }>(
      `SELECT r.id, r.versuch, r.finished_at
         FROM app.workflow_run r JOIN app.workflow_run_start s ON s.run_id = r.id
        WHERE r.workflow_id = $1 AND r.status = 'error' AND r.started_by = $2
          AND r.error_info->>'art' = 'lauf_abgebrochen'
        ORDER BY r.id DESC LIMIT 20`,
      [workflowId, ABFRAGE_STARTED_BY]
    ),
  ]);
  const zeile = s.rows[0] ? standAusZeile(s.rows[0]) : null;
  const lebende = new Set((lebt.rows ?? []).map((r) => r.kennung));
  const aeltester = n.rows[0]?.aeltester ?? null;
  return {
    stand: zeile
      ? {
          ...zeile,
          gesehenAnzahl: zeile.gesehen.length,
          gesehen: alleGesehen ? zeile.gesehen : zeile.gesehen.slice(-GESEHEN_BEISPIELE),
          sperreVerwaist:
            zeile.sperre !== null &&
            zeile.gesperrtBis !== null &&
            zeile.gesperrtBis > jetzt &&
            !lebende.has(zeile.sperre.split('#')[0] ?? ''),
        }
      : null,
    abrufe: p.rows.map((r) => ({
      id: Number(r.id),
      begonnen: r.begonnen,
      dauerMs: r.dauer_ms,
      connectorId: r.connector_id,
      connector: r.connector,
      operation: r.operation,
      seiten: r.seiten,
      elemente: r.elemente,
      neu: r.neu,
      laeufe: r.laeufe,
      ergebnis: r.ergebnis,
      fehlerArt: r.fehler_art,
      fehler: r.fehler,
      fehlerGegenstelle: r.fehler_gegenstelle,
      hinweis: r.hinweis,
      ausloeser: r.ausloeser,
    })),
    angelegt: Number(n.rows[0]?.n ?? 0),
    angelegtVerfaelltAm: aeltester
      ? new Date(new Date(aeltester).getTime() + ANGELEGT_FRIST_TAGE * 86_400_000)
      : null,
    abgebrochen: (tot.rows ?? []).map((r) => ({
      runId: r.id,
      versuch: r.versuch,
      beendet: r.finished_at,
    })),
  };
}
