import { CONNECTOR_EFFECTS, type ConnectorEffect } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import type { Aufseher } from '../aufsicht.js';

/**
 * **Views on the log of connector calls** (ADR 0446): the "Aufsicht" (Oversight) page (ADR 0424) and
 * the brief overview at the connector in Administration. Only names and numbers are read — there is
 * nothing more in the log.
 *
 * **What belongs in Oversight** (decision of the ADR): calls **by agents** (build assistant,
 * user assistant, external agents via MCP) — for each person those they stand for; and for an
 * admin with "alle der Instanz" (all of the instance) in addition **every writing and deleting** call, no matter who
 * triggered it. Reading calls by humans, workflows and the polling in step are only at the connector.
 *
 * **At the connector** is everything that called it — also the polling in step from its own log
 * (`workflow_abfrage_protokoll`, ADR 0445), not written twice, but read in here.
 */

/** Who triggered — the filter groups of the UI. */
export const AUSLOESER_GRUPPEN = ['agent', 'mensch', 'workflow', 'system'] as const;
export type AusloeserGruppe = (typeof AUSLOESER_GRUPPEN)[number];

export interface AufrufZeile {
  id: string;
  zeit: string;
  appId: number | null;
  appName: string | null;
  connectorId: number | null;
  connector: string;
  operation: string;
  wirkung: string;
  methode: string | null;
  /** `schritt` · `lese_werkzeug` · `probelauf` · `datenquelle` · `abruf` (polling in step). */
  quelle: string;
  werkzeug: string | null;
  ausfuehrend: string | null;
  ausloeser: string | null;
  verantwortlich: string | null;
  aiRunId: number | null;
  workflowRunId: number | null;
  status: number | null;
  ergebnis: 'ok' | 'fehler' | 'abgewiesen';
  fehlerArt: string | null;
  dauerMs: number;
  zeilen: number | null;
  anzahl: number;
  /**
   * Call from an automation that an agent built or last changed (ADR 0448 § 3) —
   * workflow and/or action, as they stood at the moment of the call.
   */
  automatik: AutomatikHerkunft[] | null;
}

export interface AutomatikHerkunft {
  /** `ausloeser`: the action whose event started the workflow run (ADR 0448). */
  art: 'workflow' | 'aktion' | 'ausloeser';
  id: number;
  name: string;
  agent: {
    ausfuehrend?: string;
    agent?: string;
    werkzeug?: string;
    aiRunId?: number | null;
    am?: string;
  } | null;
  eingeschaltet: { von?: string; am?: string; art?: string } | null;
}

export interface AufrufFilter {
  connector?: string | undefined;
  operation?: string | undefined;
  wirkung?: ConnectorEffect | undefined;
  ausloeser?: AusloeserGruppe | undefined;
}

export const AUFRUF_TAGE_VORGABE = 7;
export const AUFRUF_TAGE_HOECHSTENS = 30;
const ZEILEN_HOECHSTENS = 200;

function tageAus(tage: number | undefined): number {
  const t = Math.floor(tage ?? AUFRUF_TAGE_VORGABE) || AUFRUF_TAGE_VORGABE;
  return Math.min(Math.max(t, 1), AUFRUF_TAGE_HOECHSTENS);
}

/** A filter from the request — unknown ones drop out instead of carrying the query. */
export function filterAus(q: Record<string, unknown>): AufrufFilter {
  const text = (k: string): string | undefined => {
    const v = q[k];
    return typeof v === 'string' && v.trim() ? v.trim() : undefined;
  };
  const connector = text('connector');
  const operation = text('operation');
  const wirkung = text('wirkung');
  const ausloeser = text('ausloeser');
  return {
    ...(connector ? { connector } : {}),
    ...(operation ? { operation } : {}),
    ...(wirkung && (CONNECTOR_EFFECTS as readonly string[]).includes(wirkung)
      ? { wirkung: wirkung as ConnectorEffect }
      : {}),
    ...(ausloeser && (AUSLOESER_GRUPPEN as readonly string[]).includes(ausloeser)
      ? { ausloeser: ausloeser as AusloeserGruppe }
      : {}),
  };
}

/** The SQL condition of a trigger group over `ausfuehrend` (ADR 0420). */
const GRUPPE_SQL: Record<AusloeserGruppe, string> = {
  agent: `ausfuehrend IN ('bau-assistent', 'anwender-assistent', 'mcp')`,
  mensch: `ausfuehrend = 'mensch'`,
  workflow: `ausfuehrend = 'workflow'`,
  system: `(ausfuehrend = 'system' OR ausfuehrend IS NULL)`,
};

function zeile(r: Record<string, unknown>): AufrufZeile {
  const zahl = (k: string): number | null => (r[k] == null ? null : Number(r[k]));
  const text = (k: string): string | null => (r[k] == null ? null : String(r[k]));
  return {
    id: String(r['id']),
    zeit: new Date(r['zeit'] as Date).toISOString(),
    appId: zahl('app_id'),
    appName: text('app_name'),
    connectorId: zahl('connector_id'),
    connector: String(r['connector'] ?? ''),
    operation: String(r['operation'] ?? ''),
    wirkung: String(r['wirkung'] ?? ''),
    methode: text('methode'),
    quelle: String(r['quelle'] ?? ''),
    werkzeug: text('werkzeug'),
    ausfuehrend: text('ausfuehrend'),
    ausloeser: text('ausloeser'),
    verantwortlich: text('verantwortlich'),
    aiRunId: zahl('ai_run_id'),
    workflowRunId: zahl('workflow_run_id'),
    status: zahl('status'),
    ergebnis: r['ergebnis'] === 'fehler' || r['ergebnis'] === 'abgewiesen' ? r['ergebnis'] : 'ok',
    fehlerArt: text('fehler_art'),
    dauerMs: Number(r['dauer_ms'] ?? 0),
    zeilen: zahl('zeilen'),
    anzahl: Number(r['anzahl'] ?? 1),
    automatik: Array.isArray(r['automatik']) ? (r['automatik'] as AutomatikHerkunft[]) : null,
  };
}

export interface AufsichtAufrufe {
  zeilen: AufrufZeile[];
  /** For the filters: connectors and operations in scope (without connector/operation filters). */
  connectoren: string[];
  operationen: string[];
}

/**
 * Calls for the "Aufsicht" (Oversight) page (ADR 0446 § 4). Without `alle` (and for every non-admin): calls
 * by agents that the person stands for. An admin with `alle`: calls by agents **and** all
 * writing/deleting ones, instance-wide.
 */
export async function aufrufeFuerAufsicht(
  auth: Aufseher,
  opts: { tage?: number; alle?: boolean; filter?: AufrufFilter } = {}
): Promise<AufsichtAufrufe> {
  const alle = opts.alle === true && auth.isAdmin;
  const f = opts.filter ?? {};
  const werte: unknown[] = [tageAus(opts.tage)];
  const umfang = ['k.zeit > now() - make_interval(days => $1)'];
  // What an automation that an agent built does belongs in Oversight like the agent itself
  // (ADR 0448 § 3) — also for the person who stands for it.
  const durchAgenten = `(${GRUPPE_SQL.agent} OR automatik IS NOT NULL)`;
  if (alle) {
    umfang.push(`(${durchAgenten} OR wirkung IN ('write', 'delete'))`);
  } else {
    werte.push(auth.username);
    umfang.push(`${durchAgenten} AND verantwortlich = $${werte.length}`);
  }
  if (f.wirkung) {
    werte.push(f.wirkung);
    umfang.push(`wirkung = $${werte.length}`);
  }
  if (f.ausloeser) umfang.push(GRUPPE_SQL[f.ausloeser]);
  const auswahl = [...umfang];
  const auswahlWerte = [...werte];
  if (f.connector) {
    auswahlWerte.push(f.connector);
    auswahl.push(`k.connector = $${auswahlWerte.length}`);
  }
  if (f.operation) {
    auswahlWerte.push(f.operation);
    auswahl.push(`k.operation = $${auswahlWerte.length}`);
  }
  const [res, namen] = await Promise.all([
    pool.query(
      `SELECT k.*, a.name AS app_name FROM app.connector_aufruf k
         LEFT JOIN app.application a ON a.id = k.app_id
        WHERE ${auswahl.join(' AND ')}
        ORDER BY k.zeit DESC, k.id DESC
        LIMIT ${ZEILEN_HOECHSTENS}`,
      auswahlWerte
    ),
    pool.query<{ connector: string; operation: string }>(
      `SELECT DISTINCT k.connector, k.operation FROM app.connector_aufruf k
        WHERE ${umfang.join(' AND ')} LIMIT 500`,
      werte
    ),
  ]);
  const paare = namen.rows ?? [];
  return {
    zeilen: (res.rows ?? []).map(zeile),
    connectoren: [...new Set(paare.map((r) => r.connector))].sort(),
    operationen: [
      ...new Set(
        paare
          // The free path has no operation — no filter value of its own.
          .filter((r) => r.operation !== '' && (!f.connector || r.connector === f.connector))
          .map((r) => r.operation)
      ),
    ].sort(),
  };
}

export interface ConnectorUebersicht {
  tage: number;
  /** Calls sent in the period (bundled ones count with their number; rejected ones do not). */
  aufrufe: number;
  fehler: number;
  /** Of those by agents — and by automations that an agent built (ADR 0448). */
  durchAgenten: number;
  letzte: AufrufZeile[];
}

/** Log and polling in step in one form — `$1` connector, `$2` days. */
const AM_CONNECTOR = `
  SELECT k.id::text AS id, k.zeit, k.app_id, k.connector_id, k.connector, k.operation, k.wirkung,
         k.methode, k.quelle, k.werkzeug, k.ausfuehrend, k.ausloeser, k.verantwortlich,
         k.ai_run_id, k.workflow_run_id, k.status, k.ergebnis, k.fehler_art, k.dauer_ms, k.zeilen,
         k.anzahl, k.automatik
    FROM app.connector_aufruf k
   WHERE k.connector_id = $1 AND k.zeit > now() - make_interval(days => $2)
  UNION ALL
  SELECT concat('abruf-', p.id), p.begonnen, NULL, p.connector_id, COALESCE(p.connector, ''),
         COALESCE(p.operation, ''), 'read', NULL, 'abruf', NULL, 'system',
         concat('workflow:', p.workflow_id), NULL, NULL, NULL, NULL,
         CASE WHEN p.ergebnis = 'fehler' THEN 'fehler' ELSE 'ok' END, p.fehler_art, p.dauer_ms,
         p.elemente, 1, NULL::jsonb
    FROM app.workflow_abfrage_protokoll p
   WHERE p.connector_id = $1 AND p.begonnen > now() - make_interval(days => $2)
     AND p.ergebnis NOT IN ('uebersprungen', 'angehalten')`;

/**
 * The brief overview at the connector (ADR 0446 § 4): calls and errors in the period, of those by
 * agents, and the last ten — with the polling in step from its own log.
 */
export async function connectorUebersicht(
  connectorId: number,
  opts: { tage?: number } = {}
): Promise<ConnectorUebersicht> {
  const tage = tageAus(opts.tage);
  const [zahlen, letzte] = await Promise.all([
    pool.query<{ aufrufe: string; fehler: string; agenten: string }>(
      `SELECT COALESCE(SUM(anzahl) FILTER (WHERE ergebnis <> 'abgewiesen'), 0)::text AS aufrufe,
              COALESCE(SUM(anzahl) FILTER (WHERE ergebnis = 'fehler'), 0)::text AS fehler,
              -- Auch Automatismen, die ein Agent gebaut hat (ADR 0448).
              COALESCE(SUM(anzahl) FILTER (WHERE ${GRUPPE_SQL.agent} OR automatik IS NOT NULL), 0)::text
                AS agenten
         FROM (${AM_CONNECTOR}) x`,
      [connectorId, tage]
    ),
    pool.query(`SELECT * FROM (${AM_CONNECTOR}) x ORDER BY zeit DESC LIMIT 10`, [
      connectorId,
      tage,
    ]),
  ]);
  const z = zahlen.rows?.[0];
  return {
    tage,
    aufrufe: Number(z?.aufrufe ?? 0),
    fehler: Number(z?.fehler ?? 0),
    durchAgenten: Number(z?.agenten ?? 0),
    letzte: (letzte.rows ?? []).map(zeile),
  };
}
