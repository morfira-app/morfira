import { resolveTokens } from '@morfira/token-resolver';
import { callRemoteStep } from '../pluggable-steps.js';
import { registerStep } from './registry.js';
import type { RemoteCallStep } from './step-types.js';

/**
 * `remote_call` step (Agentic Low Code, stage C / AL6). Delegates to a **skill-provided**
 * out-of-process step (`remote-step` seam) whose logic runs in a service of its own. The backend
 * POSTs `{ step, input, params }` to the declared `service_url` and passes the response
 * (`output`) on under `${vars.resultKey}`.
 *
 * **Security boundary = process boundary:** a crashing/slow service only degrades the step
 * (`status:'error'` via timeout/error), never takes down the backend. Guarantees at the adapter:
 *  - **Capability:** the module is called only if its skill is active **and** holds a
 *    `net:plugin:<host>` grant that matches the (manifest-fixed, not token-injectable) service URL.
 *  - **SSRF:** `assertPluginUrl` blocks anything that is not http(s) + the link-local/metadata range; the
 *    capability allowlist is the actual target restriction.
 *  - **Auth:** optional bearer token via the secrets seam (`resolveSecret`) — plaintext never travels into the manifest.
 */

registerStep<RemoteCallStep>('remote_call', async (step, ctx) => {
  if (ctx.dryRun) {
    return { output: { would: 'remote_call', step: step.step } };
  }
  const params: Record<string, string> = {};
  for (const [key, raw] of Object.entries(step.params ?? {})) {
    params[key] = resolveTokens(raw, ctx.context, ctx.isAdmin);
  }
  // The call itself lives in `services/pluggable-steps.ts` — the workflow step uses the same place,
  // so that the out-of-process landing pad is not reachable from actions alone.
  const output = await callRemoteStep({
    client: ctx.client,
    stepKey: step.step,
    input: step.sourceKey ? (ctx.vars[step.sourceKey] ?? null) : null,
    params,
    appId: ctx.context.app?.APP_ID,
    signal: ctx.signal,
  });
  return { output };
});
