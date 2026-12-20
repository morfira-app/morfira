import { resolveTokens } from '@morfira/token-resolver';
import { runWasmTransform } from '../skills/sandbox/wasm-runner.js';
import { registerStep } from './registry.js';
import type { WasmTransformStep } from './step-types.js';

/**
 * `wasm_transform` step (Agentic Low Code, stage C / AL5). Runs a **skill-provided**, pure
 * WASM transform (`transform-fn` seam) **sandboxed** on the rows from `${vars.sourceKey}`; the
 * result array lands under `${vars.resultKey}`. Capability gate: the module is loaded only if
 * its skill is active **and** holds the `compute:wasm` grant — otherwise the step fails deterministically
 * (`status:'error'`). This is the engine's docking point for the sandbox; the engine core stays untouched
 * (registry dispatch).
 */
registerStep<WasmTransformStep>('wasm_transform', async (step, ctx) => {
  const rows = ctx.vars[step.sourceKey];
  if (!Array.isArray(rows)) {
    throw new Error(`wasm_transform: vars.${step.sourceKey} is not an array of rows`);
  }

  // Module + capability in one step: load only if the skill is active AND holds compute:wasm.
  const res = await ctx.client.query<{ wasm: string }>(
    `SELECT w.wasm
       FROM app.skill_wasm_fn w
       JOIN app.skill s ON s.id = w.skill_id
       JOIN app.skill_grant g ON g.skill_id = s.id AND g.capability = 'compute:wasm'
      WHERE w.fn_key = $1 AND s.status = 'active'`,
    [step.fn]
  );
  const wasmB64 = res.rows[0]?.wasm;
  if (!wasmB64) {
    throw new Error(
      `wasm_transform: fn '${step.fn}' not found, its skill is inactive, or it lacks the compute:wasm grant`
    );
  }

  const params: Record<string, string> = {};
  for (const [key, raw] of Object.entries(step.params ?? {})) {
    params[key] = resolveTokens(raw, ctx.context, ctx.isAdmin);
  }

  const output = await runWasmTransform(Buffer.from(wasmB64, 'base64'), { rows, params });
  if (!Array.isArray(output)) {
    throw new Error('wasm_transform: the WASM function must return an array of rows');
  }
  return { output };
});
