import type { PoolClient } from 'pg';
import { normalizeActionConfig } from '@morfira/zod-schemas';
import { nachweisSetzen } from '../records/daten-lauf.js';
import type { ActionStep, RunActionInput } from '@morfira/zod-schemas';
import type { ContextTree } from '@morfira/types';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { fehlerFuer, schrittFehlerInfo, type SchrittFehlerInfo } from '../schritt-fehler.js';
import { walkGraph } from '../graph-run.js';
import { applyErrorResultKey, applyResultKey, getStepHandler } from './registry.js';
import { authoredSession } from './authored-session.js';
import './steps.js'; // registers the core step handlers as a side effect
import './steps-records.js'; // registers the record-store step handlers (App-Record-Store, Migration 034)
import './macro-steps.js'; // registers the generic `macro` runtime-step handler (G7 v2, Migration 035)
import './steps-io.js'; // registers the export/I-O step handlers (Phase 17)
import './steps-report.js'; // registers the render_report step handler (report editor)
import './steps-ai.js'; // registers the AI data-enrichment + ai_generate step handlers (R2)
import './steps-orchestration.js'; // registers invoke_action/for_each/try (inline sub-action composition)
import './steps-files.js'; // registers import_file/save_resource (file-parser + resource bridge)
import './steps-wasm.js'; // registers wasm_transform (sandboxed WASM transform, Stufe C / AL5)
import './steps-js.js'; // registers js_transform (gespeicherte Rechenvorschrift in QuickJS, ADR 0068)
import './steps-solver.js'; // registers solve (Optimierungsmodell, ADR 0147/0148)
import './steps-remote.js'; // registers remote_call (out-of-process plugin service, Stufe C / AL6)
import './steps-documents.js'; // registers load_resource/ocr_extract/ai_vision_extract (document scans, ADR 0033)
import './steps-e-invoice.js'; // registers e_invoice (e-invoice per BT contract, ADR 0315)
import { sendToUser } from '../sse-manager.js';
import { currentRequestId, imFadenDesLaufs, neueLaufKennung } from '../request-context.js';
import { runInAktionsLauf, runWithCostBearer } from '../ai/cost-bearer.js';
import {
  anyProtectedSchema,
  currentRowScope,
  runWithRowScope,
  withApp,
} from '../../db/row-scope.js';
import { emitWorkflowEvent } from '../workflows/event-bus.js';
import { ActionRejection } from './rejection.js';
import { broadcastAppEvent } from '../events/app-event-broadcast.js';
import type { EmittedEvent, ExportArtifact, PendingNotification, StepContext } from './types.js';
import { ORTSZEIT_SETZEN_SQL } from '../records/locale-coerce.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRY_MAX = 3;

export interface RunActionOptions {
  context: ContextTree;
  isAdmin: boolean;
  username: string;
  input: RunActionInput;
  /** Set by the workflow engine for workflow-invoked actions, to prevent implicit event cascades. */
  suppressWorkflowEvents?: boolean;
  /** Dry-run (R4): side-effect steps describe their effect; the run transaction is rolled back. */
  dryRun?: boolean;
  /**
   * Test run with effect (ADR 0566, only with `dryRun`): data steps write in the rolled-back
   * run; before the rollback the engine collects the effect from the history (`ActionRunResult.wirkung`).
   */
  vorschau?: boolean;
  /**
   * Who gets the error message (ADR 0440 § 3) — `error`/`errorInfo` of the result and the
   * SSE message `action:failed`. Without a value `isAdmin` applies. A workflow calls actions "as admin"
   * (permission), but the recipient of the message is its trigger: `'anwender'` there.
   */
  fehlerSicht?: 'admin' | 'anwender';
}

/**
 * The error of a run as it is stored — neutral text and full parts (including the remote side).
 * Under a symbol, so that it does not reach a JSON response (`JSON.stringify` skips symbols): only
 * whoever reads it explicitly to pass it on (workflow steps) gets it.
 */
export const LAUF_FEHLER: unique symbol = Symbol('laufFehler');

/** The effect of a run on a record (ADR 0566) — summarized across all steps. */
export interface LaufWirkung {
  collection: string;
  recordKey: string;
  art: 'neu' | 'geaendert' | 'geloescht';
  vorher: Record<string, unknown> | null;
  nachher: Record<string, unknown> | null;
}

/**
 * Reads the history that the run wrote in **its** transactions (trigger
 * `morfira_protokoll` or the record store; `changed_at = now()` is the start of the respective
 * transaction), and summarizes it per record: the first `vorher`, the last `data`.
 */
async function wirkungSammeln(
  appId: number,
  client: { query: PoolClient['query'] },
  eigene: PoolClient | null
): Promise<LaufWirkung[]> {
  const zeilen = (
    await client.query(
      `SELECT id, collection, record_key, action, vorher, data
         FROM app.application_record_history
        WHERE app_id = $1 AND changed_at = now() ORDER BY id`,
      [appId]
    )
  ).rows as Array<Record<string, unknown>>;
  if (eigene) {
    // The app's write role may not read the schema `app` — its function in the app schema
    // returns only the history of this app from the running transaction (migration 309).
    const schema = await appSchema(client, appId);
    if (schema) {
      const r = await eigene.query(`SELECT w FROM ${ident(schema)}.morfira_wirkung() w`);
      for (const z of r.rows as Array<{ w: Record<string, unknown> }>) zeilen.push(z.w);
      zeilen.sort((a, b) => Number(a['id']) - Number(b['id']));
    }
  }
  return wirkungZusammenfassen(zeilen);
}

async function appSchema(
  client: { query: PoolClient['query'] },
  appId: number
): Promise<string | null> {
  const r = await client.query('SELECT db_schema FROM app.application WHERE id = $1', [appId]);
  return (r.rows[0] as { db_schema: string | null } | undefined)?.db_schema ?? null;
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

/**
 * After the rollback the tables again hold the state **before** the run — exactly the `vorher` that
 * the trigger records only within an AI run (migration 226). Read in the same shape as
 * its `data` (without technical columns), per changed or deleted record.
 */
async function vorherNachziehen(
  client: { query: PoolClient['query'] },
  appId: number,
  wirkung: LaufWirkung[]
): Promise<void> {
  const offen = wirkung.filter((w) => w.art !== 'neu' && w.vorher === null);
  if (offen.length === 0) return;
  const schema = await appSchema(client, appId);
  if (!schema) return;
  for (const w of offen) {
    // No table of this name (e.g. a renamed collection): without vorher — checked beforehand,
    // not caught (ADR 0458).
    const tabelle = `${ident(schema)}.${ident(w.collection)}`;
    const da = await client.query('SELECT to_regclass($1) IS NOT NULL AS da', [tabelle]);
    if (!(da.rows[0] as { da: boolean } | undefined)?.da) continue;
    const r = await client.query(
      `SELECT to_jsonb(t) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert' AS z
         FROM ${tabelle} t WHERE t.record_key = $1`,
      [w.recordKey]
    );
    w.vorher = (r.rows[0] as { z: Record<string, unknown> } | undefined)?.z ?? null;
  }
}

/** Pure: history rows per record into an effect (ADR 0566, spike V8 P9). */
export function wirkungZusammenfassen(zeilen: Array<Record<string, unknown>>): LaufWirkung[] {
  const je = new Map<string, LaufWirkung & { ersteAktion: string; letzteAktion: string }>();
  for (const z of zeilen) {
    const collection = String(z['collection']);
    const recordKey = String(z['record_key']);
    const aktion = String(z['action']);
    const key = `${collection}\u0000${recordKey}`;
    const data = (z['data'] as Record<string, unknown> | null) ?? null;
    const vorher = (z['vorher'] as Record<string, unknown> | null) ?? null;
    const da = je.get(key);
    if (!da) {
      je.set(key, {
        collection,
        recordKey,
        art: 'geaendert',
        vorher: aktion === 'create' ? null : vorher,
        nachher: aktion === 'delete' ? null : data,
        ersteAktion: aktion,
        letzteAktion: aktion,
      });
    } else {
      da.nachher = aktion === 'delete' ? null : data;
      da.letzteAktion = aktion;
    }
  }
  const aus: LaufWirkung[] = [];
  for (const w of je.values()) {
    if (w.ersteAktion === 'create' && w.letzteAktion === 'delete') continue; // created and gone again
    const art =
      w.ersteAktion === 'create' ? 'neu' : w.letzteAktion === 'delete' ? 'geloescht' : 'geaendert';
    aus.push({
      collection: w.collection,
      recordKey: w.recordKey,
      art,
      vorher: w.vorher,
      nachher: w.nachher,
    });
  }
  return aus;
}

export interface ActionRunResult {
  runId: number;
  /** `rejected`: rejected on business grounds (`reject` step, ADR 0387) — rolled back, but not an error. */
  status: 'success' | 'error' | 'aborted' | 'rejected';
  /** For `rejected`: the form field the message belongs to (optional). */
  field?: string;
  vars: Record<string, unknown>;
  events: EmittedEvent[];
  /** Files produced by export steps — bridged to a browser download by the caller (Phase 17). */
  artifacts: ExportArtifact[];
  /** Only for a test run with effect (ADR 0566): which records changed how — rolled back. */
  wirkung?: LaufWirkung[];
  error?: string;
  /** Structured parts of the error (ADR 0440) — for non-admins without the remote side's message. */
  errorInfo?: SchrittFehlerInfo;
  /** Stored error for passing on — never part of a response (see `LAUF_FEHLER`). */
  [LAUF_FEHLER]?: { message: string; info?: SchrittFehlerInfo };
}

/**
 * Runs an action: its steps execute sequentially inside one DB transaction (business
 * writes roll back atomically on abort), while run/run-step bookkeeping is written on a
 * separate committed connection so the audit trail survives a rollback. Step failures do
 * not throw — they resolve to a result with `status: 'error'` (the `action:failed` bus
 * contract). Only "not found"/invalid config throw an `AppError`.
 */
export function runAction(
  appId: number,
  actionId: number,
  opts: RunActionOptions
): Promise<ActionRunResult> {
  // Who pays for what the steps consume in AI (ADR 0180): the trigger of this run — a
  // user, `webhook` or the workflow that calls the action —, assigned to app and action.
  // A carrier of its own, not an extension of the surrounding one: an action opens its own scope,
  // even when the build agent calls it.
  // Every run has an identifier (ADR 0466): that of the triggering request or workflow run, otherwise
  // one of its own — it is then also carried by every AI call of the steps.
  return imFadenDesLaufs(currentRequestId() ?? neueLaufKennung(), () =>
    runWithCostBearer({ bearer: opts.username, appId, actionId }, () =>
      mitSystemsicht(appId, actionId, () => fuehreAktionAus(appId, actionId, opts))
    )
  );
}

/**
 * An action runs as the person who triggers it (ADR 0627, decision E6) — unless its author marked it
 * “mit Systemsicht”: then it sees every row of its own app. Not those of other apps: a protected
 * table of another app stays closed to it, as to the person (spike V5, B2). Only asked when the
 * instance has a protected table at all.
 */
export async function mitSystemsicht<T>(
  appId: number,
  actionId: number,
  fn: () => Promise<T>
): Promise<T> {
  if (!anyProtectedSchema()) return fn();
  const { rows } = await pool.query<{ system_view: boolean | null }>(
    `SELECT (config->>'systemView')::boolean AS system_view
       FROM app.application_action WHERE id = $1 AND app_id = $2`,
    [actionId, appId]
  );
  if (rows[0]?.system_view !== true) return fn();
  const scope = currentRowScope();
  const app = scope?.apps.get(appId);
  return runWithRowScope(
    withApp(scope, appId, { all: true, roles: app?.roles ?? [], self: app?.self }),
    fn
  );
}

async function fuehreAktionAus(
  appId: number,
  actionId: number,
  opts: RunActionOptions
): Promise<ActionRunResult> {
  const actionRes = await pool.query<{ config: unknown }>(
    'SELECT config FROM app.application_action WHERE id = $1 AND app_id = $2 AND is_active = true',
    [actionId, appId]
  );
  const row = actionRes.rows[0];
  if (!row) throw new AppError(404, 'ACTION_NOT_FOUND', `Action ${actionId} not found`);

  const config = normalizeActionConfig(row.config);

  // The thread (ADR 0144): the request ID of the triggering request travels along from the context — it
  // is what connects a user report with this run. Without a request `runAction` sets one
  // of its own (ADR 0466).
  // A test run is marked as such (migration 231): it stays traceable, but does not count
  // as an error in monitoring and in the operations traffic light (demo finding L4).
  const runRes = await pool.query<{ id: number }>(
    `INSERT INTO app.application_action_run (action_id, app_id, status, started_by, request_id, dry_run)
     VALUES ($1, $2, 'running', $3, $4, $5) RETURNING id`,
    [actionId, appId, opts.username, currentRequestId() ?? null, opts.dryRun === true]
  );
  const runId = runRes.rows[0]!.id;

  const vars: Record<string, unknown> = { ...(opts.input.vars ?? {}) };
  opts.context.vars = vars;
  const events: EmittedEvent[] = [];
  const notifications: PendingNotification[] = [];
  const artifacts: ExportArtifact[] = [];
  const user = opts.username;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  // `quiet`: the trigger reports the success itself. A test run reports only through its response
  // — no toast, no workflow event. Before, next to the assistant the admin saw "Action
  // failed — run #701" for a test run that the assistant had deliberately let fail,
  // and a workflow on `action:completed` would have reacted to a run whose changes
  // are rolled back (demo finding L4).
  const quiet = opts.input.quiet === true;
  const still = quiet || opts.dryRun === true;
  const workflowEvents = !opts.suppressWorkflowEvents && opts.dryRun !== true;

  const client = await pool.connect();
  // Authored SQL as the app's write role (ADR 0218) — opens only at the first step.
  const authored = authoredSession(appId, client, opts.username);
  try {
    await client.query('BEGIN');
    // If an AI run triggers the action, its data changes belong to it (ADR 0251) — including those
    // of authored SQL without roles, which runs on this connection.
    // Plus the evidence (ADR 0420): who vouches, who executes.
    await nachweisSetzen(client, { mitLauf: true });
    // Times without an offset mean local time (ADR 0408).
    await client.query(ORTSZEIT_SETZEN_SQL);

    const stepCtx: StepContext = {
      context: opts.context,
      vars,
      isAdmin: opts.isAdmin,
      dryRun: opts.dryRun ?? false,
      ...(opts.dryRun && opts.vorschau ? { vorschau: true } : {}),
      signal: controller.signal,
      client,
      authoredClient: () => authored.get(),
      events,
      notifications,
      artifacts,
      invokeStack: [actionId],
      vertragsParameter: new Set((config.params ?? []).map((p) => p.key)),
    };

    // Quiet (ADR 0227): no progress and no success via SSE — the trigger shows the result
    // itself. `action:failed` stays: a failure should be seen.

    // Graph walk: nodes run in traversal order from `start`; `condition` nodes branch via edges.
    // Every AI call of the steps counts toward this run (ADR 0466).
    await runInAktionsLauf(runId, () =>
      walkGraph(config, async (node, index) => {
        // `node` is a step (its config fields) plus id/position; `start` is never executed.
        const step = node as unknown as ActionStep;
        const stepRunId = await beginRunStep(
          runId,
          index,
          step.type,
          (node as { id?: string }).id ?? null
        );

        try {
          const result = await executeWithRetry(step, stepCtx);
          applyResultKey(step, result, vars);
          await finishRunStep(
            stepRunId,
            'success',
            result.output ?? null,
            result.gefangen?.message ?? null,
            result.gefangen?.info
          );
          // Ephemeral live progress to the triggering user (no-op without an open SSE connection).
          if (!still) {
            sendToUser(user, 'action:progress', {
              runId,
              stepIndex: index,
              stepType: step.type,
              status: 'success',
            });
          }
          return result.branch ? { branch: result.branch } : {};
        } catch (roh) {
          // A lock between authored SQL and a record step gets its explanation (GL5).
          const err = await authored.sperreErklaeren(roh);
          const message = err instanceof Error ? err.message : String(err);
          // Structured parts (ADR 0440): stored alongside the text. The run variables get the
          // neutral text with the parts without the remote side — they go to the trigger with the result.
          const info = schrittFehlerInfo(err);
          // A rejection cannot be skipped — otherwise `onError: skip` would cancel the rule.
          if (step.onError === 'skip' && !(err instanceof ActionRejection)) {
            applyErrorResultKey(step, message, vars, info);
            await finishRunStep(stepRunId, 'skipped', null, message, info);
            if (!still) {
              sendToUser(user, 'action:progress', {
                runId,
                stepIndex: index,
                stepType: step.type,
                status: 'skipped',
              });
            }
            return {};
          }
          await finishRunStep(stepRunId, 'error', null, message, info);
          throw err;
        }
      })
    );

    // The effect of a test run with effect — before the rollback, from both connections (ADR 0566).
    const wirkung =
      opts.dryRun && opts.vorschau ? await wirkungSammeln(appId, client, authored.eigene()) : null;
    // Dry-run never persists business writes — roll the transaction back instead of committing.
    // Authored SQL first (ADR 0218): if its COMMIT fails, the run transaction falls too.
    if (opts.dryRun) await authored.rollback();
    else await authored.commit();
    await client.query(opts.dryRun ? 'ROLLBACK' : 'COMMIT');
    if (wirkung) await vorherNachziehen(client, appId, wirkung);
    await finishRun(runId, 'success', { vars, events }, null);
    // Push persisted notifications only after a real commit (dry-run inserts nothing).
    if (!opts.dryRun)
      for (const n of notifications) sendToUser(n.recipient, 'notification', toSseNotification(n));
    // Broadcast events leave the page context after COMMIT: SSE to every connected user with
    // app access (trigger included) — and are stripped from the HTTP replay below, so the
    // trigger never sees them twice (ADR 0057). suppressWorkflowEvents only mutes the
    // SERVER bus; the page bridge is unaffected (a workflow-invoked action may update pages).
    if (!opts.dryRun) {
      for (const e of events) {
        if (e.broadcast) await broadcastAppEvent(appId, e.eventName, e.payload, 'action');
      }
    }
    // The message of the flow to the trigger replaces the blanket "Action completed". A
    // flow that reports "Book not found" as an error has technically succeeded — the toast showed
    // green anyway, and the actual answer was only under "Notifications" (page
    // "Books", 2026-10-30). The last message counts: it is the result, earlier ones are interim state.
    const meldung = laufMeldung(notifications, user);
    if (!still) {
      sendToUser(user, 'action:completed', {
        runId,
        status: 'success',
        ...(meldung ? { notice: meldung } : {}),
      });
    }
    if (workflowEvents) {
      emitWorkflowEvent('action:completed', { appId, actionId, runId, status: 'success' });
    }
    return {
      runId,
      status: 'success',
      vars,
      events: events.filter((e) => !e.broadcast),
      artifacts,
      ...(wirkung ? { wirkung } : {}),
    };
  } catch (err) {
    await authored.rollback();
    await client.query('ROLLBACK').catch(() => undefined);
    const aborted = controller.signal.aborted;
    const rejection = !aborted && err instanceof ActionRejection ? err : null;
    const message = aborted ? 'Action timed out' : err instanceof Error ? err.message : String(err);
    const status = aborted ? 'aborted' : rejection ? 'rejected' : 'error';
    // The full text including parts is stored (admins see it in the run); the trigger gets
    // what it may see — a non-admin never the remote side's message (ADR 0440).
    const info = aborted ? undefined : schrittFehlerInfo(err);
    await finishRun(runId, status, null, message, info);
    const sicht = fehlerFuer(
      message,
      info,
      (opts.fehlerSicht ?? (opts.isAdmin ? 'admin' : 'anwender')) === 'admin'
    );
    // A failure reaches the trigger even with `quiet` — only a test run stays silent.
    if (opts.dryRun !== true) {
      sendToUser(user, 'action:failed', {
        runId,
        status,
        ...(sicht.error ? { error: sicht.error } : {}),
        ...(sicht.errorInfo ? { errorInfo: sicht.errorInfo } : {}),
        ...(rejection?.field ? { field: rejection.field } : {}),
      });
    }
    if (workflowEvents) {
      emitWorkflowEvent('action:failed', { appId, actionId, runId, status });
    }
    return {
      runId,
      status,
      vars,
      events,
      artifacts,
      error: sicht.error ?? message,
      ...(sicht.errorInfo ? { errorInfo: sicht.errorInfo } : {}),
      ...(rejection?.field ? { field: rejection.field } : {}),
      [LAUF_FEHLER]: { message, ...(info ? { info } : {}) },
    };
  } finally {
    clearTimeout(timeout);
    authored.release();
    client.release();
  }
}

/** The last message of a run to its trigger — level, title, text — or `null`. */
export function laufMeldung(
  notifications: readonly PendingNotification[],
  user: string
): { level: string; title: string; body?: string } | null {
  const eigene = notifications.filter((n) => n.recipient === user);
  const letzte = eigene[eigene.length - 1];
  if (!letzte) return null;
  return {
    level: letzte.level,
    title: letzte.title,
    ...(letzte.body !== undefined ? { body: letzte.body } : {}),
  };
}

function toSseNotification(n: PendingNotification) {
  return {
    id: n.id,
    appId: n.appId,
    level: n.level,
    title: n.title,
    createdAt: n.createdAt,
    ...(n.body !== undefined ? { body: n.body } : {}),
  };
}

async function executeWithRetry(step: ActionStep, ctx: StepContext) {
  const handler = getStepHandler(step.type);
  if (!handler) throw new AppError(500, 'UNKNOWN_STEP', `No handler for step type '${step.type}'`);

  const maxAttempts = step.onError === 'retry' ? (step.retryMax ?? DEFAULT_RETRY_MAX) : 1;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await handler(step, ctx);
    } catch (err) {
      // Repeating a rejection changes nothing (ADR 0387).
      if (err instanceof ActionRejection) throw err;
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 100 * attempt));
      }
    }
  }
  throw lastErr;
}

async function beginRunStep(
  runId: number,
  index: number,
  type: string,
  nodeId: string | null
): Promise<number> {
  const res = await pool.query<{ id: number }>(
    "INSERT INTO app.application_action_run_step (run_id, step_index, step_type, node_id, status, started_at) VALUES ($1, $2, $3, $4, 'pending', NOW()) RETURNING id",
    [runId, index, type, nodeId]
  );
  return res.rows[0]!.id;
}

async function finishRunStep(
  id: number,
  status: string,
  output: unknown,
  error: string | null,
  errorInfo?: SchrittFehlerInfo
): Promise<void> {
  await pool.query(
    'UPDATE app.application_action_run_step SET status = $1, output = $2, error = $3, finished_at = NOW(), error_info = $5 WHERE id = $4',
    [
      status,
      output === null ? null : JSON.stringify(output),
      error,
      id,
      errorInfo ? JSON.stringify(errorInfo) : null,
    ]
  );
}

async function finishRun(
  id: number,
  status: string,
  result: unknown,
  error: string | null,
  errorInfo?: SchrittFehlerInfo
): Promise<void> {
  await pool.query(
    'UPDATE app.application_action_run SET status = $1, result = $2, error = $3, finished_at = NOW(), error_info = $5 WHERE id = $4',
    [
      status,
      result === null ? null : JSON.stringify(result),
      error,
      id,
      errorInfo ? JSON.stringify(errorInfo) : null,
    ]
  );
}
