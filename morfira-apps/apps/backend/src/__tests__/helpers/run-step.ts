import type { ActionStep } from '@morfira/zod-schemas';

import { applyResultKey, getStepHandler } from '../../services/actions/registry.js';
import type { StepContext, StepResult } from '../../services/actions/types.js';

/**
 * Runs an action step the way the runners do: call the handler, then store the result under
 * `resultKey` (`applyResultKey`). A test that only calls the handler does not see what ends up in
 * `vars` afterwards — that is exactly how it stayed hidden that seven steps lost their value (2026-10-24).
 */
export async function runStep(step: ActionStep, ctx: StepContext): Promise<StepResult> {
  const handler = getStepHandler(step.type);
  if (!handler) throw new Error(`no handler for step type '${step.type}'`);
  const result = await handler(step, ctx);
  applyResultKey(step, result, ctx.vars);
  return result;
}
