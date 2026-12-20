import { createHash } from 'node:crypto';
import { pool } from '../../db/pool.js';
import { config } from '../../config.js';
import { currentRequestId } from '../request-context.js';
import { aktuellerNachweis, runInAiRun } from './cost-bearer.js';
import { isAiBudgetExhausted } from './ai-budget.js';
import { logger } from '../../logger.js';
import type { LlmUsage } from './providers/types.js';
import type { CheckAppZaehlung } from './check-app-zaehlung.js';

/**
 * The run record of an AI turn (ADR 0120, migration 135).
 *
 * **Two calls, not one.** `startAiRun` creates the row before the agent starts running;
 * `finishAiRun` adds what came out of it. That is not cumbersome but the precondition for both
 * things this record is meant to do:
 *
 *  - The **tools know their run ID while they write** — only that way can the action trail in
 *    `audit_log` be linked instead of duplicated.
 *  - A run that **crashes** still leaves a row. That is exactly the interesting one; a log that
 *    only knows successful runs logs the wrong thing.
 *
 * Fault tolerant like any log (audit S-14): a write error must not topple the run it logs. It is
 * counted, not thrown.
 */

let failedWrites = 0;

/** How often writing a run record has failed (operations metric). */
export function aiRunWriteFailures(): number {
  return failedWrites;
}

/** For tests only. */
export function resetAiRunWriteFailures(): void {
  failedWrites = 0;
}

export interface StartAiRunInput {
  appId: number | null;
  username: string;
  /**
   * `builder` (build assistant), `assistant` (user), `skill` (runtime agent), `chat`
   * (`ai-chat`/`ai-summary`/Knowledge), `fill` (AI fill of a table column, ADR 0180) or
   * `council` (council element) or `mcp` (action call of an MCP access, ADR 0254 — without a
   * model, but with a data run so that it can be reverted).
   */
  kind:
    | 'builder'
    | 'assistant'
    | 'skill'
    | 'chat'
    | 'fill'
    | 'council'
    | 'mcp'
    | 'write'
    | 'interview';
  prompt: string;
  /** The step budget of this run (ADR 0119) — without it `iterations` cannot be interpreted. */
  budget: number;
  model?: string | undefined;
  connectionSlug?: string | undefined;
  /** The system prompt the run goes against — only its fingerprint is stored. */
  systemPrompt?: string | undefined;
}

/**
 * A tool call as the log records it (ADR 0127).
 *
 * Until run 25 only `name` and `input` were here — the agent's intention, not its outcome.
 * That made a loop of eight identical `layout_page` calls uninterpretable: whether it got the
 * same error or reported success eight times was recorded nowhere. The diagnosis only succeeded
 * by rebuilding the error case in code. A log is meant to spare exactly that.
 */
export interface AiRunToolCall {
  name: string;
  input: unknown;
  /** Whether the call went through. Missing for runs written before ADR 0127. */
  ok?: boolean;
  /** The error message the agent read — the text it orients itself by. */
  error?: string;
  /** The response, shortened: it answers “what did it get back”, not “what is in it”. */
  result?: string;
  /** How many images went to the model with this result (ADR 0490) — the count, never the image. */
  bilder?: number;
  /**
   * `check_app` only: the findings as a count per rule (ADR 0500, G4d) — `result` is shortened and
   * did not carry them. Capped (`MAX_REGELN` per group).
   */
  befunde?: CheckAppZaehlung;
}

export interface FinishAiRunInput {
  iterations?: number | undefined;
  /** The budget that applied at the end — only if it differs from the start (acceptance round, ADR 0496). */
  budget?: number | undefined;
  stopReason?: string | undefined;
  toolCalls?: AiRunToolCall[] | undefined;
  /** The model actually used — known only after the first turn (finding B22). */
  model?: string | undefined;
  usage?: LlmUsage | undefined;
  durationMs: number;
  reply?: string | undefined;
  checkpointId?: number | undefined;
  conversationId?: number | undefined;
}

/**
 * The fingerprint of the system prompt (ADR 0120, L6).
 *
 * The hash is stored, not the text: the prompt is several kilobytes and the same in every run —
 * storing it per row would be a waste. For the question it is meant to answer
 * (“did this run against the old or the new state?”), comparing two hashes suffices. Together
 * with `suite_version` it is possible to reconstruct which text was behind it.
 */
export function promptFingerprint(systemPrompt: string): string {
  return createHash('sha256').update(systemPrompt).digest('hex').slice(0, 16);
}

// The version the run went against comes from the env seam (`config.suiteVersion`, ADR 0048) —
// not from a `process.env` access of its own. It already stands there for update visibility
// in the admin area and is exactly the information a run record needs.

/**
 * Creates the run and returns its ID — or `null` if the log could not write. The caller then
 * continues without an ID; a run without a log is better than no run.
 */
export async function startAiRun(input: StartAiRunInput): Promise<number | null> {
  try {
    const res = await pool.query<{ id: number }>(
      `INSERT INTO app.ai_run
         (app_id, username, kind, prompt, model, connection_slug, budget, suite_version, prompt_hash,
          request_id, verantwortlich)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id`,
      [
        input.appId,
        input.username,
        input.kind,
        input.prompt.slice(0, 20000),
        input.model ?? null,
        input.connectionSlug ?? null,
        input.budget,
        config.suiteVersion,
        input.systemPrompt ? promptFingerprint(input.systemPrompt) : null,
        currentRequestId() ?? null,
        // Recorded at the start (ADR 0420): who is responsible for the run does not change when
        // the access's person responsible changes later.
        aktuellerNachweis().verantwortlich,
      ]
    );
    return res.rows[0]?.id ?? null;
  } catch (err) {
    failedWrites += 1;
    logger.warn({ err }, 'ai_run: start failed');
    return null;
  }
}

/** Adds the result. Without an ID (the log was not writable) nothing happens. */
export async function finishAiRun(runId: number | null, r: FinishAiRunInput): Promise<void> {
  if (runId == null) return;
  try {
    await pool.query(
      `UPDATE app.ai_run SET
         iterations = $2, stop_reason = $3, tool_calls = $4,
         input_tokens = $5, output_tokens = $6, duration_ms = $7,
         reply = $8, checkpoint_id = $9, conversation_id = $10, finished_at = now(),
         -- Das Modell steht erst nach dem ersten Turn fest; eine ausdrückliche Wahl beim Start
         -- darf es nicht überschreiben (COALESCE nimmt den vorhandenen Wert).
         model = COALESCE(model, $11),
         budget = COALESCE($12, budget)
       WHERE id = $1`,
      [
        runId,
        r.iterations ?? null,
        r.stopReason ?? null,
        JSON.stringify(r.toolCalls ?? []),
        r.usage?.inputTokens ?? null,
        r.usage?.outputTokens ?? null,
        Math.round(r.durationMs),
        r.reply?.slice(0, 20000) ?? null,
        r.checkpointId ?? null,
        r.conversationId ?? null,
        r.model ?? null,
        r.budget ?? null,
      ]
    );
  } catch (err) {
    failedWrites += 1;
    logger.warn({ err }, 'ai_run: finish failed');
  }
}

/**
 * The cost record of the runtime AI (ADR 0176): `/ai/chat`, `/ai/chat/stream`, `/ai/council` and
 * `/ai/agent` called a paid model without anything stating who consumed how much. Now every call
 * creates an `ai_run` row — with user, app, model, tokens, duration, and, in case of an error,
 * its text.
 *
 * **Without wording.** `prompt` stays empty, the response is not stored, of tool calls only the
 * name. This is the same trade-off as with the user assistant (ADR 0102): the full text of all
 * employees' questions would otherwise sit in an admin view — reading along that nobody ordered.
 * For the record “who consumed how much” the numbers suffice.
 */
export async function recordRuntimeAiRun<T>(
  meta: {
    appId: number;
    username: string;
    kind: 'chat' | 'fill' | 'council' | 'skill' | 'write' | 'interview';
    /** Model turns the run needs at most (chat/council: 1). */
    budget: number;
    model?: string | undefined;
  },
  lauf: () => Promise<T>,
  ergebnis: (r: T) => Omit<FinishAiRunInput, 'durationMs' | 'reply'>
): Promise<T> {
  const begonnen = Date.now();
  const runId = await startAiRun({
    appId: meta.appId,
    username: meta.username,
    kind: meta.kind,
    prompt: '',
    budget: meta.budget,
    ...(meta.model ? { model: meta.model } : {}),
  });
  let r: T;
  try {
    // Every model call of the run carries its ID into the usage record (ADR 0180) — the row here
    // is the bracket, counting happens per call in `ai_usage`.
    r = await runInAiRun(runId, lauf);
  } catch (err) {
    // A failed call may still have cost tokens — and it is the one you are looking for.
    // A quota block is not an error of the run but a limit (ADR 0181).
    await finishAiRun(runId, {
      durationMs: Date.now() - begonnen,
      stopReason: isAiBudgetExhausted(err) ? 'budget_exhausted' : 'error',
      reply: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
  await finishAiRun(runId, { ...ergebnis(r), durationMs: Date.now() - begonnen });
  return r;
}

/** Two-valued, deliberately: “mediocre” is no insight from which a change follows. */
export type AiRunRating = 'up' | 'down';

export interface AiRunSummary {
  id: number;
  rating: AiRunRating | null;
  expectation: string | null;
}

/**
 * Record the verdict on a run (ADR 0121).
 *
 * **The access boundary is in the query**, not in a check before it: `WHERE id = $1 AND
 * username = $2` (decision E3 — everyone sees and rates only their own runs). A check before it
 * would be a second place that can be forgotten; a condition in the query cannot.
 *
 * Returns whether a row was hit. `false` means “does not exist **or** belongs to someone
 * else” — the two cases are deliberately not distinguished: whoever searches for other people's
 * runs should not learn from the answer whether they exist.
 */
export async function rateAiRun(
  runId: number,
  username: string,
  rating: AiRunRating,
  expectation?: string
): Promise<boolean> {
  const res = await pool.query(
    `UPDATE app.ai_run SET rating = $3, expectation = $4, rated_at = now()
     WHERE id = $1 AND username = $2`,
    [runId, username, rating, expectation?.slice(0, 4000) ?? null]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * The verdicts on the runs of a conversation thread — so that the panel shows after a reload what
 * has already been rated. Without that, every rating would be invisible after the next page load,
 * and one would rate twice or not at all.
 */
export async function ratingsForConversation(
  conversationId: number,
  username: string
): Promise<AiRunSummary[]> {
  const res = await pool.query<{ id: number; rating: string | null; expectation: string | null }>(
    `SELECT id, rating, expectation FROM app.ai_run
     WHERE conversation_id = $1 AND username = $2
     ORDER BY id`,
    [conversationId, username]
  );
  return res.rows.map((r) => ({
    id: r.id,
    rating: (r.rating as AiRunRating | null) ?? null,
    expectation: r.expectation,
  }));
}

/**
 * A run in the list — without `tool_calls` and `reply`, which carry kilobytes per run.
 */
export interface AiRunListEntry {
  id: number;
  appId: number | null;
  kind: string;
  model: string | null;
  prompt: string;
  iterations: number | null;
  budget: number | null;
  stopReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number | null;
  suiteVersion: string | null;
  rating: AiRunRating | null;
  startedAt: string;
  finishedAt: string | null;
  toolCallCount: number;
  failedCallCount: number;
}

/** A run in full — with tool trace and reply. */
export interface AiRunDetail extends AiRunListEntry {
  promptHash: string | null;
  conversationId: number | null;
  checkpointId: number | null;
  expectation: string | null;
  reply: string | null;
  toolCalls: AiRunToolCall[];
}

/**
 * A user's runs, newest first (ADR 0129).
 *
 * **Why this was missing and why it matters:** for twenty-six runs, every evaluation was done via
 * `psql` — there was no other way to `app.ai_run`. For a person with database access that is
 * cumbersome; for a test bench that evaluates runs automatically, it is a dead end.
 *
 * As with `rateAiRun`, the access boundary is **in the query** (E3: own runs), not in a check
 * before it — a condition in the SQL cannot be forgotten.
 *
 * `prompt` is truncated: the list should show what it was about, not reproduce the task. The full
 * text is in the single retrieval.
 */
export async function listAiRuns(
  username: string,
  opts: { appId?: number | undefined; limit?: number | undefined } = {}
): Promise<AiRunListEntry[]> {
  // A nonsensical value (0, negative) leads to the default, not to the smallest possible
  // answer: whoever sends `limit=0` means “doesn't matter” or made a mistake — a single row would
  // be a misleading answer.
  const gewuenscht = opts.limit != null && opts.limit > 0 ? opts.limit : 25;
  const limit = Math.min(gewuenscht, 200);
  const res = await pool.query(
    `SELECT id, app_id, kind, model, left(prompt, 300) AS prompt, iterations, budget, stop_reason,
            input_tokens, output_tokens, duration_ms, suite_version, rating, started_at, finished_at,
            jsonb_array_length(tool_calls) AS tool_call_count,
            (SELECT count(*) FROM jsonb_array_elements(tool_calls) c WHERE c->>'ok' = 'false')
              AS failed_call_count
       FROM app.ai_run
      WHERE username = $1 AND ($2::int IS NULL OR app_id = $2)
      ORDER BY id DESC
      LIMIT $3`,
    [username, opts.appId ?? null, limit]
  );
  return res.rows.map(zeileZuEintrag);
}

/**
 * A run with everything the log carries. `null` if it does not exist **or** belongs to someone
 * else — as with `rateAiRun`, the two cases are deliberately not distinguished.
 */
export async function getAiRun(runId: number, username: string): Promise<AiRunDetail | null> {
  const res = await pool.query(
    `SELECT id, app_id, kind, model, prompt, iterations, budget, stop_reason, input_tokens,
            output_tokens, duration_ms, suite_version, rating, started_at, finished_at,
            prompt_hash, conversation_id, checkpoint_id, expectation, reply, tool_calls,
            jsonb_array_length(tool_calls) AS tool_call_count,
            (SELECT count(*) FROM jsonb_array_elements(tool_calls) c WHERE c->>'ok' = 'false')
              AS failed_call_count
       FROM app.ai_run WHERE id = $1 AND username = $2`,
    [runId, username]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    ...zeileZuEintrag(r),
    promptHash: (r['prompt_hash'] as string | null) ?? null,
    conversationId: (r['conversation_id'] as number | null) ?? null,
    checkpointId: (r['checkpoint_id'] as number | null) ?? null,
    expectation: (r['expectation'] as string | null) ?? null,
    reply: (r['reply'] as string | null) ?? null,
    toolCalls: (r['tool_calls'] as AiRunToolCall[] | null) ?? [],
  };
}

/** A row into the list shape — the column names of the table stay in one place. */
function zeileZuEintrag(r: Record<string, unknown>): AiRunListEntry {
  const zahl = (k: string): number | null => (r[k] == null ? null : Number(r[k]));
  const datum = (k: string): string | null => {
    const v = r[k];
    return v instanceof Date ? v.toISOString() : ((v as string | null) ?? null);
  };
  return {
    id: Number(r['id']),
    appId: zahl('app_id'),
    kind: String(r['kind']),
    model: (r['model'] as string | null) ?? null,
    prompt: String(r['prompt'] ?? ''),
    iterations: zahl('iterations'),
    budget: zahl('budget'),
    stopReason: (r['stop_reason'] as string | null) ?? null,
    inputTokens: zahl('input_tokens'),
    outputTokens: zahl('output_tokens'),
    durationMs: zahl('duration_ms'),
    suiteVersion: (r['suite_version'] as string | null) ?? null,
    rating: (r['rating'] as AiRunRating | null) ?? null,
    startedAt: datum('started_at') ?? '',
    finishedAt: datum('finished_at'),
    toolCallCount: Number(r['tool_call_count'] ?? 0),
    failedCallCount: Number(r['failed_call_count'] ?? 0),
  };
}

/**
 * Adds the conversation thread (finding B8).
 *
 * `finishAiRun` cannot set it: the thread is stored **after** the run, its ID does not exist yet
 * at that point. Without this second step `conversation_id` stays empty — and then
 * `ratingsForConversation` finds nothing, and the rating is invisible after a reload even though
 * it is in the database.
 */
export async function linkAiRunConversation(
  runId: number | null,
  conversationId: number | null
): Promise<void> {
  if (runId == null || conversationId == null) return;
  try {
    await pool.query(`UPDATE app.ai_run SET conversation_id = $2 WHERE id = $1`, [
      runId,
      conversationId,
    ]);
  } catch (err) {
    failedWrites += 1;
    logger.warn({ err }, 'ai_run: link conversation failed');
  }
}

/**
 * May `username` revert the data changes of this run? One's own run always (ADR 0251);
 * plus every run of an MCP access (ADR 0254) — for it there is no human in the house who would
 * otherwise revert it, and the operator has issued the access. The route is admin-only.
 */
export async function laufZuruecknehmbarFuer(runId: number, username: string): Promise<boolean> {
  const res = await pool.query(
    `SELECT 1 FROM app.ai_run WHERE id = $1 AND (username = $2 OR kind = 'mcp')`,
    [runId, username]
  );
  return res.rows.length > 0;
}

/** An action call of an MCP access, as the administration lists it. */
export interface McpLauf {
  runId: number;
  appId: number | null;
  /** `mcp:<name>#<id>` — the access that triggered it. */
  traeger: string;
  action: string | null;
  ok: boolean | null;
  error: string | null;
  startedAt: string;
}

/** The latest action calls via MCP (ADR 0254), newest first. */
export async function listMcpLaeufe(limit = 50): Promise<McpLauf[]> {
  const res = await pool.query(
    `SELECT id, app_id, username, started_at, tool_calls->0 AS call
       FROM app.ai_run WHERE kind = 'mcp' ORDER BY id DESC LIMIT $1`,
    [limit]
  );
  return res.rows.map((r: Record<string, unknown>) => {
    const call = (r['call'] ?? null) as AiRunToolCall | null;
    const input = (call?.input ?? null) as { action?: unknown } | null;
    return {
      runId: r['id'] as number,
      appId: (r['app_id'] as number | null) ?? null,
      traeger: r['username'] as string,
      action: typeof input?.action === 'string' ? input.action : null,
      ok: typeof call?.ok === 'boolean' ? call.ok : null,
      error: call?.error ?? null,
      startedAt:
        r['started_at'] instanceof Date ? r['started_at'].toISOString() : String(r['started_at']),
    };
  });
}
