import {
  resolveSqlTokens,
  resolveStructuredTokenValue,
  resolveTokens,
} from '@morfira/token-resolver';
import { kiVermerkFuerWorkflow, mitKiVermerk } from '../ai/ki-vermerk.js';
import { pool, queryReadOnly } from '../../db/pool.js';
import { evaluateCondition } from '../conditions.js';
import { buildSystemContextTree } from '../context.js';
import { LAUF_FEHLER, runAction, type ActionRunResult } from '../actions/engine.js';
import {
  mitTeilen,
  errorForVariables,
  schrittFehlerInfo,
  type SchrittFehlerInfo,
} from '../schritt-fehler.js';
import {
  applyTransform,
  aggregateRows,
  filterWerteAufloesen,
  rowsFromVars,
  type Row,
} from '../actions/transform-ops.js';
import { validateRows } from '../actions/validate-ops.js';
import {
  parseSourceFromValue,
  parseSourceToRows,
  readVarPath,
  seedRecordsToRows,
  type ParseSource,
} from '../file-parsers/parse-source.js';
import { extractHtmlRows } from '../actions/html-extract.js';
import { assertReadOnly, queryConnector } from '../connectors/index.js';
import {
  assertUnique,
  deleteRecord,
  loadCollectionSchema,
  upsertRecord,
} from '../records/record-store.js';
import { validateAndCoerce } from '../records/record-schema.js';
import { renderReport } from '../report-service.js';
import { runTransfer } from '../db-transfer.js';
import { HTTP_RETRY_WAIT_BUDGET_MS, runHttpStep } from '../http-step.js';
import { runConnectorCall } from '../connector-call.js';
import { callRemoteStep, runStoredJsTransform } from '../pluggable-steps.js';
import { planSolverRun, runFromPlan, startSolverJob } from '../solver/run.js';
import { collectSolverValues, resolvePriorForChain } from '../solver/values.js';
import { emailBodyEncoding, sendEmail } from '../email.js';
import { resolveEmailAttachments } from '../email-attachments.js';
import { fileFromVars } from '../file-envelope.js';
import { createEInvoice } from '../e-invoice/index.js';
import { invoiceDataFromVars } from '../e-invoice/source.js';
import { receiveEInvoice } from '../e-invoice/receive.js';
import { receiveSummary } from '../actions/steps-e-invoice.js';
import { classifyRows, extractRows, summarizeRows } from '../ai/data-enrich.js';
import { antwortIn, spracheAusKontext } from '../ai/antwort-sprache.js';
import { extractDocumentFields, extractDocumentText } from '../ai/document-extract.js';
import { councilResultSchema } from '@morfira/zod-schemas';
import { createChatMessage } from '../ai/llm-client.js';
import { starteAgent } from '../ai/core-agenten.js';
import { currentCostBearer, UNKNOWN_BEARER } from '../ai/cost-bearer.js';
import {
  loadResourceBytes,
  storeGeneratedResource,
  type ResourceBytes,
} from '../resource-storage.js';
import { sendToUser } from '../sse-manager.js';
import { startWorkflow } from './engine.js';
import { runWithConcurrency } from './parallel-run.js';
import { withDatabaseParts } from '../database-error.js';
import { registerWorkflowStep } from './registry.js';
import type {
  InvokeActionStep,
  WorkflowAggregateStep,
  WorkflowAiClassifyStep,
  WorkflowAiCompletionStep,
  WorkflowAiConditionStep,
  WorkflowCouncilStep,
  WorkflowAgentStep,
  WorkflowAiExtractStep,
  WorkflowAiSummarizeStep,
  WorkflowAiVisionExtractStep,
  WorkflowApprovalStep,
  WorkflowConditionStep,
  WorkflowDelayStep,
  WorkflowDeleteRecordStep,
  WorkflowDbTransferStep,
  WorkflowEmitEventStep,
  WorkflowForEachStep,
  WorkflowHtmlExtractStep,
  WorkflowHttpRequestStep,
  WorkflowConnectorCallStep,
  WorkflowInvokeWorkflowStep,
  WorkflowJsTransformStep,
  WorkflowSolveStep,
  WorkflowLoadResourceStep,
  WorkflowLogStep,
  WorkflowSetSubjectStep,
  WorkflowNotifyStep,
  WorkflowOcrExtractStep,
  WorkflowParallelStep,
  WorkflowParseFileStep,
  WorkflowQueryStep,
  WorkflowRemoteCallStep,
  WorkflowRenderReportStep,
  WorkflowSaveResourceStep,
  WorkflowEInvoiceStep,
  WorkflowEInvoiceReadStep,
  WorkflowSendEmailStep,
  WorkflowSetVariableStep,
  WorkflowStopStep,
  WorkflowSwitchStep,
  WorkflowTransformStep,
  WorkflowUpsertRecordStep,
  WorkflowUserInteractionStep,
  WorkflowValidateStep,
} from './step-types.js';
import type { WorkflowStepContext } from './types.js';
import { verlangeGanzeAntwort } from '../ai/ausgabegrenze.js';

function syncVars(ctx: WorkflowStepContext): void {
  ctx.context.vars = ctx.vars;
}

/** Read rows of a previous step (array **or** single object, dot paths allowed). */
function readRows(ctx: WorkflowStepContext, sourceKey: string): Row[] {
  return rowsFromVars(ctx.vars, sourceKey, 'workflow step');
}

/** Build an admin system context scoped to a target app (cross-app steps run app-scoped). */
function appContext(appId: number, ctx: WorkflowStepContext) {
  const context = buildSystemContextTree({ appId, username: ctx.username, isAdmin: true });
  context.vars = ctx.vars;
  return context;
}

/**
 * The error of a called action, passed on to the workflow engine: the **stored**
 * neutral text with the full parts (ADR 0440 § 3) — not the text the trigger would get. So an
 * admin sees the remote end's message in the workflow run too, and no `Error(result.error)`
 * loses the kind. Without parts (rejection, time limit) it stays with the run's text.
 */
function aktionsFehler(result: ActionRunResult, fallback: string): Error {
  const roh = result[LAUF_FEHLER];
  return mitTeilen(roh?.message ?? result.error ?? fallback, roh?.info);
}

registerWorkflowStep<InvokeActionStep>('invoke_action', async (step, ctx) => {
  // Each invoked action runs in its own transaction (its own engine). Workflow-invoked actions
  // run as admin (workflows are admin-orchestrated) and suppress workflow events to avoid implicit
  // cascades — explicit chaining is done via the `emit_event` step.
  const context = buildSystemContextTree({
    appId: step.targetAppId,
    username: ctx.username,
    isAdmin: true,
  });
  context.vars = { ...ctx.vars };

  const result = await runAction(step.targetAppId, step.actionId, {
    context,
    isAdmin: true,
    username: ctx.username,
    input: { vars: ctx.vars },
    suppressWorkflowEvents: true,
    fehlerSicht: 'anwender',
  });

  if (result.status !== 'success') {
    throw aktionsFehler(result, `invoke_action: action ${step.actionId} ${result.status}`);
  }
  if (step.resultKey) ctx.vars[step.resultKey] = result.vars;
  return { output: { runId: result.runId, status: result.status } };
});

// ── approval (R12): suspend for a human decision ───────────────────────────────
registerWorkflowStep<WorkflowApprovalStep>('approval', async (step, ctx) => {
  syncVars(ctx);
  const message = step.message ? resolveTokens(step.message, ctx.context) : 'Awaiting approval';
  // The engine persists the run as `waiting`; resume routes to the approved/rejected handle.
  return { output: { message }, pause: true };
});

// ── user_interaction: suspend so an assigned user edits/extends prior-step data on a page ──────
registerWorkflowStep<WorkflowUserInteractionStep>('user_interaction', async (step, ctx) => {
  syncVars(ctx);
  // Like `approval` the engine persists the run as `waiting` (incl. the vars snapshot in resume_state);
  // the `workflow-interaction` element reads the input rows + columns from there and posts the collected
  // data back via resume (released/rejected handle). The message is surfaced in the status matrix.
  const message = step.message
    ? resolveTokens(step.message, ctx.context)
    : 'Awaiting user interaction';
  return { output: { message }, pause: true };
});

// ── for_each (R13): invoke an action once per row (sequential v1) ───────────────
registerWorkflowStep<WorkflowForEachStep>('for_each', async (step, ctx) => {
  syncVars(ctx);
  const rows = ctx.vars[step.sourceKey];
  if (!Array.isArray(rows)) throw new Error(`for_each: vars.${step.sourceKey} is not an array`);

  const results: unknown[] = [];
  const failed: Array<{ item: unknown; error: string; errorInfo?: SchrittFehlerInfo }> = [];
  for (const item of rows) {
    if (ctx.signal.aborted) throw new Error('for_each: aborted');
    const context = buildSystemContextTree({
      appId: step.targetAppId,
      username: ctx.username,
      isAdmin: true,
    });
    const itemVars = { ...ctx.vars, [step.itemVar]: item };
    context.vars = itemVars;
    const result = await runAction(step.targetAppId, step.actionId, {
      context,
      isAdmin: true,
      username: ctx.username,
      input: { vars: itemVars },
      suppressWorkflowEvents: true,
      fehlerSicht: 'anwender',
    });
    if (result.status !== 'success') {
      const err = aktionsFehler(result, `for_each: action ${step.actionId} ${result.status}`);
      // Each iteration brings its own transaction (`runAction`) — a failed row
      // therefore leaves nothing half-finished that would forbid continuing. The variables get the
      // neutral text, the parts without the remote end (ADR 0440 § 3).
      if (step.onItemError === 'collect') {
        failed.push({ item, ...errorForVariables(err.message, schrittFehlerInfo(err)) });
        continue;
      }
      throw err;
    }
    results.push(result.vars);
  }
  if (step.resultKey) ctx.vars[step.resultKey] = results;
  if (step.errorKey) ctx.vars[step.errorKey] = failed;
  return {
    output:
      step.onItemError === 'collect'
        ? { iterations: results.length, failed: failed.length }
        : { iterations: results.length },
  };
});

// ── parallel (R13): fan-out several action branches concurrently, then join ─────
registerWorkflowStep<WorkflowParallelStep>('parallel', async (step, ctx) => {
  syncVars(ctx);
  // Each branch reads the same snapshot of vars; results merge back after the join (no race).
  const baseVars = { ...ctx.vars };
  const limit = step.maxConcurrency ?? step.branches.length;

  const results = await runWithConcurrency(step.branches, limit, async (branch) => {
    if (ctx.signal.aborted) throw new Error('parallel: aborted');
    const context = buildSystemContextTree({
      appId: branch.targetAppId,
      username: ctx.username,
      isAdmin: true,
    });
    context.vars = { ...baseVars };
    const result = await runAction(branch.targetAppId, branch.actionId, {
      context,
      isAdmin: true,
      username: ctx.username,
      input: { vars: baseVars },
      suppressWorkflowEvents: true,
      fehlerSicht: 'anwender',
    });
    if (result.status !== 'success') {
      throw aktionsFehler(result, `parallel: action ${branch.actionId} ${result.status}`);
    }
    return { resultKey: branch.resultKey, vars: result.vars };
  });

  // Merge branch outputs back sequentially after all joined.
  for (const r of results) {
    if (r.resultKey) ctx.vars[r.resultKey] = r.vars;
  }
  return { output: { branches: results.length } };
});

registerWorkflowStep<WorkflowConditionStep>('condition', async (step, ctx) => {
  syncVars(ctx);
  const left = resolveTokens(step.left, ctx.context);
  const right = step.right !== undefined ? resolveTokens(step.right, ctx.context) : '';
  const met = evaluateCondition(left, step.operator, right);
  // The engine follows the matching outgoing edge (true/false handle); see action condition step —
  // there too the log shows the compared values, not just the result.
  return { output: { met, left, operator: step.operator, right }, branch: met ? 'true' : 'false' };
});

registerWorkflowStep<WorkflowSetVariableStep>('set_variable', async (step, ctx) => {
  syncVars(ctx);
  // A whole record or list travels as such (ADR 0620); everything else is text.
  const value =
    resolveStructuredTokenValue(step.value, ctx.context, false) ??
    resolveTokens(step.value, ctx.context, false, { fehlendesBlattLeer: true });
  ctx.vars[step.key] = value;
  return { output: value };
});

registerWorkflowStep<WorkflowDelayStep>('delay', async (step, ctx) => {
  await abortableDelay(step.ms, ctx.signal);
  return {};
});

registerWorkflowStep<WorkflowEmitEventStep>('emit_event', async (step, ctx) => {
  const event = {
    name: step.eventName,
    payload: step.payload ?? {},
    ...(step.broadcast ? { broadcast: true } : {}),
    ...(step.broadcast && step.targetAppId !== undefined ? { targetAppId: step.targetAppId } : {}),
  };
  ctx.events.push(event);
  return { output: event };
});

registerWorkflowStep<WorkflowInvokeWorkflowStep>('invoke_workflow', async (step, ctx) => {
  // Sub-workflow orchestration: start another workflow with the current vars and await it. The
  // engine threads `callStack`/`workflowId`; re-entering a workflow already on the chain aborts to
  // prevent infinite recursion (synchronous self-invocation would blow the stack before the timeout).
  if (step.workflowId === ctx.workflowId || ctx.callStack.includes(step.workflowId)) {
    throw new Error(`invoke_workflow: cycle detected (workflow ${step.workflowId})`);
  }
  const result = await startWorkflow(step.workflowId, {
    startedBy: `workflow:${ctx.workflowId}`,
    initialVars: { ...ctx.vars },
    callStack: [...ctx.callStack, ctx.workflowId],
  });
  if (result.status !== 'success') {
    // The sub-workflow returns the stored neutral text including the full parts (ADR 0440 § 3).
    throw mitTeilen(
      result.error ?? `invoke_workflow: workflow ${step.workflowId} ${result.status}`,
      result.errorInfo
    );
  }
  if (step.resultKey) ctx.vars[step.resultKey] = result.vars;
  return { output: { runId: result.runId, status: result.status } };
});

registerWorkflowStep<WorkflowNotifyStep>('notify', async (step, ctx) => {
  // Workflows are cross-app, so the notification is filed under the explicit `targetAppId`. There is
  // no shared tx (unlike the action notify) — persist directly and push via SSE right away.
  syncVars(ctx);
  const recipient = step.recipient
    ? resolveTokens(step.recipient, ctx.context, true)
    : ctx.username;
  const title = resolveTokens(step.title, ctx.context, true);
  const body = step.body ? resolveTokens(step.body, ctx.context, true) : undefined;

  const res = await pool.query<{ id: number; created_at: Date }>(
    `INSERT INTO app.application_notification (app_id, recipient, level, title, body)
     VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at`,
    [step.targetAppId, recipient, step.level, title, body ?? null]
  );
  const row = res.rows[0]!;
  sendToUser(recipient, 'notification', {
    id: row.id,
    appId: step.targetAppId,
    level: step.level,
    title,
    createdAt: new Date(row.created_at).toISOString(),
    ...(body !== undefined ? { body } : {}),
  });
  return { output: { notificationId: row.id } };
});

registerWorkflowStep<WorkflowAiCompletionStep>('ai_completion', async (step, ctx) => {
  // Tool-less LLM completion via the runtime chat client (env-gated → throws 503 if unconfigured).
  syncVars(ctx);
  const prompt = resolveTokens(step.prompt, ctx.context, true);
  const system = step.systemPrompt
    ? resolveTokens(step.systemPrompt, ctx.context, true)
    : `You are a helpful assistant in a workflow. ${antwortIn(spracheAusKontext(ctx.context))}`;
  const response = await createChatMessage(
    {
      system,
      messages: [{ role: 'user', content: prompt }],
      ...(step.maxTokens !== undefined ? { maxTokens: step.maxTokens } : {}),
      ...(step.temperature !== undefined ? { temperature: step.temperature } : {}),
      ...(step.model ? { model: step.model } : {}),
    },
    'generate',
    // No `appId`: a workflow is cross-app. Who pays is determined by the cost bearer that the
    // engine sets (`started_by` + workflow identifier, ADR 0180).
    { kind: 'step' }
  );
  // Never cut off silently (ADR 0496): the text would go half into the variable and on into the flow.
  const reply = verlangeGanzeAntwort(response, 'ai_completion', step.maxTokens).text;
  ctx.vars[step.resultKey] = reply;
  return { output: { length: reply.length } };
});

/**
 * Output limit of the AI condition (ADR 0496). Until now 10 tokens: enough for "JA" (yes) — as long as the model
 * does not think. Measured on the test copy (Sonnet 5.5 and Haiku 5.5, one question with a calculation): with
 * thinking, all 10 tokens went into the thinking block, the answer was empty and the step silently took the
 * NEIN (no) branch; without thinking, the model wrote "Berechnung: 17 ×" — likewise without a decision. With room
 * it calculates visibly and closes with JA or NEIN; only what it writes is paid for.
 */
export const KI_BEDINGUNG_MAX_TOKENS = 512;

/**
 * The decision of an AI condition from the answer text — `null` if there is none in it. First the
 * beginning ("JA, weil …"), otherwise the **last** standalone JA/NEIN ("… also NEIN."): a model that
 * calculates beforehand states the decision at the end. Pure.
 */
export function kiEntscheidung(text: string): boolean | null {
  const roh = text.trim().toUpperCase();
  if (/^(JA|YES|TRUE|1)\b/.test(roh)) return true;
  if (/^(NEIN|NO|FALSE|0)\b/.test(roh)) return false;
  const treffer = [...roh.matchAll(/(?<![A-ZÄÖÜ])(JA|NEIN|YES|NO)(?![A-ZÄÖÜ])/g)];
  const letzte = treffer.at(-1)?.[1];
  if (letzte === undefined) return null;
  return letzte === 'JA' || letzte === 'YES';
}

registerWorkflowStep<WorkflowAiConditionStep>('ai_condition', async (step, ctx) => {
  // The LLM makes a yes/no call; the engine follows the matching true/false edge (like `condition`).
  syncVars(ctx);
  const question = resolveTokens(step.question, ctx.context, true);
  const system = step.systemPrompt
    ? resolveTokens(step.systemPrompt, ctx.context, true)
    : 'You are a decision assistant. Answer only with YES or NO.';
  const response = await createChatMessage(
    {
      system,
      // `kiEntscheidung` reads YES/NO as well as JA/NEIN — a stored German system prompt still works.
      messages: [{ role: 'user', content: `${question}\n\nAnswer ONLY with YES or NO.` }],
      maxTokens: KI_BEDINGUNG_MAX_TOKENS,
      temperature: 0,
      ...(step.model ? { model: step.model } : {}),
    },
    'generate',
    { kind: 'step' }
  );
  const entscheidung = kiEntscheidung(response.text);
  // If the answer ended at the limit **without** a decision, "otherwise NEIN" would be a guess (ADR 0496): the
  // step fails loudly. Without a limit it stays with the previous NEIN for an answer without JA/NEIN.
  if (entscheidung === null)
    verlangeGanzeAntwort(response, 'ai_condition', KI_BEDINGUNG_MAX_TOKENS);
  const decision = entscheidung === true;
  if (step.resultKey) ctx.vars[step.resultKey] = decision;
  return { output: decision, branch: decision ? 'true' : 'false' };
});

/**
 * `council` (Core ADR 020): several AI roles deliberate the same question; the step fetches the
 * **structure** of the run and branches on agreement.
 *
 * The call goes through the same LLM facade as every other AI step — a council setup travels
 * as a model identifier (`@<connection>/<slug>`). No second HTTP path to the core: connection,
 * credentials and time limit belong to the provider layer (ADR 0065).
 */
registerWorkflowStep<WorkflowCouncilStep>('council', async (step, ctx) => {
  syncVars(ctx);
  const question = resolveTokens(step.question, ctx.context, true);
  const system = step.systemPrompt
    ? resolveTokens(step.systemPrompt, ctx.context, true)
    : `Answer the council's question. ${antwortIn(spracheAusKontext(ctx.context))}`;
  const response = await createChatMessage(
    { system, messages: [{ role: 'user', content: question }], model: step.model },
    'generate',
    { kind: 'council' }
  );

  const parsed = councilResultSchema.safeParse(response.council);
  if (!parsed.success) {
    // Whoever builds a council step and chooses an ordinary model gets a clear
    // message here instead of silently getting only the text — the step would otherwise be an expensive `ai_completion`, whose
    // branching would always take the same exit.
    throw new Error(
      `council: '${step.model}' returned no council result — is it a setup with ` +
        `mode 'council' in Morfira Core? (The answer came back as plain text.)`
    );
  }
  const council = parsed.data;

  const byMember: Record<string, string> = {};
  for (const turn of council.turns) {
    if (turn.memberId === '__synthesis__' || turn.error) continue;
    if (turn.content) byMember[turn.memberId] = turn.content;
  }

  ctx.vars[step.resultKey] = {
    synthesis: council.synthesis ?? response.text,
    byMember,
    consensus: council.consensus ?? null,
    agreements: council.agreements,
    disagreements: council.disagreements,
    stances: council.stances,
    failed: council.failed,
    roundsRun: council.roundsRun ?? 0,
    budget: council.budget ?? {},
    stoppedReason: council.stoppedReason ?? null,
    // The core's answer ended at its output limit (ADR 0496) — visible to the flow.
    ...(response.truncated ? { truncated: true } : {}),
  };

  // Without an assignable stance the council reports `null` — that is **not** agreement. The step
  // then takes the dissent exit: asking a human when in doubt is the safe direction,
  // and an `approval` step usually hangs there for exactly that.
  const consensus = council.consensus ?? null;
  const agreed = consensus !== null && consensus >= step.consensusThreshold;
  return {
    output: {
      consensus,
      threshold: step.consensusThreshold,
      failed: council.failed.length,
      ...(response.truncated ? { truncated: true } : {}),
    },
    branch: agreed ? 'consensus' : 'dissent',
  };
});

/**
 * `agent` (ADR 0510): an agent of the core works on a task — with its tools,
 * sub-agents and approvals. The run happens **on behalf of** whoever carries the workflow
 * (cost bearer: person or system principal); it thus appears in the core's proof (`started_by`) and
 * counts against the quota like every AI step.
 */
registerWorkflowStep<WorkflowAgentStep>('agent', async (step, ctx) => {
  syncVars(ctx);
  const question = resolveTokens(step.question, ctx.context, true);
  const variables: Record<string, string> = {};
  for (const [k, v] of Object.entries(step.variables ?? {})) {
    variables[k] = resolveTokens(v, ctx.context, true);
  }
  const traeger = currentCostBearer();
  const person = traeger?.bearer && traeger.bearer !== UNKNOWN_BEARER ? traeger.bearer : 'workflow';
  const r = await starteAgent(step.agent, {
    question,
    variables,
    person,
    appId: traeger?.appId ?? null,
  });
  let data: unknown = null;
  if (r.output_valid === true) {
    try {
      data = JSON.parse(r.answer);
    } catch {
      data = null;
    }
  }
  ctx.vars[step.resultKey] = {
    answer: r.answer,
    data,
    runId: r.run_id,
    approvals: r.approvals,
    agentPath: r.agent_path,
    toolCalls: r.tool_calls.length,
    finishReason: r.finish_reason,
  };
  const pending = r.approvals.length > 0;
  return {
    output: { runId: r.run_id, approvals: r.approvals.length, finishReason: r.finish_reason },
    branch: pending ? 'pending' : 'done',
  };
});

// ── Control: switch / stop ───────────────────────────────────────────────────
registerWorkflowStep<WorkflowSwitchStep>('switch', async (step, ctx) => {
  syncVars(ctx);
  const value = resolveTokens(step.field, ctx.context, true);
  const matched = step.cases.find((c) => c.value === value);
  const handle = matched?.handle ?? step.defaultHandle;
  // The engine follows the outgoing edge whose sourceHandle equals the chosen case handle.
  return { output: { value, handle }, branch: handle };
});

registerWorkflowStep<WorkflowStopStep>('stop', async (step, ctx) => {
  // Terminal marker: with no outgoing edge the walk simply ends after this node.
  syncVars(ctx);
  const message = step.message ? resolveTokens(step.message, ctx.context, true) : undefined;
  return { output: { stopped: true, ...(message !== undefined ? { message } : {}) } };
});

// ── Data: transform / aggregate / validate (pure helpers) ─────────────────────
registerWorkflowStep<WorkflowTransformStep>('transform', async (step, ctx) => {
  syncVars(ctx);
  const rows = readRows(ctx, step.sourceKey);
  // Comparison values of `filter` are templates like everywhere else (see `filterWerteAufloesen`).
  const operations = filterWerteAufloesen(step.operations, (t) => resolveTokens(t, ctx.context));
  const out = applyTransform(rows, operations, (key) => readVarPath(ctx.vars, key));
  ctx.vars[step.resultKey] = out;
  return { output: { rows: out.length } };
});

registerWorkflowStep<WorkflowAggregateStep>('aggregate', async (step, ctx) => {
  const rows = readRows(ctx, step.sourceKey);
  const out = aggregateRows(rows, step.operations, step.groupBy);
  ctx.vars[step.resultKey] = out;
  return { output: { rows: out.length } };
});

registerWorkflowStep<WorkflowValidateStep>('validate', async (step, ctx) => {
  const rows = readRows(ctx, step.sourceKey);
  const errors = validateRows(rows, step.rules);
  ctx.vars[step.resultKey] = errors;
  return { output: { errors: errors.length } };
});

// ── Data: query / record store (cross-app, no run transaction) ────────────────
registerWorkflowStep<WorkflowQueryStep>('query', async (step, ctx) => {
  const context = appContext(step.targetAppId, ctx);
  const { text, values } = resolveSqlTokens(step.query, context, true);
  if (step.connectorId) {
    const rows = await queryConnector(step.targetAppId, step.connectorId, text, values);
    ctx.vars[step.resultKey] = rows;
    return { output: { rows: rows.length } };
  }
  // Local pool path: read-only enforced (no run transaction guards it for us). The
  // prefix check is only the early warning; the boundary is the READ-ONLY transaction — otherwise
  // `WITH x AS (DELETE …) SELECT …` got through (ADR 0176, the same lesson as ADR 0168).
  assertReadOnly(text);
  // As the reader role of the target app (ADR 0216) — workflows are cross-app, the step is not.
  const result = await queryReadOnly(text, values, undefined, { appId: step.targetAppId }).catch(
    (err: unknown) => {
      throw withDatabaseParts(err);
    }
  );
  ctx.vars[step.resultKey] = result.rows;
  return { output: { rows: result.rows.length } };
});

registerWorkflowStep<WorkflowUpsertRecordStep>('upsert_record', async (step, ctx) => {
  const context = appContext(step.targetAppId, ctx);
  const collection = resolveTokens(step.collection, context, true);
  const recordKey = step.recordKey ? resolveTokens(step.recordKey, context, true) : undefined;
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(step.data)) {
    data[key] =
      typeof value === 'string'
        ? resolveTokens(value, context, true, { fehlendesBlattLeer: true })
        : value;
  }

  // No run transaction in a workflow — acquire a short-lived client for the write.
  const client = await pool.connect();
  try {
    const schema = await loadCollectionSchema(client, step.targetAppId, collection);
    const toWrite = schema ? validateAndCoerce(schema, data, { isInsert: !recordKey }) : data;
    if (schema)
      await assertUnique(client, step.targetAppId, collection, schema, toWrite, recordKey);
    // Author for the history trigger (ADR 0211) — workflow write paths had no history at all
    // so far (finding I6).
    const result = await upsertRecord(
      client,
      step.targetAppId,
      collection,
      recordKey,
      toWrite,
      ctx.username
    );
    if (step.resultKey) ctx.vars[step.resultKey] = result.recordKey;
    return { output: result };
  } finally {
    client.release();
  }
});

registerWorkflowStep<WorkflowDeleteRecordStep>('delete_record', async (step, ctx) => {
  const context = appContext(step.targetAppId, ctx);
  const collection = resolveTokens(step.collection, context, true);
  const recordKey = resolveTokens(step.recordKey, context, true);
  const client = await pool.connect();
  try {
    const count = await deleteRecord(client, step.targetAppId, collection, recordKey, ctx.username);
    if (step.resultKey) ctx.vars[step.resultKey] = count;
    return { output: count };
  } finally {
    client.release();
  }
});

registerWorkflowStep<WorkflowDbTransferStep>('db_transfer', async (step, ctx) => {
  // Without a key, every row would be created anew on every run (ADR 0233) — only "Ersetzen" (replace) does without one.
  if (!step.keyColumn && step.mode !== 'replace') {
    throw new Error(
      'db_transfer without keyColumn would duplicate every row on each run — set a key or use mode "replace"'
    );
  }
  const result = await runTransfer(
    step.targetAppId,
    {
      connectorId: step.connectorId,
      source: step.source,
      collection: step.collection,
      mapping: step.mapping,
      ...(step.keyColumn ? { keyColumn: step.keyColumn } : {}),
      mode: step.mode,
    },
    { username: ctx.username, workflowId: ctx.workflowId, refuseEmptyReplace: true }
  );
  // Result without the rejected rows in detail — those are in the takeover's log.
  const summary = {
    collection: result.collection,
    mode: result.mode,
    total: result.total,
    created: result.created,
    updated: result.updated,
    skipped: result.skipped,
    removed: result.removed,
    ...(result.snapshotId !== undefined ? { snapshotId: result.snapshotId } : {}),
    ...(result.issues.length > 0 ? { issues: result.issues.slice(0, 5) } : {}),
  };
  if (step.resultKey) ctx.vars[step.resultKey] = summary;
  return { output: summary };
});

// ── Integration / output: http_request / send_email / render_report / log ─────
registerWorkflowStep<WorkflowHttpRequestStep>('http_request', async (step, ctx) => {
  syncVars(ctx);
  // The same dispatch as in the action step (`services/http-step.ts`) — one implementation,
  // so that the two do not drift apart again.
  const result = await runHttpStep(step, {
    context: ctx.context,
    isAdmin: true,
    // A workflow is cross-app. Only if the step names a target app do its
    // connectors and secrets become reachable; otherwise the instance-wide ones apply.
    ...(step.targetAppId ? { appId: step.targetAppId } : {}),
    // The run's time limit also ends waiting on `Retry-After` (ADR 0436).
    signal: ctx.signal,
    retryWaitBudgetMs: HTTP_RETRY_WAIT_BUDGET_MS.workflow,
  });
  if (step.resultKey) ctx.vars[step.resultKey] = result;
  const outcome = result as { status?: number; ok?: boolean };
  return { output: { status: outcome.status, ok: outcome.ok } };
});

// A named operation of an HTTP connector (ADR 0440) — the same implementation as in the
// action. Without a target app, as with `http_request`, only the instance-wide connectors apply.
registerWorkflowStep<WorkflowConnectorCallStep>('connector_call', async (step, ctx) => {
  syncVars(ctx);
  const { output, value } = await runConnectorCall(step, {
    context: ctx.context,
    isAdmin: true,
    ...(step.targetAppId ? { appId: step.targetAppId } : {}),
    signal: ctx.signal,
    retryWaitBudgetMs: HTTP_RETRY_WAIT_BUDGET_MS.workflow,
  });
  if (step.resultKey) ctx.vars[step.resultKey] = value;
  return { output };
});

registerWorkflowStep<WorkflowSendEmailStep>('send_email', async (step, ctx) => {
  syncVars(ctx);
  const resolve = (template: string): string => resolveTokens(template, ctx.context, true);
  const to = resolve(step.to);
  const subject = resolve(step.subject);
  const content = resolveTokens(step.body, ctx.context, true, emailBodyEncoding(step));
  const targetAppId = step.targetAppId;
  const attachments = await resolveEmailAttachments(step.attachments ?? [], {
    vars: ctx.vars,
    resolve,
    // Stored files only from the step's target app — a workflow has none of its own.
    ...(targetAppId
      ? { loadResource: (id: number) => loadResourceBytes(pool, targetAppId, id) }
      : {}),
  });
  const names = attachments.map((a) => a.filename);
  // An AI had a hand in this mail (ADR 0618): the workflow contains an AI step, or an assistant
  // runs it. The recipient reads that at the end of the message.
  const text = (await kiVermerkFuerWorkflow(ctx.workflowId))
    ? mitKiVermerk(content, step.html === true)
    : content;
  const info = await sendEmail({
    to,
    subject,
    body: text,
    ...(step.html ? { html: true } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
  });
  if (step.resultKey) {
    ctx.vars[step.resultKey] = {
      messageId: info.messageId,
      to,
      sentAt: new Date().toISOString(),
      attachments: names,
    };
  }
  return { output: { messageId: info.messageId, attachments: names.length } };
});

registerWorkflowStep<WorkflowRenderReportStep>('render_report', async (step, ctx) => {
  const context = appContext(step.targetAppId, ctx);
  const filename = resolveTokens(step.filename, context, true);
  const artifact = await renderReport({
    appId: step.targetAppId,
    reportId: step.reportId,
    context,
    vars: ctx.vars,
    filename,
  });
  // Workflows have no download channel — hand the PDF on through vars for a downstream step.
  if (step.resultKey) ctx.vars[step.resultKey] = artifact;
  return { output: { filename: artifact.filename } };
});

// Store a file from the variables durably (ADR 0313) — the same path as in the action.
registerWorkflowStep<WorkflowSaveResourceStep>('save_resource', async (step, ctx) => {
  const context = appContext(step.targetAppId, ctx);
  const file = fileFromVars(ctx.vars, step.sourceKey, 'save_resource');
  const filename = step.filename ? resolveTokens(step.filename, context, true) : file.filename;
  const out = await storeGeneratedResource(pool, {
    appId: step.targetAppId,
    filename,
    mimeType: file.mimeType,
    bytes: file.bytes,
    createdBy: ctx.username,
    retainYears: step.retainYears,
  });
  if (step.resultKey) ctx.vars[step.resultKey] = out;
  return { output: out };
});

// Generate and check an e-invoice (ADR 0315) — the same path as in the action. Without a download,
// the file goes as an envelope to `resultKey.file`, from where `save_resource` and `send_email` take it.
registerWorkflowStep<WorkflowEInvoiceStep>('e_invoice', async (step, ctx) => {
  syncVars(ctx);
  const resolve = (template: string): string => resolveTokens(template, ctx.context, true);
  const targetAppId = step.targetAppId;
  const sources = {
    vars: ctx.vars,
    resolve,
    ...(targetAppId
      ? { loadResource: (id: number) => loadResourceBytes(pool, targetAppId, id) }
      : {}),
    step: 'e_invoice',
  };
  const attachments = await resolveEmailAttachments(step.attachments ?? [], sources);
  const [pdf] = step.pdf ? await resolveEmailAttachments([step.pdf], sources) : [];
  const result = await createEInvoice({
    data: invoiceDataFromVars(ctx.vars, step.sourceKey),
    format: step.format,
    validation: step.validation,
    ...(step.allowRules ? { allowRules: step.allowRules } : {}),
    attachments,
    ...(pdf ? { pdf } : {}),
    ...(step.filename ? { filename: resolve(step.filename) } : {}),
  });
  ctx.vars[step.resultKey] = result;
  return {
    output: {
      status: result.status,
      invoiceNumber: result.invoiceNumber,
      filename: result.file.filename,
      issues: result.issues.length,
    },
  };
});

registerWorkflowStep<WorkflowEInvoiceReadStep>('e_invoice_read', async (step, ctx) => {
  syncVars(ctx);
  const resolve = (template: string): string => resolveTokens(template, ctx.context, true);
  const targetAppId = step.targetAppId;
  const [file] = await resolveEmailAttachments([step.file], {
    vars: ctx.vars,
    resolve,
    ...(targetAppId
      ? { loadResource: (id: number) => loadResourceBytes(pool, targetAppId, id) }
      : {}),
    step: 'e_invoice_read',
  });
  const result = await receiveEInvoice({
    file: file!,
    validation: step.validation,
    ...(step.render ? { render: true } : {}),
    ...(file!.sha256 !== undefined ? { storedSha256: file!.sha256 } : {}),
  });
  ctx.vars[step.resultKey] = result;
  return { output: receiveSummary(result) };
});

registerWorkflowStep<WorkflowLogStep>('log', async (step, ctx) => {
  syncVars(ctx);
  const message = resolveTokens(step.message, ctx.context, true);
  if (step.level === 'error') console.error(`[workflow ${ctx.workflowId}] ${message}`);
  else console.warn(`[workflow ${ctx.workflowId}] ${message}`);
  return { output: { message, level: step.level } };
});

// ── set_subject (ADR 0417): bind the run to a record ───────────────────────────
// The reference is a property of the run, not a variable: "My tasks", the log and a
// status matrix with a record filter read it — also for runs that an event started.
registerWorkflowStep<WorkflowSetSubjectStep>('set_subject', async (step, ctx) => {
  syncVars(ctx);
  const recordKey = resolveTokens(step.recordKey, ctx.context, false, {
    fehlendesBlattLeer: true,
  }).trim();
  if (!recordKey) throw new Error('set_subject: recordKey resolved to an empty value');
  await pool.query(
    `UPDATE app.workflow_run
        SET subject_app_id = $2, subject_collection = $3, subject_key = $4
      WHERE id = $1`,
    [ctx.runId, step.targetAppId, step.collection, recordKey]
  );
  return { output: { appId: step.targetAppId, collection: step.collection, recordKey } };
});

// ── AI data enrichment (R2): ai_classify / ai_extract / ai_summarize ──────────
registerWorkflowStep<WorkflowAiClassifyStep>('ai_classify', async (step, ctx) => {
  const rows = readRows(ctx, step.sourceKey);
  const out = await classifyRows(rows, {
    textColumn: step.textColumn,
    categories: step.categories,
    resultColumn: step.resultColumn,
    ...(step.model ? { model: step.model } : {}),
  });
  ctx.vars[step.resultKey] = out;
  return { output: { rows: out.length } };
});

registerWorkflowStep<WorkflowAiExtractStep>('ai_extract', async (step, ctx) => {
  const rows = readRows(ctx, step.sourceKey);
  const out = await extractRows(rows, {
    textColumn: step.textColumn,
    schema: step.schema,
    ...(step.model ? { model: step.model } : {}),
  });
  ctx.vars[step.resultKey] = out;
  return { output: { rows: out.length } };
});

registerWorkflowStep<WorkflowAiSummarizeStep>('ai_summarize', async (step, ctx) => {
  syncVars(ctx);
  const rows = readRows(ctx, step.sourceKey);
  const prompt = resolveTokens(step.promptTemplate, ctx.context, true);
  const out = await summarizeRows(rows, {
    prompt,
    // The summary is read by a person — the run's language (`sys.LOCALE`), else the instance's.
    sprache: spracheAusKontext(ctx.context),
    ...(step.maxTokens !== undefined ? { maxTokens: step.maxTokens } : {}),
    ...(step.model ? { model: step.model } : {}),
  });
  ctx.vars[step.resultKey] = out;
  return { output: { length: out.length } };
});

// ── Document steps: load_resource / ocr_extract / ai_vision_extract (ADR 0033) ────
/** Resolve a workflow document step's bytes: from a stored resource (`resourceId`) or base64 (`sourceKey`). */
async function resolveWorkflowDocumentBytes(
  step: {
    targetAppId: number;
    resourceId?: string | undefined;
    sourceKey?: string | undefined;
    mimeType?: string | undefined;
  },
  ctx: WorkflowStepContext
): Promise<ResourceBytes> {
  const context = appContext(step.targetAppId, ctx);
  if (step.resourceId) {
    const idStr = resolveTokens(step.resourceId, context, true);
    const id = Number(idStr);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(`document step: resourceId '${idStr}' is not a valid resource id`);
    }
    const client = await pool.connect();
    try {
      return await loadResourceBytes(client, step.targetAppId, id);
    } finally {
      client.release();
    }
  }
  if (step.sourceKey) {
    // As in the action variant: `sourceKey` may name a subfield (`antwort.body`), and the
    // file envelope from `load_resource` / a base64 retrieval brings its MIME type along itself.
    const raw = readVarPath(ctx.vars, step.sourceKey);
    const explicitMime = step.mimeType ? resolveTokens(step.mimeType, context, true) : '';

    if (raw !== null && typeof raw === 'object') {
      const doc = raw as { base64?: unknown; mimeType?: unknown; filename?: unknown };
      if (typeof doc.base64 === 'string') {
        const mimeType = explicitMime || (typeof doc.mimeType === 'string' ? doc.mimeType : '');
        if (!mimeType) throw new Error('document step: the source carries no mimeType');
        return {
          bytes: Buffer.from(doc.base64, 'base64'),
          mimeType,
          filename: typeof doc.filename === 'string' ? doc.filename : step.sourceKey,
        };
      }
    }

    if (typeof raw !== 'string') {
      throw new Error(
        `document step: vars.${step.sourceKey} is neither a base64 string nor a { base64 } object`
      );
    }
    if (!explicitMime) {
      throw new Error('document step: mimeType is required when reading from sourceKey');
    }
    return { bytes: Buffer.from(raw, 'base64'), mimeType: explicitMime, filename: step.sourceKey };
  }
  throw new Error('document step: either resourceId or sourceKey must be set');
}

registerWorkflowStep<WorkflowLoadResourceStep>('load_resource', async (step, ctx) => {
  syncVars(ctx);
  const doc = await resolveWorkflowDocumentBytes(step, ctx);
  ctx.vars[step.resultKey] = {
    base64: doc.bytes.toString('base64'),
    mimeType: doc.mimeType,
    filename: doc.filename,
  };
  return { output: { filename: doc.filename, mimeType: doc.mimeType, bytes: doc.bytes.length } };
});

// ── remote_call / js_transform: the extensible steps, now in the workflow too ─────────────────
registerWorkflowStep<WorkflowRemoteCallStep>('remote_call', async (step, ctx) => {
  syncVars(ctx);
  const context = step.targetAppId ? appContext(step.targetAppId, ctx) : ctx.context;
  const params: Record<string, string> = {};
  for (const [key, raw] of Object.entries(step.params ?? {})) {
    params[key] = resolveTokens(raw, context, true);
  }
  const output = await callRemoteStep({
    client: pool,
    stepKey: step.step,
    input: step.sourceKey ? (readVarPath(ctx.vars, step.sourceKey) ?? null) : null,
    params,
    ...(step.targetAppId ? { appId: step.targetAppId } : {}),
    signal: ctx.signal,
  });
  ctx.vars[step.resultKey] = output;
  return { output: { step: step.step } };
});

registerWorkflowStep<WorkflowJsTransformStep>('js_transform', async (step, ctx) => {
  syncVars(ctx);
  const context = appContext(step.targetAppId, ctx);
  // A record or list in a single placeholder goes in as such (ADR 0620) — before, it arrived as
  // the text “[object Object]”.
  let input: unknown = resolveStructuredTokenValue(step.input ?? '', context, true);
  if (input === undefined) {
    const rawInput = resolveTokens(step.input ?? '{}', context, true);
    try {
      input = JSON.parse(rawInput);
    } catch {
      input = rawInput;
    }
  }
  const output = await runStoredJsTransform(pool, step.targetAppId, step.fn, input);
  if (!output.ok && step.failOnError !== false) {
    throw new Error(`js_transform: ${output.error ?? 'sandbox failed'}`);
  }
  ctx.vars[step.resultKey] = output;
  return { output: { ok: output.ok, durationMs: output.durationMs } };
});

// ── solve: compute an optimization model (ADR 0147/0148) ──────────────────────
/**
 * Unlike in the action, there is also room here for the methods that run as a job — the
 * workflow can wait (R12), an action cannot. As long as the solver service is missing, `runSolver`
 * rejects them with a sentence that points to the available methods.
 */
registerWorkflowStep<WorkflowSolveStep>('solve', async (step, ctx) => {
  syncVars(ctx);
  const context = appContext(step.targetAppId, ctx);
  const values = collectSolverValues(step, context, true);
  const plan = await planSolverRun(pool, step.targetAppId, step.model, {
    ...(step.engine !== undefined ? { engine: step.engine } : {}),
    ...(step.seed !== undefined ? { seed: step.seed } : {}),
    ...(step.timeBudgetMs !== undefined ? { timeBudgetMs: step.timeBudgetMs } : {}),
  });

  // Service engines: submit a job and **wait**. The run only continues when the service
  // reports back with the one-off token (ADR 0151) — or the deadline expires.
  if (plan.needsJob) {
    const { jobId } = await startSolverJob({
      appId: step.targetAppId,
      modelName: step.model,
      values,
      runId: ctx.runId,
      resultKey: step.resultKey,
      plan,
    });
    return { pause: true, output: { jobId, engine: plan.engine, status: 'queued' } };
  }

  const result = await runFromPlan(plan, values, {
    ...(step.failOnInvalidValues === false ? { failOnInvalidValues: false } : {}),
    ...(step.onInfeasible === 'explain' ? { explainInfeasible: true } : {}),
    ...(step.inherit
      ? {
          inherit: {
            prior: resolvePriorForChain(step.inherit, context, true),
            mode: step.inherit.mode,
            ...(step.inherit.tolerance !== undefined ? { tolerance: step.inherit.tolerance } : {}),
          },
        }
      : {}),
  });

  if (result.metrics.status === 'infeasible' && (step.onInfeasible ?? 'abort') === 'abort') {
    const wo = result.explanation.violated
      .slice(0, 3)
      .map((v) => `${v.constraint} (${v.group})`)
      .join(', ');
    throw new Error(`solve: no feasible solution — violated: ${wo || 'unknown'}`);
  }

  ctx.vars[step.resultKey] = result;
  return { output: { status: result.metrics.status, rows: result.rows.length } };
});

// ── html_extract: HTML → rows, without a browser ──────────────────────────────
registerWorkflowStep<WorkflowHtmlExtractStep>('html_extract', async (step, ctx) => {
  syncVars(ctx);
  const source = parseSourceFromValue(readVarPath(ctx.vars, step.sourceKey));
  if (!source) throw new Error(`html_extract: vars.${step.sourceKey} carries no HTML`);
  const html = source.kind === 'text' ? source.text : source.bytes.toString('utf8');
  const rows = extractHtmlRows({
    html,
    ...(step.rowSelector ? { rowSelector: step.rowSelector } : {}),
    fields: step.fields,
    ...(step.baseUrl ? { baseUrl: resolveTokens(step.baseUrl, ctx.context, true) } : {}),
  });
  ctx.vars[step.resultKey] = rows;
  return { output: { rows: rows.length } };
});

// ── parse_file: file → rows, without writing ──────────────────────────────────
registerWorkflowStep<WorkflowParseFileStep>('parse_file', async (step, ctx) => {
  syncVars(ctx);
  let source: ParseSource;
  if (step.resourceId) {
    if (!step.targetAppId) throw new Error('parse_file: resourceId requires targetAppId');
    const context = appContext(step.targetAppId, ctx);
    const idStr = resolveTokens(step.resourceId, context, true);
    const id = Number(idStr);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error(`parse_file: resourceId '${idStr}' is not a valid resource id`);
    }
    const client = await pool.connect();
    try {
      const doc = await loadResourceBytes(client, step.targetAppId, id);
      source = { kind: 'bytes', bytes: doc.bytes };
    } finally {
      client.release();
    }
  } else {
    if (!step.sourceKey) throw new Error('parse_file: either sourceKey or resourceId must be set');
    const fromVar = parseSourceFromValue(readVarPath(ctx.vars, step.sourceKey));
    if (!fromVar) {
      throw new Error(
        `parse_file: vars.${step.sourceKey} is neither file content nor a { base64 } object`
      );
    }
    source = fromVar;
  }
  const rows = seedRecordsToRows(await parseSourceToRows(step.format, source, step.options));
  ctx.vars[step.resultKey] = rows;
  return { output: { format: step.format, rows: rows.length } };
});

registerWorkflowStep<WorkflowOcrExtractStep>('ocr_extract', async (step, ctx) => {
  syncVars(ctx);
  const doc = await resolveWorkflowDocumentBytes(step, ctx);
  const text = await extractDocumentText(
    doc.bytes,
    doc.mimeType,
    step.languages ? { languages: step.languages } : {}
  );
  ctx.vars[step.resultKey] = text;
  return { output: { length: text.length, mimeType: doc.mimeType } };
});

registerWorkflowStep<WorkflowAiVisionExtractStep>('ai_vision_extract', async (step, ctx) => {
  syncVars(ctx);
  const doc = await resolveWorkflowDocumentBytes(step, ctx);
  const prompt = step.prompt
    ? resolveTokens(step.prompt, appContext(step.targetAppId, ctx), true)
    : undefined;
  const fields = await extractDocumentFields(doc.bytes, doc.mimeType, {
    schema: step.schema,
    ...(prompt ? { prompt } : {}),
    ...(step.model ? { model: step.model } : {}),
  });
  ctx.vars[step.resultKey] = fields;
  return { output: fields };
});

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
