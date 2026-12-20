import type { Pool, PoolClient } from 'pg';
import { pool as standardPool } from '../../db/pool.js';
import { resolveCollectionTable } from './collection-table.js';

/**
 * Undoing the data changes of an AI run (ADR 0251).
 *
 * The basis is the history via trigger (ADR 0213) with run ID (migration 188). For each record the
 * run touched:
 *
 *  - If **someone else** changed it afterwards, that is a **conflict** — the later change
 *    stays. An undo that overwrites other people's work would be worse than none.
 *  - If the run **created** it, it is deleted; otherwise the **previous state** comes back, which
 *    the trigger writes along during the run. Without this state (existing data without history:
 *    837 of 838 films) the undo would have deleted instead of restored.
 *  - Each record in its **own subtransaction**: if something now references it or a unique number
 *    has been reissued, exactly that one fails — with a reason, and the rest carries on.
 *
 * The undo writes history itself (`ruecknahme_von`); a second attempt recognizes it.
 *
 * Since ADR 0615 the same undo exists for a **workflow run** (`art: 'workflow'`): it reads the
 * entries by `workflow_run_id` and marks its own writes in `ruecknahme_von_workflow`. The two marks
 * are separate columns because the identifiers of AI runs and workflow runs overlap (mig. 246).
 */

/** Which kind of run is undone — an AI run (default) or a workflow run. */
export type LaufArt = 'ki' | 'workflow';

/** Per kind: the history column naming the run, the column marking its undo, the session setting. */
const ART: Record<LaufArt, { lauf: string; marke: string; setting: string }> = {
  ki: { lauf: 'run_id', marke: 'ruecknahme_von', setting: 'morfira.ruecknahme' },
  workflow: {
    lauf: 'workflow_run_id',
    marke: 'ruecknahme_von_workflow',
    setting: 'morfira.ruecknahme_workflow',
  },
};

export type RuecknahmeErgebnis =
  | 'loeschen'
  | 'wiederherstellen'
  | 'konflikt'
  | 'bereits'
  | 'unbekannt'
  | 'schema-geaendert'
  | 'fehler';

export interface RuecknahmePosten {
  appId: number;
  collection: string;
  recordKey: string;
  ergebnis: RuecknahmeErgebnis;
  grund?: string;
}

/** What the history says about a record touched by the run. */
export interface LaufEintrag {
  app_id: number;
  collection: string;
  record_key: string;
  erste_aktion: string;
  vorher: Record<string, unknown> | null;
  /** Did someone else change the record after the run's first entry? */
  fremd: boolean;
  /** Are there already entries from the undo of this run? */
  zurueck: boolean;
}

/**
 * Decides per record without writing — pure, so the rules can be checked without a database.
 * `spalten` are the current columns of the table (without system columns), `null` = table missing.
 */
export function plane(e: LaufEintrag, spalten: string[] | null): RuecknahmePosten {
  const posten = { appId: e.app_id, collection: e.collection, recordKey: e.record_key };
  if (e.fremd) {
    return {
      ...posten,
      ergebnis: 'konflikt',
      grund: 'Nach dem Lauf von jemand anderem geändert — die spätere Änderung bleibt.',
    };
  }
  if (e.zurueck) return { ...posten, ergebnis: 'bereits' };
  if (spalten === null) {
    return { ...posten, ergebnis: 'fehler', grund: 'Die Tabelle gibt es nicht mehr.' };
  }
  if (e.erste_aktion === 'create') return { ...posten, ergebnis: 'loeschen' };
  if (!e.vorher) {
    return { ...posten, ergebnis: 'unbekannt', grund: 'Der Stand vor dem Lauf ist nicht bekannt.' };
  }
  const fehlend = Object.keys(e.vorher).filter((k) => !spalten.includes(k));
  if (fehlend.length > 0) {
    return {
      ...posten,
      ergebnis: 'schema-geaendert',
      grund: `Spalte(n) ${fehlend.join(', ')} gibt es nicht mehr — Rücknahme würde Werte verlieren.`,
    };
  }
  return { ...posten, ergebnis: 'wiederherstellen' };
}

const SYSTEMSPALTEN = new Set(['record_key', '_erstellt', '_geaendert', '_anonymisiert']);

function q(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

/** The records touched by the run, newest first (created children before their parents). */
const eintraegeSql = (art: LaufArt): string => `
  SELECT g.app_id, g.collection, g.record_key, e.action AS erste_aktion, e.vorher,
         EXISTS (SELECT 1 FROM app.application_record_history h
                  WHERE h.app_id = g.app_id AND h.collection = g.collection
                    AND h.record_key = g.record_key AND h.id > g.erster
                    AND h.${ART[art].lauf} IS DISTINCT FROM $1
                    AND h.${ART[art].marke} IS DISTINCT FROM $1) AS fremd,
         EXISTS (SELECT 1 FROM app.application_record_history h
                  WHERE h.app_id = g.app_id AND h.collection = g.collection
                    AND h.record_key = g.record_key AND h.id > g.erster
                    AND h.${ART[art].marke} = $1) AS zurueck
    FROM (SELECT app_id, collection, record_key, min(id) AS erster
            FROM app.application_record_history WHERE ${ART[art].lauf} = $1
           GROUP BY 1, 2, 3) g
    JOIN app.application_record_history e ON e.id = g.erster
   ORDER BY g.erster DESC`;

export async function spaltenVon(
  db: Pick<PoolClient, 'query'>,
  appId: number,
  collection: string
): Promise<{ ident: string; spalten: string[] } | null> {
  const t = await resolveCollectionTable(db, appId, collection);
  if (!t) return null;
  const res = await db.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
    [t.dbSchema, t.collection]
  );
  if (res.rows.length === 0) return null;
  return {
    ident: t.ident,
    spalten: res.rows.map((r) => r.column_name).filter((c) => !SYSTEMSPALTEN.has(c)),
  };
}

/** Restores the previous state — as an upsert, because the run may also have deleted the record. */
export function wiederherstellenSql(ident: string, spalten: string[]): string {
  if (spalten.length === 0) {
    return `INSERT INTO ${ident} (record_key) VALUES ($1) ON CONFLICT (record_key) DO NOTHING`;
  }
  const liste = spalten.map(q).join(', ');
  const aus = spalten.map((s) => `x.${q(s)}`).join(', ');
  const setzen = spalten.map((s) => `${q(s)} = EXCLUDED.${q(s)}`).join(', ');
  return (
    `INSERT INTO ${ident} (record_key, ${liste}) ` +
    `SELECT $1, ${aus} FROM jsonb_populate_record(NULL::${ident}, $2::jsonb) x ` +
    `ON CONFLICT (record_key) DO UPDATE SET ${setzen}`
  );
}

/**
 * Plans the undo of run `runId` and carries it out if `ausfuehren` is set. Without
 * `ausfuehren` it is the preview: the same decisions, nothing written.
 */
export async function laufRuecknehmen(
  runId: number,
  opts: {
    ausfuehren: boolean;
    username: string;
    /**
     * Only the records of this app (review MCP S-25): whoever undoes the run of one app — an
     * MCP access, a user — touches no other, even if the run wrote there.
     */
    appId?: number;
    /** An AI run (default) or a workflow run (ADR 0615). */
    art?: LaufArt;
  },
  db: Pick<Pool, 'connect'> = standardPool
): Promise<RuecknahmePosten[]> {
  const art = opts.art ?? 'ki';
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Author, undo ID — and explicitly **no** run of either kind: the undo is not part of the
    // run, otherwise the next attempt would find it as that run's change.
    await client.query(
      "SELECT set_config('morfira.user', $1, true), set_config($3, $2, true), " +
        "set_config('morfira.run', '', true), set_config('morfira.workflow_run', '', true)",
      [opts.username, String(runId), ART[art].setting]
    );
    const eintraege = (await client.query<LaufEintrag>(eintraegeSql(art), [runId])).rows.filter(
      (e) => opts.appId === undefined || e.app_id === opts.appId
    );
    const tabellen = new Map<string, { ident: string; spalten: string[] } | null>();
    const posten: RuecknahmePosten[] = [];
    for (const e of eintraege) {
      const schluessel = `${e.app_id}/${e.collection}`;
      if (!tabellen.has(schluessel)) {
        tabellen.set(schluessel, await spaltenVon(client, e.app_id, e.collection));
      }
      const t = tabellen.get(schluessel) ?? null;
      const p = plane(e, t ? t.spalten : null);
      if (
        opts.ausfuehren &&
        t &&
        (p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen')
      ) {
        await client.query('SAVEPOINT posten');
        try {
          if (p.ergebnis === 'loeschen') {
            await client.query(`DELETE FROM ${t.ident} WHERE record_key = $1`, [e.record_key]);
          } else {
            await client.query(wiederherstellenSql(t.ident, t.spalten), [
              e.record_key,
              JSON.stringify(e.vorher),
            ]);
          }
          await client.query('RELEASE SAVEPOINT posten');
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT posten');
          posten.push({
            ...p,
            ergebnis: 'fehler',
            grund: err instanceof Error ? err.message : String(err),
          });
          continue;
        }
      }
      posten.push(p);
    }
    await client.query(opts.ausfuehren ? 'COMMIT' : 'ROLLBACK');
    return posten;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** What records a run has touched — per table, for display next to the answer. */
export interface LaufAenderungen {
  datensaetze: number;
  tabellen: Array<{ collection: string; datensaetze: number }>;
}

/**
 * Counts the records touched by the run (ADR 0252). `null` if it touched none — then there
 * is nothing to undo, and the UI shows no button.
 */
export async function laufAenderungen(
  runId: number,
  db: Pick<Pool, 'query'> = standardPool,
  /** Only the records of this app — like `laufRuecknehmen({ appId })`. */
  appId?: number,
  art: LaufArt = 'ki'
): Promise<LaufAenderungen | null> {
  const res = await db.query<{ collection: string; n: string }>(
    `SELECT collection, count(DISTINCT record_key)::text AS n
       FROM app.application_record_history
      WHERE ${ART[art].lauf} = $1 AND ($2::int IS NULL OR app_id = $2)
      GROUP BY collection ORDER BY collection`,
    [runId, appId ?? null]
  );
  const tabellen = res.rows.map((r) => ({ collection: r.collection, datensaetze: Number(r.n) }));
  const datensaetze = tabellen.reduce((s, t) => s + t.datensaetze, 0);
  return datensaetze > 0 ? { datensaetze, tabellen } : null;
}
