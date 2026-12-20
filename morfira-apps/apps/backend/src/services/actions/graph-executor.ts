import type { ActionConfig, ActionStep } from '@morfira/zod-schemas';
import { walkGraph } from '../graph-run.js';
import { applyResultKey, getStepHandler } from './registry.js';
import type { StepContext } from './types.js';

/**
 * Runs an action graph **inline** on an existing StepContext: the same transaction
 * (`ctx.client`), the same variables and collectors (events/notifications/artifacts) as the surrounding
 * run. Shared by the orchestration steps `invoke_action`/`for_each`/`try`, so that the
 * single-transaction atomicity of the action (ADR 0013) is preserved — no second `runAction`.
 *
 * Deliberately **without** per-step bookkeeping in `application_action_run_step` (only the top-level run
 * logs steps, like the `macro` step) and **without** per-step `onError`/retry — errors in the
 * sub-graph propagate; the `try` step catches them via a SAVEPOINT. `condition`/`switch`
 * branch as at top level via the edge handles.
 */
export async function executeActionSubgraph(config: ActionConfig, ctx: StepContext): Promise<void> {
  await walkGraph(config, async (node) => {
    const step = node as unknown as ActionStep;
    const handler = getStepHandler(step.type);
    if (!handler) throw new Error(`subgraph: no handler for step type '${step.type}'`);
    ctx.context.vars = ctx.vars; // keep `${vars.*}` current before each step
    const result = await handler(step, ctx);
    applyResultKey(step, result, ctx.vars);
    return result.branch ? { branch: result.branch } : {};
  });
}
