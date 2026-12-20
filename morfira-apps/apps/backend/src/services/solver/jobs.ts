import { createHash, randomBytes } from 'node:crypto';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { logger } from '../../logger.js';
import type { SolverResult } from './run.js';

/**
 * The job register of the solver service (`application_solver_job`, migration 141, ADR 0151).
 *
 * It answers two questions that did not exist before: **who is waiting for what?** (which run hangs
 * on which job) and **what does the callback identify itself with?** The existing wait point (R12)
 * is triggered by a logged-in human; a service has no user. Instead of inventing one
 * for it, every job gets a one-time secret that can continue exactly this one run
 * — and only its fingerprint lies in the database.
 */

export interface SolverJobRow {
  id: number;
  app_id: number;
  model_name: string;
  structure_hash?: string;
  /** Read along only on redemption — for undoing the rows. */
  values?: Record<string, unknown> | null;
  engine: string;
  seed: number;
  time_budget_ms: number;
  run_id: number | null;
  result_key: string | null;
  status: 'queued' | 'running' | 'done' | 'failed' | 'expired';
  callback_used: boolean;
  expires_at: string;
}

/** Margin on the time budget after which the reaper steps in. */
const FRIST_ZUSCHLAG_MS = 60_000;

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export interface CreateJobInput {
  appId: number;
  modelName: string;
  structureHash: string;
  engine: string;
  seed: number;
  timeBudgetMs: number;
  runId?: number | undefined;
  resultKey?: string | undefined;
  /** The runtime values — needed on the callback to build rows from the assignment again. */
  values?: Record<string, unknown> | undefined;
}

/**
 * Creates a job and returns the **plaintext token** exactly once — to the caller,
 * who hands it to the service. After that it exists nowhere any more.
 */
export async function createSolverJob(
  input: CreateJobInput
): Promise<{ job: SolverJobRow; token: string }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + input.timeBudgetMs + FRIST_ZUSCHLAG_MS);

  const res = await pool.query<SolverJobRow>(
    `INSERT INTO app.application_solver_job
       (app_id, model_name, structure_hash, engine, seed, time_budget_ms, run_id, result_key,
        callback_hash, expires_at, values)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id, app_id, model_name, engine, seed, time_budget_ms, run_id, result_key, status,
               callback_used, expires_at`,
    [
      input.appId,
      input.modelName,
      input.structureHash,
      input.engine,
      input.seed,
      input.timeBudgetMs,
      input.runId ?? null,
      input.resultKey ?? null,
      hashToken(token),
      expiresAt.toISOString(),
      input.values === undefined ? null : JSON.stringify(input.values),
    ]
  );
  return { job: res.rows[0]!, token };
}

/**
 * Redeems a callback token against an open job — **atomically**.
 *
 * The condition `callback_used = false` is in the `UPDATE` clause, not in a preceding
 * `SELECT` check: two callbacks arriving at the same time would otherwise both continue
 * the run. Whoever gets zero rows back has lost — and must do nothing.
 */
export async function claimSolverJob(jobId: number, token: string): Promise<SolverJobRow | null> {
  const res = await pool.query<SolverJobRow>(
    `UPDATE app.application_solver_job
        SET callback_used = true
      WHERE id = $1
        AND callback_hash = $2
        AND callback_used = false
        AND status IN ('queued', 'running')
     RETURNING id, app_id, model_name, structure_hash, engine, seed, time_budget_ms, run_id,
               result_key, status, callback_used, expires_at, values`,
    [jobId, hashToken(token)]
  );
  return res.rows[0] ?? null;
}

export async function finishSolverJob(
  jobId: number,
  status: 'done' | 'failed' | 'expired',
  payload: { result?: SolverResult | undefined; error?: string | undefined }
): Promise<void> {
  await pool.query(
    `UPDATE app.application_solver_job
        SET status = $2, result = $3, error = $4, finished_at = NOW()
      WHERE id = $1`,
    [
      jobId,
      status,
      payload.result === undefined ? null : JSON.stringify(payload.result),
      payload.error ?? null,
    ]
  );
}

export async function markSolverJobRunning(jobId: number): Promise<void> {
  await pool.query(
    "UPDATE app.application_solver_job SET status = 'running' WHERE id = $1 AND status = 'queued'",
    [jobId]
  );
}

/**
 * Jobs past their deadline — the ripcord against the service that never answers.
 *
 * Without it a run would stay on `waiting` forever: the workflow would be neither done nor
 * failed, and nobody would notice. A hanging run looks like a quiet system.
 */
export async function expireOverdueSolverJobs(): Promise<SolverJobRow[]> {
  const res = await pool.query<SolverJobRow>(
    `UPDATE app.application_solver_job
        SET status = 'expired', callback_used = true, error = 'time budget exceeded',
            finished_at = NOW()
      WHERE status IN ('queued', 'running') AND expires_at < NOW()
     RETURNING id, app_id, model_name, engine, seed, time_budget_ms, run_id, result_key, status,
               callback_used, expires_at`
  );
  if (res.rows.length > 0) {
    logger.warn({ count: res.rows.length }, 'solver: jobs expired');
  }
  return res.rows;
}

export async function getSolverJob(jobId: number): Promise<SolverJobRow | null> {
  const res = await pool.query<SolverJobRow>(
    `SELECT id, app_id, model_name, engine, seed, time_budget_ms, run_id, result_key, status,
            callback_used, expires_at
       FROM app.application_solver_job WHERE id = $1`,
    [jobId]
  );
  return res.rows[0] ?? null;
}

/** For the operations view and for cancelation by the user. */
export async function listSolverJobs(appId: number, limit = 50): Promise<SolverJobRow[]> {
  const res = await pool.query<SolverJobRow>(
    `SELECT id, app_id, model_name, engine, seed, time_budget_ms, run_id, result_key, status,
            callback_used, expires_at
       FROM app.application_solver_job
      WHERE app_id = $1
      ORDER BY created_at DESC
      LIMIT $2`,
    [appId, limit]
  );
  return res.rows;
}

export function assertOpenJob(job: SolverJobRow | null, jobId: number): SolverJobRow {
  if (!job) {
    // Deliberately the same text for "does not exist", "already redeemed" and "wrong token": whoever
    // guesses should not learn from the answer which of the three cases applies.
    throw new AppError(404, 'NOT_FOUND', `solver job ${jobId} is not open`);
  }
  return job;
}
