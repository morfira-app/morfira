import { collectSolverValues, resolvePriorForChain } from '../solver/values.js';
import { planSolverRun, runStoredSolverModel } from '../solver/run.js';
import { registerStep } from './registry.js';
import type { SolveStep } from './step-types.js';

/**
 * `solve` step of the action engine (ADR 0148).
 *
 * **Only the in-process methods run here.** An action hangs on a click and is supposed to
 * answer, not sleep: in `services/actions/` there is neither `waiting` nor `resume`. Whoever
 * picks `milp` or `cp_sat` therefore gets a sentence pointing to the workflow — instead of
 * a button that hangs for ninety seconds. The rejection comes from `runSolver`, which asks the
 * engine registry.
 */
registerStep<SolveStep>('solve', async (step, ctx) => {
  const values = collectSolverValues(step, ctx.context, ctx.isAdmin);

  // The limit is not caution but a fact: the action engine knows neither
  // `waiting` nor `resume`. A job to the solver service would have nobody here waiting
  // for it — hence the sentence pointing to the workflow, instead of a button that hangs.
  const plan = await planSolverRun(ctx.client, ctx.context.app.APP_ID, step.model, {
    ...(step.engine !== undefined ? { engine: step.engine } : {}),
  });
  if (plan.needsJob) {
    throw new Error(
      `solve: engine '${plan.engine}' runs as a job in the solver service and needs a workflow — ` +
        'an action cannot wait. Choose an in-process engine, or move this step into a workflow.'
    );
  }

  const result = await runStoredSolverModel(
    ctx.client,
    ctx.context.app.APP_ID,
    step.model,
    values,
    {
      ...(step.engine !== undefined ? { engine: step.engine } : {}),
      ...(step.seed !== undefined ? { seed: step.seed } : {}),
      ...(step.timeBudgetMs !== undefined ? { timeBudgetMs: step.timeBudgetMs } : {}),
      ...(step.failOnInvalidValues === false ? { failOnInvalidValues: false } : {}),
      ...(step.onInfeasible === 'explain' ? { explainInfeasible: true } : {}),
      ...(step.inherit
        ? {
            inherit: {
              prior: resolvePriorForChain(step.inherit, ctx.context, ctx.isAdmin),
              mode: step.inherit.mode,
              ...(step.inherit.tolerance !== undefined
                ? { tolerance: step.inherit.tolerance }
                : {}),
            },
          }
        : {}),
    }
  );

  if (result.metrics.status === 'infeasible' && (step.onInfeasible ?? 'abort') === 'abort') {
    // Infeasible is not an error of the system, but almost always one of the data — and a flow that
    // silently continues with an empty solution is worse than an abort with a reason.
    const wo = result.explanation.violated
      .slice(0, 3)
      .map((v) => `${v.constraint} (${v.group})`)
      .join(', ');
    throw new Error(`solve: no feasible solution — violated: ${wo || 'unknown'}`);
  }

  return { output: { status: result.metrics.status, rows: result.rows.length }, value: result };
});
