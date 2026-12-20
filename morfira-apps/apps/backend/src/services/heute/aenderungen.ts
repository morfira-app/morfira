import { pool } from '../../db/pool.js';
import { anyProtectedSchema } from '../../db/row-scope.js';
import { getUserAppRole } from '../../middleware/rbac.js';
import { tabellenMitZeilenregel } from '../records/zeilenregeln.js';
import { personenTabellenAus } from '../../mcp/person.js';
import type { SeitenElement } from '../seitenrecht/elemente.js';
import { abfrageTabellen } from './abfrage-tabellen.js';

/**
 * **What has changed** — the "Neu" (New) part of the collector (ADR 0548; spike V2 F5 and F6).
 * Computed from the record history, without a model.
 *
 * Three rules the spike taught:
 *
 * - **Numbers instead of rows.** A table is one row of the overview: how many records new,
 *   changed, deleted — never the content of a record. Whoever wants to see it opens the page.
 * - **The statement is fixed before anyone words it.** "Neu" means created and still there, "geändert"
 *   (changed) means already there before and still there, "gelöscht" (deleted) means there before and now gone. What was
 *   created **and** deleted within the period has not happened for the person.
 * - **A bulk change is one row.** An import changes a thousand records in thirteen tables on one
 *   morning; that is one event, not a dozen.
 */

/** From this many records **of one person in one app** it counts as a bulk change. */
export const MASSE_AB = 200;

/** One row of the database: per table and originator, what applies at the end of the period. */
export interface AenderungsZeile {
  collection: string;
  von: string;
  neu: number;
  geaendert: number;
  geloescht: number;
}

export interface TabellenAenderung {
  tabelle: string;
  neu: number;
  geaendert: number;
  geloescht: number;
  /** Who changed it — `''` (system, schedule, event) is not in there. */
  von: string[];
}

export interface Massenaenderung {
  von: string;
  datensaetze: number;
  tabellen: number;
}

const summe = (z: { neu: number; geaendert: number; geloescht: number }) =>
  z.neu + z.geaendert + z.geloescht;

/**
 * From the rows of an app the overview (pure): bulk changes out, the rest per table, the
 * table with the most changes first.
 */
export function ordneAenderungen(zeilen: readonly AenderungsZeile[]): {
  tabellen: TabellenAenderung[];
  masse: Massenaenderung[];
} {
  const jeUrheber = new Map<string, { datensaetze: number; tabellen: Set<string> }>();
  for (const z of zeilen) {
    const u = jeUrheber.get(z.von) ?? { datensaetze: 0, tabellen: new Set<string>() };
    u.datensaetze += summe(z);
    u.tabellen.add(z.collection);
    jeUrheber.set(z.von, u);
  }
  const masse: Massenaenderung[] = [];
  for (const [von, u] of jeUrheber) {
    if (u.datensaetze >= MASSE_AB) {
      masse.push({ von, datensaetze: u.datensaetze, tabellen: u.tabellen.size });
    }
  }
  const inMasse = new Set(masse.map((m) => m.von));

  const jeTabelle = new Map<string, TabellenAenderung>();
  for (const z of zeilen) {
    if (inMasse.has(z.von) || summe(z) === 0) continue;
    const t = jeTabelle.get(z.collection) ?? {
      tabelle: z.collection,
      neu: 0,
      geaendert: 0,
      geloescht: 0,
      von: [],
    };
    t.neu += z.neu;
    t.geaendert += z.geaendert;
    t.geloescht += z.geloescht;
    if (z.von && !t.von.includes(z.von)) t.von.push(z.von);
    jeTabelle.set(z.collection, t);
  }
  const tabellen = [...jeTabelle.values()].sort(
    (a, b) => summe(b) - summe(a) || a.tabelle.localeCompare(b.tabelle)
  );
  for (const t of tabellen) t.von.sort();
  masse.sort((a, b) => b.datensaetze - a.datensaetze || a.von.localeCompare(b.von));
  return { tabellen, masse };
}

/**
 * What has changed in the tables `tabellen` of the app since `seit` — **without the person's own
 * changes**. Per record what applies at the end counts; the originator is whoever touched it last.
 * What an agent did on the person's behalf is shown by Oversight, not by this view.
 */
export async function aenderungenSeit(
  appId: number,
  angefragt: readonly string[],
  seit: Date,
  person: string
): Promise<AenderungsZeile[]> {
  // A table with a row rule (ADR 0625) is counted only for whoever sees all its rows — the counts
  // and names come from the history, which the rule does not reach. Asked for the person, not for the
  // run: the delivery runs as a schedule job, which sees everything.
  let tabellen = angefragt;
  if (
    tabellen.length > 0 &&
    anyProtectedSchema() &&
    (await getUserAppRole(appId, person)) !== 'admin'
  ) {
    const geschuetzt = await tabellenMitZeilenregel(appId);
    tabellen = tabellen.filter((t) => !geschuetzt.has(t));
  }
  if (tabellen.length === 0) return [];
  const { rows } = await pool.query<AenderungsZeile>(
    `WITH je AS (
       SELECT collection, record_key,
              bool_or(action = 'create') AS angelegt,
              (array_agg(action ORDER BY changed_at DESC, id DESC))[1] AS zuletzt,
              (array_agg(coalesce(changed_by, '') ORDER BY changed_at DESC, id DESC))[1] AS von
         FROM app.application_record_history
        WHERE app_id = $1 AND changed_at > $2 AND collection = ANY($3::text[])
          AND coalesce(changed_by, '') <> $4
        GROUP BY collection, record_key
     )
     SELECT collection, von,
            count(*) FILTER (WHERE angelegt AND zuletzt <> 'delete')::int AS neu,
            count(*) FILTER (WHERE NOT angelegt AND zuletzt <> 'delete')::int AS geaendert,
            count(*) FILTER (WHERE NOT angelegt AND zuletzt = 'delete')::int AS geloescht
       FROM je
      GROUP BY collection, von`,
    [appId, seit, [...tabellen], person]
  );
  return rows;
}

/**
 * Which tables "Neu" counts for this person (pure, ADR 0548 and 0556): what they may read like their
 * agent (`personenTabellenAus`), plus what a query source of a visible page shows — without the
 * tables that a source filters by the person. `abfragen` then needs `seiteDerTabelle`.
 */
export function tabellenFuerNeu(
  elemente: readonly SeitenElement[],
  schema: string
): { lesbar: string[]; abfragen: Map<SeitenElement, readonly string[]> } {
  const person = personenTabellenAus(elemente);
  const abfragen = abfrageTabellen(elemente, schema);
  const lesbar = new Set(person.lesbar);
  for (const tabellen of abfragen.values()) {
    for (const t of tabellen) if (!person.nurUeberAnsicht.has(t)) lesbar.add(t);
  }
  return { lesbar: [...lesbar], abfragen };
}

/** `zeit_buchungen` → "Zeit buchungen": the name of a table that only a query shows. */
function lesbarerName(tabelle: string): string {
  const s = tabelle.replace(/_+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * What a table is called for this person and where the entry leads (pure, F5 of the spike: titles
 * instead of technical names). First the page with the same shortcut, otherwise the first visible page
 * whose element shows the table as a source, otherwise the first whose query reads it (`abfragen`,
 * ADR 0556) — then with the name of the table, because an overview like "Start" is not its title.
 * Without a page: no entry — the caller names the technical name and links nothing.
 */
export function seiteDerTabelle(
  elemente: readonly SeitenElement[],
  tabelle: string,
  abfragen: ReadonlyMap<SeitenElement, readonly string[]> = new Map()
): { pageSlug: string; titel: string } | null {
  let erste: SeitenElement | null = null;
  let ersteAbfrage: SeitenElement | null = null;
  for (const e of elemente) {
    const quelle = e.dataSource?.['collection'];
    const direkt = typeof quelle === 'string' && quelle.trim() === tabelle;
    const ueberAbfrage = !direkt && (abfragen.get(e)?.includes(tabelle) ?? false);
    if (!direkt && !ueberAbfrage) continue;
    if (e.pageSlug === tabelle) return { pageSlug: e.pageSlug, titel: e.pageTitle };
    if (direkt) erste ??= e;
    else ersteAbfrage ??= e;
  }
  if (erste) return { pageSlug: erste.pageSlug, titel: erste.pageTitle };
  return ersteAbfrage ? { pageSlug: ersteAbfrage.pageSlug, titel: lesbarerName(tabelle) } : null;
}
