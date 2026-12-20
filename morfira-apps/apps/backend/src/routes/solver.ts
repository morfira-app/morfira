import { Router } from 'express';

import { AppError } from '../middleware/error-handler.js';
import { logger } from '../logger.js';
import { assertOpenJob, claimSolverJob, finishSolverJob } from '../services/solver/jobs.js';
import { resumeWorkflowRun } from '../services/workflows/engine.js';
import { resultFromAssignment, type SolverResult } from '../services/solver/run.js';
import { pool } from '../db/pool.js';

/** What a service may report as status — everything else counts as `feasible`. */
const ERLAUBTE_STATUS = ['optimal', 'feasible', 'infeasible', 'timeout'];

/**
 * The callback of the solver service (ADR 0151).
 *
 * **The token IS the proof** — like the inbound webhook, and for the same reason: a service
 * has no session. Unlike there, though, it is bound to **one** job, valid only once
 * and expires. Whoever has it can resume exactly this one run; they cannot start any other,
 * resume a second one, or read anything.
 *
 * Redemption is atomic (`claimSolverJob`): two callbacks arriving at the same time would
 * otherwise both resume the run. Whoever does not win gets the same response as
 * someone with a wrong token — nobody should learn from a 404 which case it was.
 */
export const solverRouter = Router();

interface CallbackBody {
  status?: unknown;
  result?: unknown;
  error?: unknown;
}

solverRouter.post('/jobs/:jobId/result', async (req, res) => {
  const rawId = req.params['jobId'];
  const jobId = Number(Array.isArray(rawId) ? (rawId[0] ?? '') : (rawId ?? ''));
  if (!Number.isInteger(jobId) || jobId <= 0) {
    throw new AppError(400, 'BAD_REQUEST', 'invalid job id');
  }

  const auth = req.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (token === '') throw new AppError(401, 'UNAUTHORIZED', 'missing callback token');

  const job = assertOpenJob(await claimSolverJob(jobId, token), jobId);

  const body = req.body as CallbackBody;
  const ok = body.status === 'done' || body.status === 'ok';
  const error = typeof body.error === 'string' ? body.error : undefined;

  // The service returns an **assignment**, not a finished result: rows, metrics and explanation
  // are produced here, with the same compilation as in the synchronous run. A result from the
  // service thus looks like one from the process — otherwise an engine switch would break every
  // downstream transformation.
  let result: SolverResult | undefined;
  if (ok) {
    const antwort = (body.result ?? {}) as {
      assignment?: unknown;
      status?: unknown;
      durationMs?: unknown;
    };
    const belegung = Array.isArray(antwort.assignment)
      ? antwort.assignment.map((n) => (typeof n === 'number' && Number.isFinite(n) ? n : 0))
      : [];
    const solverStatus = ERLAUBTE_STATUS.includes(String(antwort.status))
      ? (String(antwort.status) as SolverResult['metrics']['status'])
      : 'feasible';
    result = await resultFromAssignment(
      pool,
      job,
      belegung,
      solverStatus,
      typeof antwort.durationMs === 'number' ? antwort.durationMs : 0
    );
  }

  await finishSolverJob(jobId, ok ? 'done' : 'failed', {
    ...(result !== undefined ? { result } : {}),
    ...(error !== undefined ? { error } : {}),
  });

  // The waiting run is resumed — with the result as the output of the paused node.
  // Where it goes in `vars` is determined by the NODE (`resultKey`), not by the service's response:
  // otherwise a manipulated response could overwrite an arbitrary run variable.
  if (job.run_id !== null) {
    const payload: Record<string, unknown> = ok
      ? ((result ?? {}) as Record<string, unknown>)
      : {
          rows: [],
          metrics: { status: 'failed', engine: job.engine, seed: job.seed, jobId },
          explanation: { bottlenecks: [], violated: [] },
          error: error ?? 'solver service reported a failure',
        };
    try {
      await resumeWorkflowRun(job.run_id, 'out', 'solver-service', payload);
    } catch (err) {
      // The job is completed even if the resumption fails (for example because the run has
      // been canceled in the meantime). A second callback would be rejected anyway — therefore
      // the error is logged, not returned to the service.
      logger.warn({ err, jobId, runId: job.run_id }, 'solver: resume after callback failed');
    }
  }

  res.json({ data: { accepted: true } });
});
