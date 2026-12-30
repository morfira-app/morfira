import Anthropic from '@anthropic-ai/sdk';
import { AppError } from '../../../middleware/error-handler.js';
import { alsAnbieterFehler } from '../anbieter-fehler.js';
import { registerLlmProvider } from './registry.js';
import type {
  LlmAgentMessage,
  LlmAgentParams,
  LlmAgentTurn,
  LlmChatDelta,
  LlmChatParams,
  LlmChatResult,
  LlmConnectionConfig,
  LlmContentBlock,
  LlmListPrice,
  LlmProvider,
  LlmUsage,
} from './types.js';

/**
 * Anthropic driver. The API key comes from the connection (resolved via the secrets seam, G1);
 * since migration 108 the driver is a factory instead of a module singleton, so that several
 * connections with their own keys can exist side by side. System prompt + tool list form the stable
 * cache prefix (render order tools → system → messages), `cache_control` on the system block caches
 * both across turns.
 */
const FALLBACK_MODEL = 'claude-opus-4-8';

/**
 * True only for models that still accept sampling parameters (`temperature`/`top_p`/`top_k`): the
 * generation up to Opus/Sonnet 4.6 and Haiku 4.5 including Claude 3. All later ones — Opus 4.7/4.8/5/5.5,
 * Sonnet 5/5.5, Haiku 5.5, Fable — reject them with HTTP 400 ("`temperature` is deprecated for
 * this model"). The list deliberately names the **old** models: it used to be a list of the
 * rejecters, and every newly released model failed until someone added it. An unknown name therefore
 * gets no temperature — for an old model that costs only the default 0.7.
 * Prefixes like `anthropic/` or `anthropic.` (gateways, Bedrock) and date suffixes do not count.
 */
export function acceptsSampling(model: string): boolean {
  const id = model.replace(/^.*[/.](?=claude-)/, '');
  return (
    /^claude-3/.test(id) || /^claude-(?:opus|sonnet|haiku)-4(?:[-.][0-6])?(?:-\d{8})?$/.test(id)
  );
}

/**
 * "As little thinking as possible" per model (ADR 0492, `LlmChatParams.denken`). Models from 5 on
 * think adaptively when nothing is specified, and the thinking blocks count toward `max_tokens` — the
 * test bench's image verdict hit its limit in 25 of 27 cases with Sonnet 5.5. Turning it off works
 * differently per model (source: Anthropic docs, migration guide Sonnet 5.5 / Opus 5.5, as of 2026-11):
 *
 * - **Sonnet 5.5**: `{type: "disabled"}` is a 400; the way is `{type: "between_tools"}` (no
 *   extended thinking; only up to effort `high`, the default; no further field next to it).
 * - **Opus 5 / Sonnet 5 / Haiku 5.5**: `{type: "disabled"}` (up to effort `high`).
 * - **Opus 5.5, Fable, Mythos**: thinking cannot be turned off — lowest effort `low`.
 * - **Up to 4.8 and Claude 3**: without a setting the model does not think — nothing to send.
 *
 * An unknown name gets nothing: better the default behavior than a 400.
 */
export function ohneDenken(
  model: string
): Pick<Anthropic.MessageCreateParamsNonStreaming, 'thinking' | 'output_config'> {
  const id = model.replace(/^.*[/.](?=claude-)/, '').replace(/-\d{8}$/, '');
  if (id === 'claude-sonnet-5-5') {
    // The SDK (0.102) does not know the type yet; the API accepts it as a plain value.
    return { thinking: { type: 'between_tools' } as unknown as Anthropic.ThinkingConfigParam };
  }
  if (/^claude-(?:opus-5|sonnet-5|haiku-5-5)$/.test(id)) return { thinking: { type: 'disabled' } };
  if (/^claude-(?:opus-5-5|fable-5(?:-\d+)?|mythos-5(?:-\d+)?)$/.test(id)) {
    return { output_config: { effort: 'low' } };
  }
  return {};
}

/** An image as a base64 source — the same block as in chat (vision, document extraction). */
function bildBlock(b: { mediaType: string; base64: string }): Anthropic.ImageBlockParam {
  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: b.mediaType as Anthropic.Base64ImageSource['media_type'],
      data: b.base64,
    },
  };
}

const MARKE = { type: 'ephemeral' } as const;

/**
 * Maps the neutral history onto Anthropic (raw turns unchanged) — **append only**.
 *
 * - **Images of a tool** (ADR 0490) sit in the `tool_result` itself, behind its text.
 * - **User text always as a block**, never as a string: the last message carries the cache mark
 *   and must be a block for that. If the same message switched back to a string in the next step,
 *   that would be a change to the history — and it binds every later thinking block for the models
 *   from Sonnet/Opus 5.5 on (400 in the next step). A mark, by contrast, may move.
 * - **Cache mark on the last message** (like ADR 0250 for OpenRouter): without it every step paid
 *   for the whole history in full — including every image that once sits in it. With it the next
 *   step reads the previous step's state at a tenth. Two marks (system, last message) of four
 *   allowed.
 */
export function toAnthropicMessages(messages: LlmAgentMessage[]): Anthropic.MessageParam[] {
  const letzte = messages.length - 1;
  return messages.map((m, i): Anthropic.MessageParam => {
    const marke = i === letzte ? { cache_control: MARKE } : {};
    if ('toolResults' in m) {
      return {
        role: 'user',
        content: m.toolResults.map(
          (r, k): Anthropic.ToolResultBlockParam => ({
            type: 'tool_result',
            tool_use_id: r.toolUseId,
            content:
              r.images && r.images.length > 0
                ? [{ type: 'text', text: r.content }, ...r.images.map(bildBlock)]
                : r.content,
            ...(r.isError ? { is_error: true } : {}),
            ...(k === m.toolResults.length - 1 ? marke : {}),
          })
        ),
      };
    }
    if ('raw' in m) {
      return { role: 'assistant', content: m.raw as Anthropic.ContentBlock[] };
    }
    if (m.role === 'user') {
      return { role: 'user', content: [{ type: 'text', text: m.text, ...marke }] };
    }
    return { role: m.role, content: m.text };
  });
}

/**
 * Map the neutral chat content (plain string or multimodal blocks) onto Anthropic content. A string
 * passes through unchanged; image/document blocks become base64-source blocks for Vision/PDF input.
 */
function toAnthropicChatContent(
  content: string | LlmContentBlock[]
): string | Anthropic.ContentBlockParam[] {
  if (typeof content === 'string') return content;
  return content.map((b): Anthropic.ContentBlockParam => {
    if (b.type === 'text') return { type: 'text', text: b.text };
    if (b.type === 'document') {
      return {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: b.base64 },
      };
    }
    return bildBlock(b);
  });
}

function joinText(content: Anthropic.ContentBlock[]): string {
  return content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

/**
 * Maps Anthropic's usage onto the neutral `LlmUsage` (so Apps can see the token cost).
 *
 * With Anthropic, `input_tokens` is only the **uncached remainder**; cache tokens read and written
 * are listed alongside. The neutral contract counts them **in** `inputTokens` (like OpenRouter's
 * `prompt_tokens`) and reports them additionally — until ADR 0275 they were missing from every count.
 */
export function toUsage(usage: Anthropic.Usage | undefined): LlmUsage | undefined {
  if (!usage) return undefined;
  const gelesen = usage.cache_read_input_tokens ?? 0;
  const geschrieben = usage.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: usage.input_tokens + gelesen + geschrieben,
    outputTokens: usage.output_tokens,
    ...(gelesen > 0 ? { cachedInputTokens: gelesen } : {}),
    ...(geschrieben > 0 ? { cacheWriteTokens: geschrieben } : {}),
  };
}

/**
 * Anthropic's published list prices (USD per 1M tokens, as of 2026-12-21) — the fallback when the
 * operator maintains no price of their own (ADR 0275). Cache write = 1.25 × input (5-minute TTL, as
 * the driver marks it), cache read per model. Only what the source names is included; an unknown
 * model stays "without price" instead of guessed.
 */
const LISTENPREIS_STAND = '2026-12-21';
function listenpreis(input: number, output: number, cacheRead: number): LlmListPrice {
  return {
    inputPerMillion: input,
    outputPerMillion: output,
    cacheReadPerMillion: cacheRead,
    cacheWritePerMillion: input * 1.25,
    currency: 'USD',
    asOf: LISTENPREIS_STAND,
  };
}
export const ANTHROPIC_LIST_PRICES: Readonly<Record<string, LlmListPrice>> = {
  'claude-fable-5-1': listenpreis(10, 50, 0.25),
  'claude-fable-5': listenpreis(10, 50, 1),
  'claude-opus-5-5': listenpreis(4, 20, 0.2),
  'claude-opus-5': listenpreis(5, 25, 0.5),
  'claude-opus-4-8': listenpreis(5, 25, 0.5),
  'claude-opus-4-7': listenpreis(5, 25, 0.5),
  'claude-opus-4-6': listenpreis(5, 25, 0.5),
  // Cache hits on Opus 5.5 and Sonnet 5.5 cost 0.05 × input.
  'claude-sonnet-5-5': listenpreis(2, 10, 0.1),
  'claude-sonnet-5': listenpreis(2, 10, 0.2),
  'claude-sonnet-4-6': listenpreis(3, 15, 0.3),
  // Priced by prompt length: above 100,000 tokens (input, cache reads and cache writes of the
  // request) every price is five times as high. A builder turn with tools and history passes that
  // threshold more often than expected (15 of 109 calls in a model comparison of 2026-12).
  'claude-haiku-5-5': {
    ...listenpreis(0.1, 0.5, 0.01),
    longPrompt: {
      aboveInputTokens: 100_000,
      inputPerMillion: 0.5,
      outputPerMillion: 2.5,
      cacheReadPerMillion: 0.05,
      cacheWritePerMillion: 0.625,
    },
  },
  'claude-haiku-4-5': listenpreis(1, 5, 0.1),
};

/**
 * Output limit of an agent turn (ADR 0271). With `thinking: adaptive` and `effort: high`, thinking
 * and tool calls share this budget; at 8,000 a turn that wrote table configs for several pages
 * regularly ran into `max_tokens` (roofer demo, runs 322/323). 16,000 stays below the threshold from
 * which the SDK demands streaming for non-streamed calls (≈ 21,000).
 */
export const AGENT_MAX_TOKENS = 16_000;

/** Builds the provider instance of a connection — key and default model live in the closure. */
export function createAnthropicProvider(cfg: LlmConnectionConfig): LlmProvider {
  const client = cfg.apiKey ? new Anthropic({ apiKey: cfg.apiKey }) : null;

  function requireClient(): Anthropic {
    if (!client) {
      throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI is not configured (missing API key)');
    }
    return client;
  }

  /**
   * Model of the call, otherwise the connection's default model. Before, the driver **always** took
   * `AI_MODEL` and ignored `params.model` — the documented resolution chain (rule 15d) thus led
   * nowhere for Anthropic, and a model chosen per step had no effect.
   */
  const modelOf = (m: string | undefined): string => m ?? cfg.defaultModel ?? FALLBACK_MODEL;

  return {
    isConfigured(): boolean {
      return client !== null;
    },

    /**
     * The models this key reaches (`GET /v1/models`, newest first, all pages). Without the list the
     * selection offered only the connection's default model. Errors go out sanitized as with the
     * OpenAI-compatible driver — the connection test calls the list first.
     */
    async listModels(): Promise<Array<{ id: string; kind: 'model' | 'setup' }>> {
      const models: Array<{ id: string; kind: 'model' | 'setup' }> = [];
      try {
        for await (const m of requireClient().models.list({ limit: 100 })) {
          models.push({ id: m.id, kind: 'model' });
        }
      } catch (err) {
        throw alsAnbieterFehler(err, 'models');
      }
      return models;
    },

    async createAgentMessage(params: LlmAgentParams): Promise<LlmAgentTurn> {
      const response = await requireClient().messages.create({
        model: modelOf(params.model),
        max_tokens: AGENT_MAX_TOKENS,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'high' },
        system: [{ type: 'text', text: params.system, cache_control: { type: 'ephemeral' } }],
        tools: params.tools as Anthropic.Tool[],
        messages: toAnthropicMessages(params.messages),
      });
      const toolCalls =
        response.stop_reason === 'tool_use'
          ? response.content
              .filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
              .map((b) => ({ id: b.id, name: b.name, input: b.input }))
          : [];
      const usage = toUsage(response.usage);
      return {
        text: joinText(response.content),
        toolCalls,
        raw: response.content,
        ...(usage ? { usage } : {}),
        ...(response.stop_reason === 'max_tokens' ? { truncated: true } : {}),
      };
    },

    async createChatMessage(params: LlmChatParams): Promise<LlmChatResult> {
      const model = modelOf(params.model);
      const response = await requireClient().messages.create({
        model,
        max_tokens: params.maxTokens ?? 1024,
        ...(acceptsSampling(model) ? { temperature: params.temperature ?? 0.7 } : {}),
        // Without a setting no thinking of its own (ADR 0496): the callers' limits count without thinking blocks.
        ...(params.denken === 'modell' ? {} : ohneDenken(model)),
        system: [{ type: 'text', text: params.system, cache_control: { type: 'ephemeral' } }],
        messages: params.messages.map((m) => ({
          role: m.role,
          content: toAnthropicChatContent(m.content),
        })),
      });
      const usage = toUsage(response.usage);
      return {
        text: joinText(response.content),
        ...(usage ? { usage } : {}),
        ...(response.stop_reason === 'max_tokens' ? { truncated: true } : {}),
      };
    },

    async createChatStream(params: LlmChatParams, onDelta: LlmChatDelta): Promise<LlmChatResult> {
      const model = modelOf(params.model);
      const stream = requireClient().messages.stream({
        model,
        max_tokens: params.maxTokens ?? 1024,
        ...(acceptsSampling(model) ? { temperature: params.temperature ?? 0.7 } : {}),
        // Without a setting no thinking of its own (ADR 0496): the callers' limits count without thinking blocks.
        ...(params.denken === 'modell' ? {} : ohneDenken(model)),
        system: [{ type: 'text', text: params.system, cache_control: { type: 'ephemeral' } }],
        messages: params.messages.map((m) => ({
          role: m.role,
          content: toAnthropicChatContent(m.content),
        })),
      });
      stream.on('text', (delta: string) => onDelta(delta));
      const final = await stream.finalMessage();
      const usage = toUsage(final.usage);
      return {
        text: joinText(final.content),
        ...(usage ? { usage } : {}),
        ...(final.stop_reason === 'max_tokens' ? { truncated: true } : {}),
      };
    },
  };
}

registerLlmProvider('anthropic', createAnthropicProvider, {
  needsBaseUrl: false,
  canListModels: true,
  listPrices: ANTHROPIC_LIST_PRICES,
});
