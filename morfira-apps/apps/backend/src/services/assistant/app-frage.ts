import type { Request } from 'express';
import { buildContextTree } from '../../middleware/auth.js';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { heutigerKalendertag } from '../../mcp/read-tools.js';
import { isAiBudgetExhausted } from '../ai/ai-budget.js';
import { finishAiRun, startAiRun } from '../ai/ai-runs.js';
import type { Bestaetigungsanfrage } from '../ai/bestaetigung.js';
import { runInAiRun } from '../ai/cost-bearer.js';
import { applyAppVariables } from '../app-variables.js';
import { evidenceFrom, type Evidence } from '../heute/lauf-spur.js';
import { runInDatenLauf } from '../records/daten-lauf.js';
import { laufAenderungen } from '../records/lauf-ruecknahme.js';
import { sichtbareSeiten } from '../seitenrecht/sichtbar.js';
import { mitAppZeilensicht } from '../zeilen-sicht.js';
import { anwenderAktionen, type AnwenderAktionen } from './aktionen.js';
import { ASSISTANT_MAX_ITERATIONS, runAssistant, type AssistantResult } from './agent.js';

/**
 * **One question to the user assistant of an app** — the run, without the thread.
 *
 * Two entries ask it: the user assistant's own panel (`POST /api/apps/:appId/assistant/chat`,
 * ADR 0100, runs actions) and the one bar with the scope “this app” (`POST /api/assistent/chat`,
 * proposes — ADR 0604). Both get the same run: the context
 * of the asking person, the actions of the pages they see, an AI run that bundles usage and data
 * changes, the evidence of what was read (ADR 0600). Where the turn is stored is the caller's
 * business — the panel keeps app threads, the bar its own thread.
 */

/**
 * The app the bar names with its scope “this app” — an active app by its short name, from the
 * database, not from the request. Whether the person may open it, the caller checks
 * (`pruefeAppRolle`).
 */
export async function appKontext(roh: unknown): Promise<{ id: number; slug: string } | null> {
  if (typeof roh !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(roh)) return null;
  const { rows } = await pool.query<{ id: number; slug: string }>(
    'SELECT id, slug FROM app.application WHERE slug = $1 AND is_active = true',
    [roh]
  );
  return rows[0] ?? null;
}

export interface AppFrageErgebnis {
  result: Omit<AssistantResult, 'readings'>;
  runId: number | null;
  belege: Evidence[];
  /** Data changes of the run (only when running actions); `null` without any. */
  dataChanges: Awaited<ReturnType<typeof laufAenderungen>>;
  durationMs: number;
  /** The person's last message, raw. */
  frage: string;
}

/**
 * The actions the user assistant can execute for this user (ADR 0253). An error while determining
 * them takes the actions from it, not the reading: a question about numbers should not fail because
 * a page has a broken configuration.
 */
export async function aktionenFuer(appId: number, req: Request): Promise<AnwenderAktionen> {
  try {
    return await anwenderAktionen(appId, req.auth!);
  } catch (err) {
    logger.warn({ err, appId }, 'assistant: Aktionen der Seiten nicht ermittelbar');
    return { ausfuehrbar: [], nurUeberDieSeite: [] };
  }
}

export async function frageAnDieApp(
  req: Request,
  appId: number,
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  opts: {
    /** `vorlegen` in the bar (E45 a); without a value the panel runs actions (ADR 0253). */
    handeln?: 'ausfuehren' | 'vorlegen';
    appSlug?: string;
    params?: Record<string, unknown>;
    flow?: Record<string, unknown>;
  } = {}
): Promise<AppFrageErgebnis> {
  const context = buildContextTree(req, { appId, appName: '' });
  await applyAppVariables(context, appId);
  if (opts.params) Object.assign(context.params, opts.params);
  if (opts.flow) Object.assign(context.flow, opts.flow);
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');

  // Every question is an AI run (ADR 0253): it bundles the usage and — more importantly — every
  // data change of an action, so that “roll back data changes” finds it. Without wording,
  // like every runtime AI (ADR 0176): question and answer stay in the user's thread.
  const aktionen = await aktionenFuer(appId, req);
  const sicht = await sichtbareSeiten(appId, req.auth!);
  const runId = await startAiRun({
    appId,
    username: req.auth!.username,
    kind: 'assistant',
    prompt: '',
    budget: ASSISTANT_MAX_ITERATIONS,
  });
  const confirmations: Bestaetigungsanfrage[] = [];

  // The daily budget (ADR 0102) has been a rule of the AI quota since ADR 0183 — function
  // `assistant`, per cost bearer — and is checked like every rule before **every** model call in
  // `llm-client.ts`. If the quota is already exhausted before the first step, the caller answers
  // with `429 AI_BUDGET_EXHAUSTED`.
  const startedAt = Date.now();
  let result: AssistantResult;
  try {
    result = await runInAiRun(
      runId,
      () =>
        // Who is asking, for the app's row rules (ADR 0627): the bar reaches here without the
        // route's `requireRole`, so the scope is set here — for both entries alike.
        mitAppZeilensicht(appId, req.auth!, () =>
          runInDatenLauf(runId, () =>
            runAssistant(messages, appId, context, sicht, {
              aktionen,
              username: req.auth!.username,
              isAdmin: req.auth!.isAdmin,
              runId,
              humanMessage: lastUser?.content,
              confirmations,
              // A fresh context per action — without the parameters of the page the user is
              // currently on: an action gets only what the assistant explicitly gives it.
              kontext: async () => {
                const k = buildContextTree(req, { appId, appName: '' });
                await applyAppVariables(k, appId);
                return k;
              },
              ...(opts.handeln ? { handeln: opts.handeln } : {}),
              ...(opts.appSlug ? { appSlug: opts.appSlug } : {}),
            })
          )
        ),
      'anwender-assistent'
    );
  } catch (err) {
    await finishAiRun(runId, {
      durationMs: Date.now() - startedAt,
      stopReason: isAiBudgetExhausted(err) ? 'budget_exhausted' : 'error',
      reply: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  const durationMs = Date.now() - startedAt;
  await finishAiRun(runId, {
    iterations: result.iterations,
    stopReason: result.stopReason ?? (result.budgetExhausted ? 'max_tool_calls' : undefined),
    // Only name and outcome — the view or action is in the evidence, the content in the thread.
    toolCalls: result.calls.map((c) => ({
      name: c.name,
      input: { ...(c.view ? { view: c.view } : {}), ...(c.action ? { action: c.action } : {}) },
      ok: !c.error,
      ...(c.error ? { error: c.error } : {}),
    })),
    usage: result.usage,
    durationMs,
  });
  const dataChanges = runId !== null ? await laufAenderungen(runId, undefined, appId) : null;
  // What the question read, as evidence below the answer (ADR 0600, Phase 4) — the same rules as
  // for the personal assistant (every distinct reading, no corrected empty attempt), no rows.
  // Addressed by the run: without one (the run could not be written) there is no evidence.
  const { readings, ...antwort } = result;
  const tag = await heutigerKalendertag();
  const belege =
    runId !== null
      ? evidenceFrom(
          readings.map((r) => ({
            tool: 'apps_query_view',
            args: r.args,
            total: r.total,
            abdruck: r.fingerprint,
            day: tag,
          }))
        )
      : [];
  return {
    result: antwort,
    runId,
    belege,
    dataChanges,
    durationMs,
    frage: lastUser?.content ?? '',
  };
}
