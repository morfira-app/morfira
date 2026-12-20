import { AsyncLocalStorage } from 'node:async_hooks';

import type { ConnectorEffect } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { currentCostBearer } from '../ai/cost-bearer.js';
import { aktuellerDatenLauf, aktuellerWorkflowLauf } from '../records/daten-lauf.js';

/**
 * **Log of connector calls** (ADR 0446): one row per call in
 * `app.connector_aufruf` (migration 264) — `connector_call` step (action, workflow), read tool
 * (build assistant, MCP), test run of Administration, data sources (bundled), the free path of an
 * agent (without path) and the attempt rejected by the "nur lesende Operationen" (read-only operations) limit.
 *
 * **What goes in:** when, who (kind of executor, their name, the human who stands for them, AI run,
 * workflow run, action), app, connector, operation, effect, method, status, duration, rows, pages,
 * kind of result and — on an error — its **kind**. **What never goes in:** payload data, parameter
 * values, the address (it carries values in path and query), the text of the counterpart. That is why
 * the entry accepts only names and numbers; there is no field a value would fit into.
 *
 * Who executes is read by the log itself from the context of the call (`currentCostBearer`, ADR 0420)
 * — a caller cannot register as someone else.
 *
 * **The log does not hold up any call** (check for ADR 0446): writing is decoupled
 * (`protokolliereAufruf` does not wait), with a time limit; a lost entry is counted and
 * logged. A write error never brings down the call.
 */

export type AufrufQuelle =
  | 'schritt'
  | 'lese_werkzeug'
  | 'probelauf'
  | 'datenquelle'
  /** An agent reads a connector **without** operations via a free path (without path in the entry). */
  | 'freier_pfad';

/** Where a call comes from — set by the caller; `werkzeug` for the read tool. */
export interface AufrufHerkunft {
  quelle: AufrufQuelle;
  werkzeug?: string | undefined;
}

export type ErgebnisArt = 'zeilen' | 'koerper' | 'kopfzeile' | 'leer';

/** A call in names and numbers. */
export interface AufrufEintrag {
  appId: number | null;
  connectorId: number;
  connector: string;
  /** Empty for the free path — the path itself is never in the log. */
  operation: string;
  wirkung: ConnectorEffect;
  methode: string;
  herkunft: AufrufHerkunft;
  /** `abgewiesen` (rejected): nothing sent — the "nur lesende Operationen" (read-only operations) limit stopped the call. */
  ergebnis: 'ok' | 'fehler' | 'abgewiesen';
  dauerMs: number;
  status?: number | undefined;
  /** Kind of an error (`connector_status` …) — never its text. */
  fehlerArt?: string | undefined;
  zeilen?: number | undefined;
  seiten?: number | undefined;
  ergebnisArt?: ErgebnisArt | undefined;
}

/** An entry stays this long; a retention rule of the operator can shorten it (`connector_calls`). */
export const AUFRUF_AUFBEWAHRUNG_TAGE = 90;
/** Cleanup runs on its own cycle, not on writing. */
const ABBAU_TAKT_MS = 60 * 60_000;
const ABBAU_PORTION = 10_000;
/**
 * The log waits no longer than this for the database. After that the entry counts as **late** —
 * it is lost only if the insert fails afterwards too (post-acceptance for ADR 0446: the counter
 * "lost" also counted entries that were written after the limit after all).
 */
export const PROTOKOLL_ZEITGRENZE_MS = 2_000;

let schreibfehler = 0;
let verspaetet = 0;
let abbauTakt: ReturnType<typeof setInterval> | null = null;
const offen = new Set<Promise<void>>();

/** Lost entries of the log since startup — the insert failed (also after the time limit). */
export function aufrufProtokollFehler(): number {
  return schreibfehler;
}

/** Entries the log did not wait for longer than the time limit — written or not. */
export function aufrufProtokollVerspaetet(): number {
  return verspaetet;
}

/**
 * The tool on whose behalf data sources are currently running (`debug_resolve_page`, `query_view` …) —
 * set by the tool around its execution, read when bundling (post-acceptance for ADR 0446: a row
 * mixed both tools and named neither).
 */
const werkzeugSpeicher = new AsyncLocalStorage<string>();

/** Runs `fn` on behalf of an agent tool — bundled data-source calls carry it. */
export function imWerkzeug<T>(werkzeug: string, fn: () => T): T {
  return werkzeugSpeicher.run(werkzeug, fn);
}

/** Waits until all triggered entries are written (or lost) — for tests and shutdown. */
export async function protokollGeschrieben(): Promise<void> {
  while (offen.size > 0) await Promise.all([...offen]);
}

type Wer = {
  ausfuehrend: string | null;
  ausloeser: string | null;
  verantwortlich: string | null;
  aiRunId: number | null;
  workflowRunId: number | null;
  actionId: number | null;
};

/** Who is currently executing — from the context of the call (ADR 0420). */
function werRuft(): Wer {
  const t = currentCostBearer();
  return {
    ausfuehrend: t?.ausfuehrend ?? null,
    ausloeser: t?.bearer ?? null,
    verantwortlich: t?.verantwortlich ?? null,
    aiRunId: aktuellerDatenLauf() ?? t?.runId ?? null,
    workflowRunId: aktuellerWorkflowLauf() ?? null,
    actionId: t?.actionId ?? null,
  };
}

/** A number that fits into an `integer` column — otherwise nothing. */
function ganz(n: number | undefined): number | null {
  return typeof n === 'number' && Number.isFinite(n)
    ? Math.max(0, Math.min(2_147_483_647, Math.round(n)))
    : null;
}

function verloren(grund: string): void {
  schreibfehler += 1;
  logger.error({ grund }, 'connector_aufruf: Protokoll-Eintrag verloren');
}

/**
 * **Origin of an automation** (ADR 0448 § 3): if the call runs without a human (`ausfuehrend`
 * `workflow` or `system` — workflow run, webhook) in an action or a workflow that an agent
 * created or last changed, both are recorded here — as they were **at the moment of the call**: who
 * built it (agent, build run, when) and who switched it on. Read in the insert itself, thus in the decoupled
 * write and without a second path; `$9` is `ausfuehrend`, `$13` the workflow run, `$14` the action.
 */
const AUTOMATIK_SQL = `CASE WHEN $9::text IN ('workflow', 'system') THEN (
  SELECT jsonb_agg(x) FROM (
    SELECT jsonb_build_object('art', 'aktion', 'id', a.id, 'name', a.name,
                              'agent', a.agent_stand, 'eingeschaltet', a.eingeschaltet) AS x
      FROM app.application_action a WHERE a.id = $14::int AND a.agent_stand IS NOT NULL
    UNION ALL
    SELECT jsonb_build_object('art', 'workflow', 'id', w.id, 'name', w.name,
                              'agent', w.agent_stand, 'eingeschaltet', w.eingeschaltet)
      FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
     WHERE r.id = $13::int AND w.agent_stand IS NOT NULL
    UNION ALL
    SELECT jsonb_build_object('art', 'ausloeser', 'id', a.id, 'name', a.name,
                              'agent', a.agent_stand, 'eingeschaltet', a.eingeschaltet)
      FROM app.workflow_run r JOIN app.application_action a ON a.id = r.ausloesende_aktion
     WHERE r.id = $13::int AND a.agent_stand IS NOT NULL) t)
END`;

async function schreibe(e: AufrufEintrag, anzahl: number, wer: Wer): Promise<void> {
  starteAbbau();
  let zeitgrenze: ReturnType<typeof setTimeout> | undefined;
  const einfuegen = pool.query(
    `INSERT INTO app.connector_aufruf
       (app_id, connector_id, connector, operation, wirkung, methode, quelle, werkzeug,
        ausfuehrend, ausloeser, verantwortlich, ai_run_id, workflow_run_id, action_id,
        status, ergebnis, fehler_art, dauer_ms, zeilen, seiten, ergebnis_art, anzahl, automatik)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,
             ${AUTOMATIK_SQL})`,
    [
      e.appId,
      e.connectorId,
      e.connector,
      e.operation,
      e.wirkung,
      e.methode,
      e.herkunft.quelle,
      e.herkunft.werkzeug ?? null,
      wer.ausfuehrend,
      wer.ausloeser,
      wer.verantwortlich,
      wer.aiRunId,
      wer.workflowRunId,
      wer.actionId,
      ganz(e.status),
      e.ergebnis,
      e.fehlerArt ?? null,
      ganz(e.dauerMs) ?? 0,
      ganz(e.zeilen),
      ganz(e.seiten),
      e.ergebnisArt ?? null,
      Math.max(1, anzahl),
    ]
  );
  const ZEITGRENZE = Symbol('zeitgrenze');
  try {
    const ausgang = await Promise.race([
      einfuegen,
      new Promise<typeof ZEITGRENZE>((ja) => {
        zeitgrenze = setTimeout(() => ja(ZEITGRENZE), PROTOKOLL_ZEITGRENZE_MS);
        zeitgrenze.unref?.();
      }),
    ]);
    if (ausgang === ZEITGRENZE) {
      // Do not wait longer — but only a failure afterwards makes the entry a lost one.
      verspaetet += 1;
      logger.warn('connector_aufruf: Protokoll-Eintrag verspätet (Zeitgrenze)');
      einfuegen.catch((err: unknown) => verloren(err instanceof Error ? err.message : String(err)));
    }
  } catch (err) {
    verloren(err instanceof Error ? err.message : String(err));
  } finally {
    if (zeitgrenze) clearTimeout(zeitgrenze);
  }
}

/** Trigger, do not wait: the call goes on, the log writes on the side. */
function anstossen(e: AufrufEintrag, anzahl: number, wer: Wer): void {
  const p = schreibe(e, anzahl, wer).finally(() => offen.delete(p));
  offen.add(p);
}

/** Clear away old entries in portions — by the cycle (hourly) or by hand (tests, operations). */
export async function raeumeAlteAufrufeAb(): Promise<number> {
  try {
    const r = await pool.query(
      `DELETE FROM app.connector_aufruf WHERE id IN (
         SELECT id FROM app.connector_aufruf
          WHERE zeit < now() - make_interval(days => $1) LIMIT $2)`,
      [AUFRUF_AUFBEWAHRUNG_TAGE, ABBAU_PORTION]
    );
    return r.rowCount ?? 0;
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      'connector_aufruf: Abbau gescheitert'
    );
    return 0;
  }
}

/** The cleanup cycle starts with the first entry of the process and does not keep it alive. */
function starteAbbau(): void {
  if (abbauTakt) return;
  abbauTakt = setInterval(() => void raeumeAlteAufrufeAb(), ABBAU_TAKT_MS);
  abbauTakt.unref?.();
}

/** Record a call — one row per call, without making the caller wait. */
export function protokolliereAufruf(e: AufrufEintrag): void {
  anstossen(e, 1, werRuft());
}

// ── Bundled: calls of a data source (ADR 0446 § 5) ─────────────────────────────────────────

/**
 * A data source on a much-visited page calls an operation on every load. One row per call
 * would be load without insight; bundling is therefore done **per minute and equal** (app, connector,
 * operation, who, outcome): one row with `anzahl` (count), duration and rows as sums. The buffer lives in the
 * process and is **not authoritative** — if the process dies, at most the counts of the
 * last minute are missing. An agent that reads via a view bundles only with itself (its run is in the
 * key), so it stays attributable.
 *
 * The caller is the operations data source (ADR 0443, `sendeOperationsQuelle`) via `sendOperationRequest`.
 */
const BUENDEL_FENSTER_MS = 60_000;

interface Buendel {
  eintrag: AufrufEintrag;
  wer: Wer;
  anzahl: number;
  dauerMs: number;
  /** `null`: at least one call without a row count (response without result path) — unknown is not 0. */
  zeilen: number | null;
  beginn: number;
}

const buendel = new Map<string, Buendel>();
let buendelTakt: ReturnType<typeof setInterval> | null = null;

export function zaehleQuellenAbruf(e: Omit<AufrufEintrag, 'herkunft'>): void {
  const wer = werRuft();
  const werkzeug = werkzeugSpeicher.getStore();
  const eintrag: AufrufEintrag = {
    ...e,
    herkunft: { quelle: 'datenquelle', ...(werkzeug ? { werkzeug } : {}) },
  };
  const schluessel = JSON.stringify([
    e.appId,
    e.connectorId,
    e.connector,
    e.operation,
    e.wirkung,
    e.methode,
    e.ergebnis,
    e.fehlerArt ?? null,
    werkzeug ?? null,
    wer,
  ]);
  const b = buendel.get(schluessel);
  if (b) {
    b.anzahl += 1;
    b.dauerMs += e.dauerMs;
    b.zeilen = b.zeilen === null || e.zeilen === undefined ? null : b.zeilen + e.zeilen;
    b.eintrag = { ...b.eintrag, status: e.status ?? b.eintrag.status };
  } else {
    buendel.set(schluessel, {
      eintrag,
      wer,
      anzahl: 1,
      dauerMs: e.dauerMs,
      zeilen: e.zeilen ?? null,
      beginn: Date.now(),
    });
  }
  if (!buendelTakt) {
    buendelTakt = setInterval(() => void leereQuellenZaehler(false), BUENDEL_FENSTER_MS);
    buendelTakt.unref();
  }
}

/** Writes the bundled counts — all (`alle`) or those whose minute is over. */
export async function leereQuellenZaehler(alle = true): Promise<void> {
  const jetzt = Date.now();
  for (const [schluessel, b] of [...buendel]) {
    if (!alle && jetzt - b.beginn < BUENDEL_FENSTER_MS) continue;
    buendel.delete(schluessel);
    // The executor was fixed at counting time — at flushing no call runs anymore.
    anstossen({ ...b.eintrag, dauerMs: b.dauerMs, zeilen: b.zeilen ?? undefined }, b.anzahl, b.wer);
  }
  await protokollGeschrieben();
}
