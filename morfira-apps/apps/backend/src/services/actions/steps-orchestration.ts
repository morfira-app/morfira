import { normalizeActionConfig, type ActionConfig } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { executeActionSubgraph } from './graph-executor.js';
import { registerStep } from './registry.js';
import { ohneGegenstelle, schrittFehlerInfo, type SchrittFehlerInfo } from '../schritt-fehler.js';
import type { ForEachStep, InvokeActionStep, TryStep } from './step-types.js';
import type { StepContext, StepResult } from './types.js';

/**
 * Orchestration step handlers: composition on top of the action engine. `invoke_action`/`for_each`/`try`
 * run another action **of the same app** inline on the same run transaction client and
 * variable context (see `graph-executor.ts`) — the action stays atomic. Cycles are detected via the
 * run's call stack (`ctx.invokeStack`) and aborted.
 */

/** Loads the (normalized) graph config of an active sub-action of the same app. */
async function loadSubAction(appId: number, actionId: number): Promise<ActionConfig> {
  const res = await pool.query<{ config: unknown }>(
    'SELECT config FROM app.application_action WHERE id = $1 AND app_id = $2 AND is_active = true',
    [actionId, appId]
  );
  const row = res.rows[0];
  if (!row) throw new Error(`invoke: action ${actionId} not found in app ${appId}`);
  return normalizeActionConfig(row.config);
}

/** Rejects re-entering a sub-action already on the call stack (inline sub-graphs share the stack). */
function guardCycle(ctx: StepContext, actionId: number): void {
  if (ctx.invokeStack.includes(actionId)) {
    throw new Error(`invoke: cycle detected (action ${actionId})`);
  }
}

/**
 * A caught error as it enters the variables (`try`, `for_each … collect`): the neutral text
 * and the parts **without** the remote side (ADR 0440 § 3). The variables go back to the trigger — whoever
 * triggered it; the remote side's message is in the run step of the failed step.
 */
function gefangen(err: unknown): {
  error: string;
  errorInfo?: SchrittFehlerInfo;
  protokoll: NonNullable<StepResult['gefangen']>;
} {
  const info = schrittFehlerInfo(err);
  const message = err instanceof Error ? err.message : String(err);
  return {
    error: message,
    ...(info ? { errorInfo: ohneGegenstelle(info) } : {}),
    // The full parts for the log line (only admins see them, `StepResult.gefangen`).
    protokoll: { message, ...(info ? { info } : {}) },
  };
}

// ── invoke_action ────────────────────────────────────────────────────────────
registerStep<InvokeActionStep>('invoke_action', async (step, ctx) => {
  guardCycle(ctx, step.actionId);
  const config = await loadSubAction(ctx.context.app.APP_ID, step.actionId);
  ctx.invokeStack.push(step.actionId);
  try {
    await executeActionSubgraph(config, ctx);
  } finally {
    ctx.invokeStack.pop();
  }
  // The sub-action writes its results straight into the shared `vars`; resultKey gets a small marker.
  return { output: { invoked: step.actionId } };
});

// ── for_each ─────────────────────────────────────────────────────────────────
registerStep<ForEachStep>('for_each', async (step, ctx) => {
  guardCycle(ctx, step.actionId);
  ctx.context.vars = ctx.vars;
  const rows = ctx.vars[step.sourceKey];
  if (!Array.isArray(rows)) throw new Error(`for_each: vars.${step.sourceKey} is not an array`);
  const config = await loadSubAction(ctx.context.app.APP_ID, step.actionId);

  ctx.invokeStack.push(step.actionId);
  const failed: Array<{ item: unknown; error: string; errorInfo?: SchrittFehlerInfo }> = [];
  let ersterFehler: StepResult['gefangen'];
  try {
    for (const [index, item] of rows.entries()) {
      if (ctx.signal.aborted) throw new Error('for_each: aborted');
      ctx.vars[step.itemVar] = item; // shared scope: itemVar is overwritten each iteration
      ctx.context.vars = ctx.vars;

      if (step.onItemError !== 'collect') {
        await executeActionSubgraph(config, ctx);
        continue;
      }

      // Continuing means in **one** transaction: a SAVEPOINT per row. Without it the
      // transaction would be abort-only after the first error, and the COMMIT at the end would discard
      // everything that succeeded too — "collected" would then be a claim, not a fact (pattern as with `try`).
      const savepoint = `each_sp_${ctx.invokeStack.length}_${index}`;
      const eLen = ctx.events.length;
      const nLen = ctx.notifications.length;
      const aLen = ctx.artifacts.length;
      await ctx.client.query(`SAVEPOINT ${savepoint}`);
      try {
        await executeActionSubgraph(config, ctx);
        await ctx.client.query(`RELEASE SAVEPOINT ${savepoint}`);
      } catch (err) {
        await ctx.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        ctx.events.length = eLen;
        ctx.notifications.length = nLen;
        ctx.artifacts.length = aLen;
        const { protokoll, ...eintrag } = gefangen(err);
        ersterFehler ??= protokoll;
        failed.push({ item, ...eintrag });
      }
    }
  } finally {
    ctx.invokeStack.pop();
  }
  if (step.errorKey) ctx.vars[step.errorKey] = failed;
  // `failed` appears only when collecting — a flow without the new option should see the same
  // output as before.
  return {
    output:
      step.onItemError === 'collect'
        ? { iterations: rows.length, failed: failed.length }
        : { iterations: rows.length },
    // The first failed row is recorded in the log — including the remote side's message for admins.
    ...(ersterFehler ? { gefangen: ersterFehler } : {}),
  };
});

// ── try (error boundary via SAVEPOINT) ─────────────────────────────────────────
registerStep<TryStep>('try', async (step, ctx) => {
  guardCycle(ctx, step.actionId);
  const config = await loadSubAction(ctx.context.app.APP_ID, step.actionId);

  // Snapshot the side-effect collectors so a rolled-back sub-run leaks no events/notifications.
  const eLen = ctx.events.length;
  const nLen = ctx.notifications.length;
  const aLen = ctx.artifacts.length;
  const savepoint = `try_sp_${ctx.invokeStack.length}`;

  await ctx.client.query(`SAVEPOINT ${savepoint}`);
  ctx.invokeStack.push(step.actionId);
  try {
    await executeActionSubgraph(config, ctx);
    await ctx.client.query(`RELEASE SAVEPOINT ${savepoint}`);
    return { output: { ok: true }, branch: 'success' };
  } catch (err) {
    await ctx.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    ctx.events.length = eLen;
    ctx.notifications.length = nLen;
    ctx.artifacts.length = aLen;
    const { error, errorInfo, protokoll } = gefangen(err);
    ctx.vars[step.errorKey] = error;
    return {
      output: { ok: false, error, ...(errorInfo ? { errorInfo } : {}) },
      branch: 'error',
      gefangen: protokoll,
    };
  } finally {
    ctx.invokeStack.pop();
  }
});
