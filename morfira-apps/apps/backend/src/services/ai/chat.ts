import type { ContextTree } from '@morfira/types';
import type { AiContextSource } from '@morfira/zod-schemas';

import { runDataSourceQuery } from '../data-source.js';
import { listCollectionSchemas, queryRecords } from '../records/record-store.js';
import { logger } from '../../logger.js';
import { antwortIn, sprachName, spracheAusKontext } from './antwort-sprache.js';
import { createChatMessage, createChatStream, type LlmScope } from './llm-client.js';
import type { LlmChatDelta, LlmUsage } from './providers/types.js';

/**
 * Runtime AI chat/summary service for the `ai-chat` / `ai-summary` page elements (separate from the
 * admin builder agent in `agent.ts`). It resolves each admin-authored context source **read-only**
 * (local pool or connector, `isAdmin=false` token resolution), folds the rows into the system
 * prompt, and runs a single tool-less completion. There is **no** write path — runtime users can
 * never mutate through the LLM.
 */

const MAX_CONTEXT_ROWS = 200;

export interface RunChatOptions {
  /** Already resolved — the route loads it from the element configuration (ADR 0178). */
  systemPrompt?: string;
  contextSources?: AiContextSource[];
  messages: { role: 'user' | 'assistant'; content: string }[];
  context: ContextTree;
  maxTokens?: number;
  temperature?: number;
  model?: string;
  /** ID of the conversation — Morfira Core keeps the history from which harvesting happens later. */
  sessionId?: string;
  /**
   * The kind in the usage record (ADR 0180): `fill` if the table lets a column be filled,
   * otherwise `chat`. The route knows — it knows the element that asks.
   */
  usageKind?: 'chat' | 'fill';
}

/** Resolve all context sources in parallel (Coding-Regel 26) into one labelled context block. */
async function buildContextText(
  sources: AiContextSource[] | undefined,
  context: ContextTree
): Promise<string> {
  if (!sources || sources.length === 0) return '';
  const parts = await Promise.all(
    sources.map(async (source, index) => {
      const label = source.label || `Source ${index + 1}`;
      // `schema` (R10): the tables of this app (+ optional sample rows) without a hand-written
      // query — never the catalog of the platform DB (ADR 0204).
      if (source.type === 'schema') {
        try {
          return `### ${label}\n${await buildSchemaContext(context, source.maxTables, source.maxRows)}`;
        } catch (err) {
          console.warn(`AI schema context ${index} failed:`, err);
          return `### ${label}\n(schema could not be loaded)`;
        }
      }
      if (!source.query) return '';
      const dataSource: Record<string, unknown> = { type: 'sql', query: source.query };
      if (source.type === 'external_sql' && source.connectorId) {
        dataSource['type'] = 'external';
        dataSource['connectionId'] = source.connectorId;
      }
      try {
        // Runtime user → isAdmin=false (no raw SQL), read-only enforced.
        const { rows } = await runDataSourceQuery(dataSource, context, false, false, true);
        const capped = (rows ?? []).slice(0, MAX_CONTEXT_ROWS);
        return `### ${label}\n\`\`\`json\n${JSON.stringify(capped, null, 2)}\n\`\`\``;
      } catch (err) {
        console.warn(`AI context source ${index} failed:`, err);
        return `### ${label}\n(data could not be loaded)`;
      }
    })
  );
  const joined = parts.filter(Boolean).join('\n\n');
  return joined ? `\n\n## Context data\n${joined}` : '';
}

/**
 * Markdown overview of the **tables of this app** (collections with fields and type, optionally with
 * sample rows) for the `schema` source.
 *
 * It used to be the catalog of the whole platform database including samples (`SELECT * FROM
 * "schema"."tabelle"`): alphabetically first came `app.ai_budget`, `app.ai_conversation`, … — the
 * conversations of all users of all apps, triggered by a viewer (ADR 0204). Now the
 * source reads only what the app itself keeps as tables, via the same record store as its pages.
 */
async function buildSchemaContext(
  context: ContextTree,
  maxTables = 10,
  maxRows = 0
): Promise<string> {
  const appId = context.app.APP_ID;
  const schemas = (await listCollectionSchemas(appId)).slice(0, maxTables);
  if (schemas.length === 0) return '(This app keeps no tables.)';
  const blocks = await Promise.all(
    schemas.map(async (schema) => {
      const cols = schema.fields.map((f) => `${f.name} (${f.type})`).join(', ');
      let sample = '';
      if (maxRows > 0) {
        try {
          const rows = await queryRecords(appId, schema.collection, { limit: Number(maxRows) });
          if (rows.length > 0) sample = `\n\`\`\`json\n${JSON.stringify(rows, null, 2)}\n\`\`\``;
        } catch (err) {
          // A failed sample must not lose the field overview.
          logger.warn({ err, collection: schema.collection }, 'AI schema sample failed');
        }
      }
      return `**${schema.collection}**: ${cols || '(no fields)'}${sample}`;
    })
  );
  return blocks.join('\n\n');
}

/**
 * The answer language under a system prompt the admin wrote (Mehrsprachigkeit AP9). Their prompt
 * wins where it names a language itself ("always answer in English"); otherwise the person reads
 * the answer in their language. Pure — also used by the council element.
 */
export function antwortSpracheZuEigenemPrompt(sprache: string): string {
  return `Unless the instructions above name another language, answer in ${sprachName(sprache)}.`;
}

/** Build the system prompt (admin prompt + resolved read-only context block) shared by both paths. */
async function buildChatRequest(opts: RunChatOptions): Promise<{
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  maxTokens?: number;
  temperature?: number;
  model?: string;
  sessionId?: string;
}> {
  const contextText = await buildContextText(opts.contextSources, opts.context);
  // A person reads the answer: in their language (`sys.LOCALE`, ADR 0589), said explicitly.
  const sprache = spracheAusKontext(opts.context);
  const eigener = opts.systemPrompt?.trim();
  const system =
    (eigener
      ? `${eigener}\n\n${antwortSpracheZuEigenemPrompt(sprache)}`
      : `You are a helpful assistant for the data provided. ${antwortIn(sprache)}`) + contextText;
  return {
    system,
    messages: opts.messages.map((m) => ({ role: m.role, content: m.content })),
    ...(opts.maxTokens !== undefined ? { maxTokens: opts.maxTokens } : {}),
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(opts.model ? { model: opts.model } : {}),
    ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
  };
}

/**
 * Which app the call comes from — helps decide which LLM connection applies (migration 108):
 * an app-specific connection beats the global one. The app is already in the ContextTree.
 */
function chatScope(opts: RunChatOptions): LlmScope {
  const appId = opts.context.app['APP_ID'];
  const kind = opts.usageKind ?? 'chat';
  return typeof appId === 'number' && appId > 0 ? { appId, kind } : { kind };
}

export async function runChat(
  opts: RunChatOptions
): Promise<{ reply: string; usage?: LlmUsage; sources?: unknown; truncated?: true }> {
  const { text, usage, sources, truncated } = await createChatMessage(
    await buildChatRequest(opts),
    'chat',
    chatScope(opts)
  );
  return {
    reply: text,
    ...(usage ? { usage } : {}),
    ...(sources !== undefined ? { sources } : {}),
    // Ended at the output limit (ADR 0496): a human reads the response — it stays and
    // is marked; the run log notes `output_limit`.
    ...(truncated ? { truncated: true as const } : {}),
  };
}

/** Streaming variant: calls `onDelta` per text delta and delivers total text + token usage at the end. */
export async function runChatStream(
  opts: RunChatOptions,
  onDelta: LlmChatDelta
): Promise<{ reply: string; usage?: LlmUsage; sources?: unknown; truncated?: true }> {
  const { text, usage, sources, truncated } = await createChatStream(
    await buildChatRequest(opts),
    onDelta,
    'chat',
    chatScope(opts)
  );
  return {
    reply: text,
    ...(usage ? { usage } : {}),
    ...(sources !== undefined ? { sources } : {}),
    // Ended at the output limit (ADR 0496): a human reads the response — it stays and
    // is marked; the run log notes `output_limit`.
    ...(truncated ? { truncated: true as const } : {}),
  };
}
