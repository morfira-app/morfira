import { assertPluginUrl } from '../actions/url-guard.js';
import { guardedFetch, readBodyText } from '../http-fetch.js';
import { getInstanceSetting } from '../instance-settings.js';
import { resolveSecret } from '../secrets/index.js';
import { AppError } from '../../middleware/error-handler.js';
import { logger } from '../../logger.js';

/**
 * The wire to the solver service (ADR 0151).
 *
 * **Why an instance setting and not a skill:** the `remote-step` seam (AL6) is built for
 * *skill-delivered* steps — a bundle that an operator installs and activates.
 * The solver service is something else: a part of the deployment, like the database. Disguising it as a
 * skill would mean maintaining a manifest, a grant and a step key for a container that
 * control nothing.
 *
 * **The security boundary stays the same:** `assertPluginUrl` (no foreign scheme, no
 * metadata range) and a token from the secret store — never in plaintext in the setting.
 *
 * **The call is a trigger, not an answer.** The service confirms acceptance and computes
 * afterwards; the result comes via the callback. That is why the time limit here is short: it measures whether
 * the service is *reachable*, not how long it computes.
 *
 * **What is sent is the compiled instance — not structure and values.** The first
 * draft wanted to send both; then the service would have had to interpret the model language a **second time**
 * (span index sets, form groups, resolve weights). Two
 * implementations of the same semantics are guaranteed to drift apart, and the comparison of two
 * engines on the same task — the reason for several methods — would be worthless. So the
 * service stays **dumb and generic**: it gets variables, linear groups and an objective vector and
 * returns an assignment. It knows nothing about models, parameters or constraint shapes.
 */

export const SOLVER_URL_KEY = 'solver.service_url';
export const SOLVER_TOKEN_KEY = 'solver.service_token_ref';

/** Only the acceptance is awaited — not the run. */
const ANNAHME_TIMEOUT_MS = 10_000;

export interface SolverDispatchInput {
  jobId: number;
  token: string;
  callbackUrl: string;
  /** The compiled instance — variables, linear groups, objective direction. */
  instance: SolverWireInstance;
  engine: string;
  seed: number;
  timeBudgetMs: number;
}

/** What the service gets to see: pure numbers, no model language. */
export interface SolverWireInstance {
  direction: 'max' | 'min';
  vars: Array<{
    kind: 'binary' | 'integer' | 'continuous';
    min: number;
    max: number;
    cost: number;
  }>;
  constraints: Array<{
    name: string;
    groups: Array<{
      entries: Array<{ v: number; w: number }>;
      op: 'le' | 'ge' | 'eq';
      rhs: number;
    }>;
  }>;
}

export async function solverServiceUrl(): Promise<string | null> {
  const url = await getInstanceSetting(SOLVER_URL_KEY);
  return url && url.trim() !== '' ? url.trim() : null;
}

/**
 * Triggers a run. Throws if the service is not reachable — then the job is
 * **not** on its way, and the step must not go into the waiting state: a run that waits for
 * an answer that never comes is worse than an error.
 */
export async function dispatchToSolverService(input: SolverDispatchInput): Promise<void> {
  const url = await solverServiceUrl();
  if (!url) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `no solver service configured — set the instance setting '${SOLVER_URL_KEY}' or choose an in-process engine`
    );
  }
  await assertPluginUrl(url, { resolveDns: true });

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const tokenRef = await getInstanceSetting(SOLVER_TOKEN_KEY);
  const secret = await resolveSecret(tokenRef, {});
  if (secret) headers['authorization'] = `Bearer ${secret}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANNAHME_TIMEOUT_MS);
  try {
    // Internal service (ADR 0170): a redirect is not followed — the job carries the
    // callback secret and belongs at exactly the configured address.
    const { response: res, url: solveUrl } = await guardedFetch(
      `${url.replace(/\/+$/, '')}/solve`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jobId: input.jobId,
          callbackUrl: input.callbackUrl,
          callbackToken: input.token,
          engine: input.engine,
          seed: input.seed,
          timeBudgetMs: input.timeBudgetMs,
          instance: input.instance,
        }),
        signal: controller.signal,
      },
      { kind: 'internal', label: 'solver service' }
    );
    if (!res.ok) {
      const text = await readBodyText(res, solveUrl, 64 * 1024).catch(() => '');
      throw new AppError(
        502,
        'SOLVER_SERVICE_ERROR',
        `solver service rejected the job (HTTP ${res.status}) ${text.slice(0, 200)}`
      );
    }
    await res.body?.cancel(); // the acceptance confirmation carries nothing that would be needed here
    logger.info({ jobId: input.jobId, engine: input.engine }, 'solver: job dispatched');
  } catch (err) {
    if (controller.signal.aborted) {
      throw new AppError(
        504,
        'SOLVER_SERVICE_ERROR',
        'solver service did not accept the job in time'
      );
    }
    throw err instanceof AppError
      ? err
      : new AppError(502, 'SOLVER_SERVICE_ERROR', `solver service unreachable: ${String(err)}`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The address at which the service calls back.
 *
 * The default is the network alias from the Compose file (`backend:3001` in `apps-net`) — the service runs in the
 * same network, not on the internet. A public URL would be wrong here: the callback should not
 * have to reach the instance from outside, and it carries a secret.
 */
export const SOLVER_CALLBACK_KEY = 'solver.callback_base';

export async function solverCallbackBase(): Promise<string> {
  const configured = await getInstanceSetting(SOLVER_CALLBACK_KEY);
  return (configured && configured.trim() !== '' ? configured : 'http://backend:3001').replace(
    /\/+$/,
    ''
  );
}
