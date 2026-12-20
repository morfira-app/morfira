import { maskSecretPaths, redact } from '@morfira/builder-shared';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { fehlerFuer, type SchrittFehlerInfo } from '../schritt-fehler-sicht.js';

/**
 * The **rolling error buffer** (ADR 0144).
 *
 * Of an error in the browser there was **no trace** on the server side. "I'm getting a yellow box"
 * was thereby beyond the reach of admin *and* assistant — both could only rebuild what
 * someone had described. And even the server's 5xx only went to stdout, which nobody reads
 * in production.
 *
 * Three commitments:
 *
 *  - **One table for both worlds.** The question is "what failed last?", not "where did
 *    the code run?". The origin sits beside it as a column.
 *  - **Redacted before it lies.** Not only on reading: what once sits unredacted in the database
 *    is also in every backup.
 *  - **Fault tolerant and counted.** A log must not topple the operation it
 *    logs (like `logAudit`, rule 21e) — but a buffer that has recorded nothing for weeks
 *    looks like a quiet system. Hence `diagnosticWriteFailures()`.
 */

export interface DiagnosticErrorInput {
  source: 'server' | 'client';
  requestId?: string | null;
  username?: string | null;
  appId?: number | null;
  /**
   * Route **pattern** or page slug — never the raw path with query. Secret segments
   * are masked by the buffer itself (ADR 0184), also for a route that the browser reports.
   */
  route?: string | null;
  status?: number | null;
  code?: string | null;
  message: string;
  stackHead?: string | null;
}

export interface DiagnosticErrorRow {
  id: number;
  at: string;
  source: string;
  requestId: string | null;
  username: string | null;
  appId: number | null;
  route: string | null;
  status: number | null;
  code: string | null;
  message: string;
  stackHead: string | null;
}

/** Lengths from which it is truncated — an error buffer is not a place to store prose. */
const MESSAGE_MAX = 2000;
const STACK_MAX = 1000;
const ROUTE_MAX = 200;

let failedWrites = 0;

/** How often a write attempt failed — metric for the operations panel (pattern: audit S-14). */
export function diagnosticWriteFailures(): number {
  return failedWrites;
}

function kappe(text: string | null | undefined, max: number): string | null {
  if (text === null || text === undefined) return null;
  const t = text.trim();
  if (t === '') return null;
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}

export async function recordDiagnosticError(input: DiagnosticErrorInput): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO app.diagnostic_error
         (source, request_id, username, app_id, route, status, code, message, stack_head)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        input.source,
        input.requestId ?? null,
        input.username ?? null,
        input.appId ?? null,
        kappe(input.route ? maskSecretPaths(input.route) : null, ROUTE_MAX),
        input.status ?? null,
        kappe(input.code, 60),
        redact(kappe(input.message, MESSAGE_MAX) ?? '(ohne Meldung)'),
        redact(kappe(input.stackHead, STACK_MAX) ?? '') || null,
      ]
    );
  } catch (err) {
    failedWrites += 1;
    logger.warn({ err }, 'diagnostic_error: write failed');
  }
}

export interface ListDiagnosticErrorsOptions {
  since?: string;
  route?: string;
  source?: 'server' | 'client';
  limit?: number;
}

export async function listDiagnosticErrors(
  opts: ListDiagnosticErrorsOptions = {}
): Promise<DiagnosticErrorRow[]> {
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50) || 50, 1), 200);
  const bedingungen: string[] = [];
  const werte: unknown[] = [];
  if (opts.since) {
    werte.push(opts.since);
    bedingungen.push(`at >= $${werte.length}`);
  }
  if (opts.route) {
    werte.push(`%${opts.route}%`);
    bedingungen.push(`route ILIKE $${werte.length}`);
  }
  if (opts.source) {
    werte.push(opts.source);
    bedingungen.push(`source = $${werte.length}`);
  }
  werte.push(limit);
  const res = await pool.query(
    `SELECT id, at, source, request_id, username, app_id, route, status, code, message, stack_head
       FROM app.diagnostic_error
      ${bedingungen.length > 0 ? `WHERE ${bedingungen.join(' AND ')}` : ''}
      ORDER BY at DESC
      LIMIT $${werte.length}`,
    werte
  );
  return res.rows.map(mapRow);
}

function mapRow(row: Record<string, unknown>): DiagnosticErrorRow {
  return {
    id: row['id'] as number,
    at: String(row['at']),
    source: row['source'] as string,
    requestId: (row['request_id'] as string | null) ?? null,
    username: (row['username'] as string | null) ?? null,
    appId: (row['app_id'] as number | null) ?? null,
    route: (row['route'] as string | null) ?? null,
    status: (row['status'] as number | null) ?? null,
    code: (row['code'] as string | null) ?? null,
    message: row['message'] as string,
    stackHead: (row['stack_head'] as string | null) ?? null,
  };
}

/**
 * **The thread as a query** (ADR 0144): everything the server knows about *one* request.
 *
 * This is the log viewer the target customer needs — not "all rows" but "this request".
 * Four logs, one identifier, one answer; without it the link would remain the time of day.
 */
export interface RequestThread {
  requestId: string;
  errors: DiagnosticErrorRow[];
  actionRuns: Array<Record<string, unknown>>;
  workflowRuns: Array<Record<string, unknown>>;
  events: Array<Record<string, unknown>>;
  aiRuns: Array<Record<string, unknown>>;
}

/**
 * Diagnostics is an output for admins (ADR 0440 § 3): the stored neutral text gets the
 * remote system's message appended, the parts travel along as `errorInfo`.
 */
function mitGegenstelle(row: Record<string, unknown>): Record<string, unknown> {
  const { error_info: info, ...rest } = row;
  return {
    ...rest,
    ...fehlerFuer(
      (row['error'] as string | null) ?? null,
      (info as SchrittFehlerInfo | null) ?? null,
      true
    ),
  };
}

export async function readRequestThread(requestId: string): Promise<RequestThread> {
  const [errors, actionRuns, workflowRuns, events, aiRuns] = await Promise.all([
    pool.query(
      `SELECT id, at, source, request_id, username, app_id, route, status, code, message, stack_head
         FROM app.diagnostic_error WHERE request_id = $1 ORDER BY at ASC LIMIT 50`,
      [requestId]
    ),
    pool.query(
      `SELECT id, action_id, app_id, status, started_by, started_at, finished_at, error, error_info
         FROM app.application_action_run WHERE request_id = $1 ORDER BY started_at ASC LIMIT 50`,
      [requestId]
    ),
    pool.query(
      `SELECT id, workflow_id, status, started_by, started_at, finished_at, error, error_info
         FROM app.workflow_run WHERE request_id = $1 ORDER BY started_at ASC LIMIT 50`,
      [requestId]
    ),
    pool.query(
      `SELECT id, name, app_id, created_at FROM app.application_event
        WHERE request_id = $1 ORDER BY created_at ASC LIMIT 50`,
      [requestId]
    ),
    pool.query(
      // `ai_run` names its times `started_at`/`finished_at` — it has **no** `created_at`
      // (migration 135). The column names of the four logs are not uniform; whoever assumes
      // one here only notices on a real database.
      `SELECT id, app_id, username, kind, model, iterations, stop_reason, duration_ms,
              started_at, finished_at
         FROM app.ai_run WHERE request_id = $1 ORDER BY started_at ASC LIMIT 50`,
      [requestId]
    ),
  ]);

  return {
    requestId,
    errors: errors.rows.map(mapRow),
    actionRuns: actionRuns.rows.map(mitGegenstelle),
    workflowRuns: workflowRuns.rows.map(mitGegenstelle),
    events: events.rows,
    aiRuns: aiRuns.rows,
  };
}
