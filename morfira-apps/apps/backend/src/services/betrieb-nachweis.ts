import { runWithCostBearer } from './ai/cost-bearer.js';
import { betreiber } from './instance-settings.js';

/**
 * A schedule job runs in the name of the **operation** (ADR 0420): it
 * pays as `system:<job>`, executed by the system, and the operator of the instance vouches for it —
 * backup, retention and deadlines follow rules that an admin has set up. Before, no
 * schedule job set a context (spike V5); its evidence stood without a human and its
 * model calls were paid by `unbekannt`.
 *
 * If no operator is named, the job runs anyway — the evidence then counts a gap that the
 * operations check “Wer für Änderungen einsteht” (who vouches for changes) reports.
 */
export async function alsBetrieb<T>(job: string, fn: () => Promise<T>): Promise<T> {
  const verantwortlich = await betreiber();
  return runWithCostBearer({ bearer: `system:${job}`, verantwortlich, ausfuehrend: 'system' }, fn);
}
