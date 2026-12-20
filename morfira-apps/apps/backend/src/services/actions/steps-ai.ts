import { resolveTokens } from '@morfira/token-resolver';

import { registerStep } from './registry.js';
import { rowsFromVars } from './transform-ops.js';
import { classifyRows, extractRows, summarizeRows, type Row } from '../ai/data-enrich.js';
import { checkKnowledge } from '../ai/knowledge-check.js';
import { createChatMessage } from '../ai/llm-client.js';
import { starteAgent } from '../ai/core-agenten.js';
import { currentCostBearer, UNKNOWN_BEARER } from '../ai/cost-bearer.js';
import { AppError } from '../../middleware/error-handler.js';
import type { StepContext } from './types.js';
import type {
  AgentActionStep,
  AiClassifyStep,
  AiExtractStep,
  AiGenerateStep,
  AiSummarizeStep,
  KnowledgeCheckStep,
} from './step-types.js';
import { verlangeGanzeAntwort } from '../ai/ausgabegrenze.js';
import { antwortIn, spracheAusKontext } from '../ai/antwort-sprache.js';

/**
 * Which app the run comes from — also selects the LLM connection (migration 108): an app-owned
 * connection beats the global one. The `StepContext` carries no `appId`, but the ContextTree does.
 */
function stepScope(ctx: StepContext): { appId?: number } {
  const id = ctx.context.app['APP_ID'];
  return typeof id === 'number' && id > 0 ? { appId: id } : {};
}

/**
 * AI data enrichment steps (R2). Thin action step wrappers around the shared, provider-neutral
 * helpers in `services/ai/data-enrich.ts` (the workflow engine uses the same ones). Batch LLM over the
 * rows from `${vars.sourceKey}`; in `dryRun` no LLM call is made.
 */

function readRows(ctx: StepContext, sourceKey: string): Row[] {
  return rowsFromVars(ctx.vars, sourceKey, 'ai step');
}

// ── ai_classify ────────────────────────────────────────────────────────────────
registerStep<AiClassifyStep>('ai_classify', async (step, ctx) => {
  const rows = readRows(ctx, step.sourceKey);
  if (ctx.dryRun) return { output: { would: 'ai_classify', rows: rows.length } };
  const out = await classifyRows(rows, {
    ...stepScope(ctx),
    textColumn: step.textColumn,
    categories: step.categories,
    resultColumn: step.resultColumn,
    ...(step.model ? { model: step.model } : {}),
  });
  return { output: out };
});

// ── ai_extract ───────────────────────────────────────────────────────────────
registerStep<AiExtractStep>('ai_extract', async (step, ctx) => {
  const rows = readRows(ctx, step.sourceKey);
  if (ctx.dryRun) return { output: { would: 'ai_extract', rows: rows.length } };
  const out = await extractRows(rows, {
    ...stepScope(ctx),
    textColumn: step.textColumn,
    schema: step.schema,
    ...(step.model ? { model: step.model } : {}),
  });
  return { output: out };
});

// ── ai_generate ──────────────────────────────────────────────────────────────
registerStep<AiGenerateStep>('ai_generate', async (step, ctx) => {
  // Free-form LLM completion (tool-less, env-gated). Prompt/system are token-resolved; reply → vars.
  ctx.context.vars = ctx.vars;
  const prompt = resolveTokens(step.prompt, ctx.context, ctx.isAdmin);
  // An authored system prompt is the author's word, language included. The default one names the
  // language of the person who runs the action (AP9) — the text goes on to them (mail, record).
  const system = step.systemPrompt
    ? resolveTokens(step.systemPrompt, ctx.context, ctx.isAdmin)
    : `You are a helpful assistant inside an action. ${antwortIn(spracheAusKontext(ctx.context))}`;
  if (ctx.dryRun) return { output: { would: 'ai_generate', prompt } };
  const reply = await createChatMessage(
    {
      system,
      messages: [{ role: 'user', content: prompt }],
      ...(step.maxTokens !== undefined ? { maxTokens: step.maxTokens } : {}),
      ...(step.temperature !== undefined ? { temperature: step.temperature } : {}),
      ...(step.model ? { model: step.model } : {}),
    },
    'generate',
    { ...stepScope(ctx), kind: 'step' }
  );
  // Never truncated silently (ADR 0496): half the text would go into `vars` and on (mail, record).
  const text = verlangeGanzeAntwort(reply, 'ai_generate', step.maxTokens).text.trim();
  // The generated TEXT is the step output → the engine stores it under ${vars.resultKey} (so a later
  // step can use it). Returning a {length} object here would clobber the text with that object.
  return { output: text };
});

// ── agent ────────────────────────────────────────────────────────────────────
// An agent of the Core (ADR 0510): task and released variables token-resolved; the run
// happens on behalf of whoever triggers the action (cost bearer), and counts against their quota.
registerStep<AgentActionStep>('agent', async (step, ctx) => {
  ctx.context.vars = ctx.vars;
  const question = resolveTokens(step.question, ctx.context, ctx.isAdmin);
  const variables: Record<string, string> = {};
  for (const [k, v] of Object.entries(step.variables ?? {})) {
    variables[k] = resolveTokens(v, ctx.context, ctx.isAdmin);
  }
  if (ctx.dryRun) return { output: { would: 'agent', agent: step.agent, question } };
  const traeger = currentCostBearer();
  const r = await starteAgent(step.agent, {
    question,
    variables,
    person: traeger?.bearer && traeger.bearer !== UNKNOWN_BEARER ? traeger.bearer : 'aktion',
    appId: stepScope(ctx).appId ?? null,
  });
  let data: unknown = null;
  if (r.output_valid === true) {
    try {
      data = JSON.parse(r.answer);
    } catch {
      data = null;
    }
  }
  return {
    output: {
      answer: r.answer,
      data,
      runId: r.run_id,
      approvals: r.approvals,
      agentPath: r.agent_path,
      toolCalls: r.tool_calls.length,
      finishReason: r.finish_reason,
    },
  };
});

// ── ai_summarize ───────────────────────────────────────────────────────────────
registerStep<AiSummarizeStep>('ai_summarize', async (step, ctx) => {
  ctx.context.vars = ctx.vars;
  const rows = readRows(ctx, step.sourceKey);
  if (ctx.dryRun) return { output: { would: 'ai_summarize', rows: rows.length } };
  const prompt = resolveTokens(step.promptTemplate, ctx.context, ctx.isAdmin);
  const out = await summarizeRows(rows, {
    ...stepScope(ctx),
    prompt,
    sprache: spracheAusKontext(ctx.context),
    ...(step.maxTokens !== undefined ? { maxTokens: step.maxTokens } : {}),
    ...(step.model ? { model: step.model } : {}),
  });
  return { output: out };
});

// ── knowledge_check ──────────────────────────────────────────────────────────
// The check run of the content gardener (ADR 0347): fetch open section pairs from Core, have each
// pair judged, return the judgments. Changes no note; no model call in a test run.
registerStep<KnowledgeCheckStep>('knowledge_check', async (step, ctx) => {
  ctx.context.vars = ctx.vars;
  const { appId } = stepScope(ctx);
  const collection = resolveTokens(step.collection, ctx.context, ctx.isAdmin).trim();
  const model = step.model ? resolveTokens(step.model, ctx.context, ctx.isAdmin).trim() : '';
  if (!step.httpConnectorId) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'knowledge_check needs an HTTP connector to Morfira Core'
    );
  }
  if (!collection) throw new AppError(400, 'BAD_REQUEST', 'knowledge_check needs a collection');
  if (!appId) throw new AppError(400, 'BAD_REQUEST', 'knowledge_check runs only inside an app');
  if (ctx.dryRun) {
    return { output: { would: 'knowledge_check', collection, limit: step.limit } };
  }
  const result = await checkKnowledge({
    appId,
    connectorId: step.httpConnectorId,
    collection,
    limit: step.limit,
    sprache: spracheAusKontext(ctx.context),
    ...(model ? { model } : {}),
  });
  return { output: result };
});
