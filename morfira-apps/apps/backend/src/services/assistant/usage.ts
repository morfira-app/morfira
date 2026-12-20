import { pool } from '../../db/pool.js';
import { audit } from '../audit-service.js';
import type { AssistantToolCall } from './agent.js';
import type { LlmUsage } from '../ai/providers/types.js';

/**
 * Evidence of the user assistant (ADR 0102). The budget also lived here until ADR 0183.
 *
 * This module closes two gaps:
 *
 *  - **L3 — the runtime AI was not audited.** To “What did the assistant show on the 3rd?” there was
 *    no answer. For the duty to provide information that is the most expensive gap, and without a log it
 *    also cannot be clarified whether a disputed number came from a view or was invented.
 *  - **L4 — the limit counted the wrong thing.** `aiChatLimiter` counts **HTTP requests**; behind one
 *    request, however, there are 4–5 model calls and 6–9 tool calls (measured in V4). A limit
 *    that counts requests while the caller freely chooses the work per request is none — the same
 *    lesson as finding S-21 of the MCP review. **Since ADR 0183** the daily budget is a rule of the
 *    AI quota (function `assistant`, per cost bearer, in tokens): counted in `ai_usage`, checked
 *    before every model call in `llm-client.ts` — no counter of its own any more from this log. The
 *    log remains the **evidence** (which views, which questions stayed open); counting happens
 *    only there, so that nothing counts twice.
 *
 * **What is logged is a decision, not a matter of course.** The views read,
 * row counts, consumption and duration are always in the log. The **wording of the
 * question** only if no view was read — that is, exactly for the questions the assistant
 * could not answer. The operator needs these to see which form is missing (L10); the
 * answered questions need only the counter for that. The full wording of all questions would otherwise lie in
 * an admin view — a reading-along that nobody ordered and that touches co-determination
 * (R1). The user themselves keeps their full history in the thread.
 */

/** What is in the log — the shape of the `after` column of the audit entry. */
export interface AssistantAuditRecord {
  /** Only for unanswered questions (see module comment). */
  question?: string;
  answered: boolean;
  views: Array<{ view?: string; rows?: number; total?: number; error?: string }>;
  /** Was the question answered from a page help instead of from data? (ADR 0104) */
  fromHelp?: boolean;
  /**
   * Triggered actions (ADR 0253): name and outcome — executed, pending (consent is outstanding)
   * or rejected. Without parameters: those are in the audit entry of the action itself.
   */
  actions?: Array<{
    action?: string;
    status?: string;
    confirmationRequired?: boolean;
    error?: string;
  }>;
  iterations: number;
  toolCalls: number;
  durationMs: number;
  usage?: LlmUsage;
  conversationId?: number;
}

export const ASSISTANT_AUDIT_ACTION = 'assistant_query';
const ASSISTANT_AUDIT_OBJECT = 'assistant';

/**
 * Writes the evidence of a turn. Failure-tolerant like every audit (the error is counted,
 * audit S-14) — a log must not topple the answer that it logs.
 */
export async function recordAssistantTurn(opts: {
  appId: number;
  username: string;
  question: string;
  calls: AssistantToolCall[];
  iterations: number;
  durationMs: number;
  usage?: LlmUsage;
  conversationId?: number;
  /** The AI run of the question (ADR 0253) — connects the evidence with the data changes. */
  runId?: number | null;
}): Promise<void> {
  const views = opts.calls
    .filter((c) => c.name === 'query_view')
    .map((c) => ({
      ...(c.view ? { view: c.view } : {}),
      ...(c.rows !== undefined ? { rows: c.rows } : {}),
      ...(c.total !== undefined ? { total: c.total } : {}),
      ...(c.error ? { error: c.error } : {}),
    }));
  // A question counts as answered also when the **help** answered it (ADR 0104) — otherwise
  // the wording of every usage question would land in the log although the assistant helped.
  const hilfeTraf = opts.calls.some((c) => c.name === 'search_help' && (c.rows ?? 0) > 0);
  const actions = opts.calls
    .filter((c) => c.name === 'run_action')
    .map((c) => ({
      ...(c.action ? { action: c.action } : {}),
      ...(c.status ? { status: c.status } : {}),
      ...(c.confirmationRequired ? { confirmationRequired: true } : {}),
      ...(c.error ? { error: c.error } : {}),
    }));
  // A task also counts as answered if an action ran or is waiting for consent.
  const answered =
    views.some((v) => !v.error) ||
    hilfeTraf ||
    actions.some((a) => a.status === 'success' || a.confirmationRequired);
  const record: AssistantAuditRecord = {
    ...(answered ? {} : { question: opts.question.slice(0, 500) }),
    answered,
    ...(hilfeTraf ? { fromHelp: true } : {}),
    views,
    ...(actions.length > 0 ? { actions } : {}),
    iterations: opts.iterations,
    toolCalls: opts.calls.length,
    durationMs: opts.durationMs,
    ...(opts.usage ? { usage: opts.usage } : {}),
    ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
  };
  await audit({
    appId: opts.appId,
    username: opts.username,
    ...(opts.runId ? { runId: opts.runId } : {}),
    action: ASSISTANT_AUDIT_ACTION,
    objectType: ASSISTANT_AUDIT_OBJECT,
    ...(opts.conversationId ? { objectId: opts.conversationId } : {}),
    after: record,
  });
}

/** A row of the evaluation: what was asked and what it cost. */
export interface AssistantUsageSummary {
  turns: number;
  answered: number;
  unanswered: number;
  inputTokens: number;
  outputTokens: number;
  avgDurationMs: number;
  /** Which views were read how often — shows what the app really answers. */
  topViews: Array<{ view: string; count: number }>;
  /** The questions without an answer — the backlog signal (L10). */
  unansweredQuestions: Array<{ question: string; username: string; at: string }>;
}

/**
 * Evaluation for the administration. The yield is twofold: the evidence, **and** the answer to
 * “which form is missing?” — every unanswered question is a hint at it.
 */
export async function assistantUsage(appId: number, days = 30): Promise<AssistantUsageSummary> {
  const since = `${Math.max(1, Math.min(365, Math.floor(days)))} days`;
  const { rows } = await pool.query<{
    turns: string;
    answered: string;
    input_tokens: string | null;
    output_tokens: string | null;
    avg_duration: string | null;
  }>(
    `SELECT COUNT(*) AS turns,
            COUNT(*) FILTER (WHERE (after->>'answered')::boolean) AS answered,
            COALESCE(SUM((after->'usage'->>'inputTokens')::int), 0) AS input_tokens,
            COALESCE(SUM((after->'usage'->>'outputTokens')::int), 0) AS output_tokens,
            COALESCE(AVG((after->>'durationMs')::int), 0) AS avg_duration
       FROM app.audit_log
      WHERE app_id = $1 AND action = $2 AND created_at >= now() - $3::interval`,
    [appId, ASSISTANT_AUDIT_ACTION, since]
  );
  const row = rows[0];

  const viewRows = await pool.query<{ view: string; count: string }>(
    `SELECT v->>'view' AS view, COUNT(*) AS count
       FROM app.audit_log, LATERAL jsonb_array_elements(after->'views') AS v
      WHERE app_id = $1 AND action = $2 AND created_at >= now() - $3::interval
        AND v->>'view' IS NOT NULL
      GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
    [appId, ASSISTANT_AUDIT_ACTION, since]
  );

  const openRows = await pool.query<{ question: string; username: string; created_at: Date }>(
    `SELECT after->>'question' AS question, username, created_at
       FROM app.audit_log
      WHERE app_id = $1 AND action = $2 AND created_at >= now() - $3::interval
        AND after->>'question' IS NOT NULL
      ORDER BY created_at DESC LIMIT 50`,
    [appId, ASSISTANT_AUDIT_ACTION, since]
  );

  return {
    turns: Number(row?.turns ?? 0),
    answered: Number(row?.answered ?? 0),
    unanswered: Number(row?.turns ?? 0) - Number(row?.answered ?? 0),
    inputTokens: Number(row?.input_tokens ?? 0),
    outputTokens: Number(row?.output_tokens ?? 0),
    avgDurationMs: Math.round(Number(row?.avg_duration ?? 0)),
    topViews: viewRows.rows.map((r) => ({ view: r.view, count: Number(r.count) })),
    unansweredQuestions: openRows.rows.map((r) => ({
      question: r.question,
      username: r.username,
      at: String(r.created_at),
    })),
  };
}
