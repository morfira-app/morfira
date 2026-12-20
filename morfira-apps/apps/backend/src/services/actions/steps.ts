import {
  resolveSqlTokens,
  resolveStructuredTokenValue,
  resolveTokens,
} from '@morfira/token-resolver';
import { sqlTouchesAllRows } from '@morfira/zod-schemas';
import { assertReadOnly, queryConnector } from '../connectors/index.js';
import { evaluateCondition } from '../conditions.js';
import type {
  AggregateStep,
  ConditionStep,
  DelayStep,
  EmitEventStep,
  LogStep,
  NotifyStep,
  QueryStep,
  RejectStep,
  SetVariableStep,
  SwitchStep,
  TransformStep,
  ValidateStep,
  WriteStep,
} from './step-types.js';
import { registerStep } from './registry.js';
import { ActionRejection } from './rejection.js';
import {
  aggregateRows,
  applyTransform,
  filterWerteAufloesen,
  rowsFromVars,
  type Row,
} from './transform-ops.js';
import { readVarPath } from '../var-path.js';
import { validateRows } from './validate-ops.js';
import type { StepContext } from './types.js';
import { runAuthoredSql } from './authored-session.js';

/** Resolve action vars into the token tree before every step so `${vars.*}` is current. */
function syncVars(ctx: StepContext): void {
  ctx.context.vars = ctx.vars;
}

/**
 * A declared parameter that the caller omits is `NULL` in the SQL (ADR 0565) — otherwise
 * `${params.x}` would stay raw, and the statement would fail with a syntax error (spike V8: two of
 * nine actions that the test run nevertheless reported as a success).
 */
function vertragNull(ctx: StepContext): (path: string) => boolean {
  const vertrag = ctx.vertragsParameter;
  return (path) =>
    vertrag !== undefined &&
    path.startsWith('params.') &&
    vertrag.has(path.slice('params.'.length));
}

registerStep<QueryStep>('query', async (step, ctx) => {
  syncVars(ctx);
  const { text, values } = resolveSqlTokens(step.query, ctx.context, ctx.isAdmin, {
    nullBinden: vertragNull(ctx),
  });
  // An external connector reads outside the run transaction (different DB). Without one the query
  // runs as the app's write role in its own connection (ADR 0218) — it sees earlier authored steps,
  // not the uncommitted writes of platform steps; without per-app roles on the run's client.
  // ADR 0204: `query` reads — locally too. A READ-ONLY transaction is not possible here (the step
  // shares the run's write transaction), so at least the same check as every other
  // read query. Until then any SQL ran unchecked, also in the test run of the build agent, which skips `write`
  // but executes `query`. Writing belongs in `write`.
  assertReadOnly(text);
  if (step.connectorId) {
    const rows = await queryConnector(ctx.context.app.APP_ID, step.connectorId, text, values);
    return { output: rows };
  }
  // As the app's write role (ADR 0218): only its schema plus grants.
  const result = await runAuthoredSql(ctx, text, values);
  return { output: result.rows };
});

registerStep<WriteStep>('write', async (step, ctx) => {
  syncVars(ctx);
  const { text, values } = resolveSqlTokens(step.query, ctx.context, ctx.isAdmin, {
    nullBinden: vertragNull(ctx),
  });
  // ADR 0220: UPDATE/DELETE without WHERE and TRUNCATE hit every row — only explicitly confirmed.
  // Also in a test run: whoever builds such an action should learn it before the first real run.
  if (sqlTouchesAllRows(text) && step.allRows !== true) {
    throw new Error(
      'This write step changes or deletes ALL rows (UPDATE/DELETE without WHERE, TRUNCATE) — confirm it explicitly (allRows) or add a condition'
    );
  }
  // Test run with effect (ADR 0566): write — the run is rolled back anyway.
  if (ctx.dryRun && !ctx.vorschau) return { output: { would: 'write', sql: text, values } };
  const result = await runAuthoredSql(ctx, text, values);
  return { output: result.rowCount ?? 0 };
});

registerStep<ConditionStep>('condition', async (step, ctx) => {
  syncVars(ctx);
  const left = resolveTokens(step.left, ctx.context, ctx.isAdmin);
  const right = step.right !== undefined ? resolveTokens(step.right, ctx.context, ctx.isAdmin) : '';
  const met = evaluateCondition(left, step.operator, right);
  // The engine follows the matching outgoing edge (true/false handle); a handle without an edge
  // ends that branch — so a missing `false` edge reproduces the old `onFalse: stop` behaviour.
  // The log shows WHAT was compared, not just the result: on the "Books" page it showed only
  // `false` there — that an empty path stood on the left was visible only with the source code next to it.
  return { output: { met, left, operator: step.operator, right }, branch: met ? 'true' : 'false' };
});

registerStep<SetVariableStep>('set_variable', async (step, ctx) => {
  syncVars(ctx);
  // A whole record or list travels as such (ADR 0620); everything else is text. Takes over a
  // value: a missing leaf of an existing variable is empty, not `${…}` text.
  const value =
    resolveStructuredTokenValue(step.value, ctx.context, ctx.isAdmin) ??
    resolveTokens(step.value, ctx.context, ctx.isAdmin, { fehlendesBlattLeer: true });
  ctx.vars[step.key] = value;
  return { output: value };
});

registerStep<TransformStep>('transform', async (step, ctx) => {
  // Pure in-memory reshape of a prior step's rows — no DB roundtrip. Output → vars[resultKey].
  syncVars(ctx);
  const rows = readRows(ctx, step.sourceKey);
  const operations = filterWerteAufloesen(step.operations, (t) =>
    resolveTokens(t, ctx.context, ctx.isAdmin)
  );
  // The lookup access for `join` comes in as a function — the transformations stay pure.
  return { output: applyTransform(rows, operations, (key) => readVarPath(ctx.vars, key)) };
});

registerStep<AggregateStep>('aggregate', async (step, ctx) => {
  const rows = readRows(ctx, step.sourceKey);
  return { output: aggregateRows(rows, step.operations, step.groupBy) };
});

registerStep<SwitchStep>('switch', async (step, ctx) => {
  syncVars(ctx);
  const value = resolveTokens(step.field, ctx.context, ctx.isAdmin);
  const matched = step.cases.find((c) => c.value === value);
  const handle = matched?.handle ?? step.defaultHandle;
  // The engine follows the outgoing edge whose sourceHandle equals the chosen case handle.
  return { output: { value, handle }, branch: handle };
});

registerStep<ValidateStep>('validate', async (step, ctx) => {
  // Pure declarative validation of a prior step's rows → errors array under vars[resultKey].
  const rows = readRows(ctx, step.sourceKey);
  return { output: validateRows(rows, step.rules) };
});

registerStep<EmitEventStep>('emit_event', async (step, ctx) => {
  const event = {
    eventName: step.eventName,
    ...(step.payload !== undefined ? { payload: step.payload } : {}),
    ...(step.broadcast ? { broadcast: true } : {}),
  };
  ctx.events.push(event);
  return { output: event };
});

registerStep<DelayStep>('delay', async (step, ctx) => {
  await abortableDelay(step.ms, ctx.signal);
  return {};
});

registerStep<LogStep>('log', async (step, ctx) => {
  // Diagnostic helper: resolve the message and write one server-log line (no DB effect, dry-run safe).
  syncVars(ctx);
  const message = resolveTokens(step.message, ctx.context, ctx.isAdmin);
  if (step.level === 'error') console.error(`[action] ${message}`);
  else console.warn(`[action:${step.level}] ${message}`);
  return { output: { message, level: step.level } };
});

// Business rejection (ADR 0387): rolls back, ends the run with `rejected` and the message. Also
// in a test run — it is meant to show that the rule takes effect.
registerStep<RejectStep>('reject', (step, ctx) => {
  syncVars(ctx);
  const message = resolveTokens(step.message, ctx.context, ctx.isAdmin);
  const field = step.field ? resolveTokens(step.field, ctx.context, ctx.isAdmin) : undefined;
  return Promise.reject(new ActionRejection(message, field));
});

registerStep<NotifyStep>('notify', async (step, ctx) => {
  syncVars(ctx);
  const recipient = step.recipient
    ? resolveTokens(step.recipient, ctx.context, ctx.isAdmin)
    : String(ctx.context.user.USERNAME);
  const title = resolveTokens(step.title, ctx.context, ctx.isAdmin);
  const body = step.body ? resolveTokens(step.body, ctx.context, ctx.isAdmin) : undefined;
  const appId = ctx.context.app.APP_ID;

  if (ctx.dryRun)
    return {
      output: { would: 'notify', recipient, title, ...(body !== undefined ? { body } : {}) },
    };

  // Insert on the run's transaction client: a notification persists (and is pushed) only if
  // the action commits. The SSE push happens post-commit, driven by this collector.
  const res = await ctx.client.query<{ id: number; created_at: Date }>(
    `INSERT INTO app.application_notification (app_id, recipient, level, title, body)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
    [appId, recipient, step.level, title, body ?? null]
  );
  const row = res.rows[0]!;
  ctx.notifications.push({
    id: row.id,
    appId,
    recipient,
    level: step.level,
    title,
    createdAt: new Date(row.created_at).toISOString(),
    ...(body !== undefined ? { body } : {}),
  });
  return { output: { notificationId: row.id } };
});

/** Read rows of a previous step (array **or** single object, dot paths allowed). */
function readRows(ctx: StepContext, sourceKey: string): Row[] {
  return rowsFromVars(ctx.vars, sourceKey, 'transform');
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
