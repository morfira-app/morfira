import { logger } from '../../logger.js';
import { alsBetrieb } from '../betrieb-nachweis.js';
import { expireOverdueSolverJobs } from './jobs.js';
import { resumeWorkflowRun } from '../workflows/engine.js';

/**
 * The ripcord against the service that never answers (ADR 0151).
 *
 * Without it a run would stay on `waiting` forever: neither done nor failed, and nobody
 * would notice. **A hanging run looks like a quiet system** — the same trap that
 * audit finding S-14 describes for the silent audit log.
 *
 * The watchdog sets expired jobs to `expired` and **continues the waiting run** — with a
 * result that names the reason. A flow can react to it (`metrics.status === 'expired'`)
 * instead of ending in a state it does not know.
 */

const INTERVALL_MS = 60_000;
let timer: ReturnType<typeof setInterval> | null = null;

export async function reapOverdueSolverJobs(): Promise<number> {
  const abgelaufen = await expireOverdueSolverJobs();

  for (const job of abgelaufen) {
    if (job.run_id === null) continue;
    try {
      await resumeWorkflowRun(job.run_id, 'out', 'solver-reaper', {
        rows: [],
        metrics: {
          status: 'expired',
          engine: job.engine,
          seed: job.seed,
          jobId: job.id,
          durationMs: job.time_budget_ms,
        },
        explanation: { bottlenecks: [], violated: [] },
        error: 'the solver service did not answer within the time budget',
      });
    } catch (err) {
      // The run may have been canceled in the meantime — then there is nothing left to continue.
      logger.warn({ err, jobId: job.id, runId: job.run_id }, 'solver: expiring resume failed');
    }
  }
  return abgelaufen.length;
}

export function initSolverReaper(): void {
  if (timer) return;
  timer = setInterval(() => {
    void alsBetrieb('solver', reapOverdueSolverJobs).catch((err: unknown) => {
      logger.warn({ err }, 'solver: reaper run failed');
    });
  }, INTERVALL_MS);
  // The watchdog must not keep the process from exiting.
  timer.unref?.();
}

export function stopSolverReaper(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
