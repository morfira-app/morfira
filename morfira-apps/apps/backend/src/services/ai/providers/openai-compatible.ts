import { AppError } from '../../../middleware/error-handler.js';
import { anbieterFehler } from '../anbieter-fehler.js';
import { endUserHeaders } from '../end-user-context.js';
import { currentRequestId } from '../../request-context.js';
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
  LlmProvider,
  LlmToolCall,
  LlmUsage,
} from './types.js';

/**
 * OpenAI-compatible LLM driver. Talks to every gateway that implements the OpenAI Chat Completions
 * API: **Morfira Core** as a self-hosted, sovereign backend, a local Ollama/vLLM — and likewise
 * **OpenRouter** as access to third-party models. That is exactly why it stays one driver and is not
 * copied per provider: what distinguishes OpenRouter from Core is base URL, key and two headers —
 * so **configuration**, not code (coding rule 15d, anti-pattern "second hard-wired provider next to
 * the registry").
 *
 * Since migration 108 the driver is a factory: every connection gets its own instance with its own
 * base URL and its own key. No SDK — plain `fetch` (no additional dependency).
 */

/** Without a setting: generous, because a local model takes seconds to load into VRAM at the first token. */
const DEFAULT_TIMEOUT_MS = 120_000;
/**
 * Output limit of an agent turn when the connection names none — the same as in the Anthropic driver
 * (ADR 0271, 0323). Until 2026-10 this was 4,096: via OpenRouter the build assistant hit the limit
 * twice in a row when it wanted to write an action with the whole e-invoice chain (test bench R1,
 * run 395) — with Claude directly the same turn would have fit. Whoever runs a model with a smaller
 * context sets `agentMaxTokens` on the connection.
 */
export const DEFAULT_AGENT_MAX_TOKENS = 16_000;
const DEFAULT_CHAT_MAX_TOKENS = 1024;

interface OpenAiToolCall {
  id: string;
  function: { name: string; arguments: string };
}
interface OpenAiMessage {
  role: string;
  content: string | null;
  tool_calls?: OpenAiToolCall[];
}
interface OpenAiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  /**
   * What the call cost. OpenRouter: credits (= US dollars), without `currency`; Morfira Core:
   * in `currency` (Core ADR-071, euro), only if its model has a price.
   */
  cost?: number;
  /** The currency of `cost` (Morfira Core) — if absent, it is OpenRouter's US dollars. */
  currency?: string;
  /** OpenRouter with its own provider key (BYOK): what the provider itself charged. */
  is_byok?: boolean;
  cost_details?: { upstream_inference_cost?: number | null };
  /** OpenRouter: cache tokens read and newly written (both included in `prompt_tokens`). */
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
}
interface OpenAiResponse {
  choices?: Array<{ message?: OpenAiMessage; finish_reason?: string | null }>;
  usage?: OpenAiUsage;
}

/** The currency of OpenRouter's `usage.cost`: credits that are 1:1 US dollars. */
const OPENROUTER_CURRENCY = 'USD';

/**
 * "Morfira counts this call itself" (ADR 0463, Core ADR-071): Core books a call with this header
 * under the origin `apps` and does **not** hand it out when its own runs are collected — otherwise
 * every call Apps → Core would appear twice in `ai_usage`. It is true for every call of this driver
 * (each one runs through the counting point `llm-client.ts`); it is sent only to an own installation
 * (`eigeneAnlage`), a third-party provider gets no header from us.
 */
export const MORFIRA_USAGE_HEADER = 'X-Morfira-Usage';
export const MORFIRA_USAGE_VALUE = 'apps';

/** A currency as the provider reports it — only ISO 4217 codes count. */
const WAEHRUNG = /^[A-Z]{3}$/;

/**
 * Maps the gateway's OpenAI-format usage onto the neutral `LlmUsage` (absent → undefined).
 *
 * The driver carries `cost` along instead of discarding it (ADR 0180): OpenRouter reports in every
 * response what the call cost — that is more accurate than any price table Apps could maintain. With
 * its own provider key (`is_byok`), `cost` contains only OpenRouter's fee; the provider's bill is
 * then in `cost_details.upstream_inference_cost` and belongs with it. Without `is_byok` it is already
 * included in `cost` and must not count twice. Since Core ADR-071, Morfira Core reports the same
 * field with `currency` (euro), computed from its model price — the counting point thus books it as
 * "reported by the provider" (ADR 0463). Local gateways and a Core model without a price report no
 * cost — then the field is absent.
 */
function toUsage(usage: OpenAiUsage | undefined): LlmUsage | undefined {
  if (!usage) return undefined;
  const out: LlmUsage = {
    inputTokens: usage.prompt_tokens ?? 0,
    outputTokens: usage.completion_tokens ?? 0,
  };
  if (typeof usage.cost === 'number' && Number.isFinite(usage.cost)) {
    const upstream = usage.cost_details?.upstream_inference_cost;
    const byok = usage.is_byok === true && typeof upstream === 'number' ? upstream : 0;
    out.cost = usage.cost + byok;
    // Core names its currency (ADR-071); OpenRouter does not — there it is credits = US dollars.
    out.currency =
      typeof usage.currency === 'string' && WAEHRUNG.test(usage.currency)
        ? usage.currency
        : OPENROUTER_CURRENCY;
  }
  const cached = usage.prompt_tokens_details?.cached_tokens;
  if (typeof cached === 'number' && cached > 0) out.cachedInputTokens = cached;
  const written = usage.prompt_tokens_details?.cache_write_tokens;
  if (typeof written === 'number' && written > 0) out.cacheWriteTokens = written;
  return out;
}

/**
 * Prompt caching for agent loops (ADR 0250).
 *
 * One step of the build assistant sends ≈ 20k tokens of tools and system prompt along — three to four
 * times per data question, dozens of times in a build run, plus the growing history. Without a
 * mark every step pays for all of it in full. Anthropic models cache only what is marked; via
 * OpenRouter that works with `cache_control` on a content part (measured 2026-10-09: the second
 * call read 6,816 tokens for $0.0014 instead of $0.0171). Other providers there cache on their own.
 *
 * Two marks (Anthropic allows four): on the system prompt — the tools come before it and are included
 * — and on the **last** message. This mark moves along; the next step finds the previous step's
 * state again as a prefix. Only for agent loops: a single call would pay a quarter more for writing
 * without ever reading.
 *
 * Only for `anthropic/…` (OpenRouter model names): Core, Ollama or vLLM should not receive content
 * parts with unknown keys.
 */
export function nutztCacheMarken(model: string): boolean {
  return /^anthropic\//.test(model);
}

const MARKE = { type: 'ephemeral' } as const;

/** Sets the mark on the last content part of a message; text becomes a content part for that. */
function markiert(msg: unknown): unknown {
  if (!msg || typeof msg !== 'object') return msg;
  const m = msg as Record<string, unknown>;
  const content = m['content'];
  if (typeof content === 'string' && content.length > 0) {
    return { ...m, content: [{ type: 'text', text: content, cache_control: MARKE }] };
  }
  if (Array.isArray(content) && content.length > 0) {
    const letzter = content[content.length - 1] as Record<string, unknown>;
    return { ...m, content: [...content.slice(0, -1), { ...letzter, cache_control: MARKE }] };
  }
  return msg;
}

/** Marks on the system prompt (first message) and the last message — otherwise unchanged. */
export function mitCacheMarken(messages: unknown[]): unknown[] {
  if (messages.length === 0) return messages;
  const out = [...messages];
  out[0] = markiert(out[0]);
  const letzte = out.length - 1;
  if (letzte > 0) {
    const rolle = (out[letzte] as { role?: unknown }).role;
    // An assistant turn with `tool_calls` often has no text; the loop ends with user or tool
    // messages anyway.
    if (rolle === 'user' || rolle === 'tool') out[letzte] = markiert(out[letzte]);
  }
  return out;
}

/** Maps neutral chat content (string or multimodal blocks) onto the OpenAI content format. */
function toOpenAiContent(content: string | LlmContentBlock[]): unknown {
  if (typeof content === 'string') return content;
  return content.map((b) => {
    if (b.type === 'image') {
      return { type: 'image_url', image_url: { url: `data:${b.mediaType};base64,${b.base64}` } };
    }
    if (b.type === 'document') {
      // chat/completions has no portable PDF block — degrade to a text marker (text path is primary).
      return { type: 'text', text: '[Dokument]' };
    }
    return { type: 'text', text: b.text };
  });
}

/**
 * The note that accompanies a tool's images as a user message of their own (ADR 0490). An
 * OpenAI-compatible gateway accepts only text in a `tool` message; the images therefore follow right
 * behind it, with the ID of the call they belong to.
 */
export function bilderHinweis(toolCallIds: string[]): string {
  return `[Images returned by tool call ${toolCallIds.join(', ')} — part of that tool result.]`;
}

/** Maps the neutral agent conversation onto OpenAI messages (raw assistant turns pass through). */
export function toOpenAiMessages(messages: LlmAgentMessage[]): unknown[] {
  return messages.flatMap((m): unknown[] => {
    if ('toolResults' in m) {
      const werkzeug: unknown[] = m.toolResults.map((r) => ({
        role: 'tool',
        tool_call_id: r.toolUseId,
        content: r.content,
      }));
      const mitBild = m.toolResults.filter((r) => r.images && r.images.length > 0);
      if (mitBild.length === 0) return werkzeug;
      // Images first, the note last: this way the cache mark (ADR 0250) lands on the text.
      return [
        ...werkzeug,
        {
          role: 'user',
          content: [
            ...mitBild.flatMap((r) =>
              (r.images ?? []).map((b) => ({
                type: 'image_url',
                image_url: { url: `data:${b.mediaType};base64,${b.base64}` },
              }))
            ),
            { type: 'text', text: bilderHinweis(mitBild.map((r) => r.toolUseId)) },
          ],
        },
      ];
    }
    if ('raw' in m) {
      // The assistant turn we previously stored verbatim (carries tool_calls for the round-trip).
      return [m.raw];
    }
    return [{ role: m.role, content: m.text }];
  });
}

function safeParseArgs(args: string): unknown {
  try {
    return args ? JSON.parse(args) : {};
  } catch {
    return {};
  }
}

function parseToolCalls(msg: OpenAiMessage): LlmToolCall[] {
  if (!msg.tool_calls) return [];
  return msg.tool_calls.map((tc) => ({
    id: tc.id,
    name: tc.function.name,
    input: safeParseArgs(tc.function.arguments),
  }));
}

function firstMessage(data: OpenAiResponse): OpenAiMessage {
  return data.choices?.[0]?.message ?? { role: 'assistant', content: '' };
}

/** Builds the provider instance of a connection — everything configurable lives in the closure. */
export function createOpenAiCompatibleProvider(cfg: LlmConnectionConfig): LlmProvider {
  const baseUrl = cfg.baseUrl?.replace(/\/$/, '') ?? '';
  const timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const agentMaxTokens = cfg.agentMaxTokens ?? DEFAULT_AGENT_MAX_TOKENS;
  const chatMaxTokens = cfg.chatMaxTokens ?? DEFAULT_CHAT_MAX_TOKENS;

  function requireBaseUrl(): string {
    if (!baseUrl) {
      throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI is not configured (missing base URL)');
    }
    return baseUrl;
  }

  /**
   * Server key, the connection's extra headers — and **only if expressly allowed** the end user's
   * identity (ADR-018). Morfira Core needs it to decide fail-closed what this person may see; a
   * third-party cloud provider would get a name and group membership for no reason. That is why
   * forwarding is a property of the connection, not an automatism.
   */
  function authHeaders(): Record<string, string> {
    const id = currentRequestId();
    // An own installation: the connection to Core (`forwardEndUser`) or one that stays in the house
    // (ADR 0463). Only there go the ID of the own request (ADR 0144, E6) and the statement that
    // Morfira counts the call itself — a third-party cloud provider would get both for no reason.
    const eigen = cfg.forwardEndUser === true || cfg.eigeneAnlage === true;
    return {
      ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}),
      ...(cfg.headers ?? {}),
      // The identity stays bound to `forwardEndUser` — only Core needs it (ADR-018).
      ...(cfg.forwardEndUser ? endUserHeaders() : {}),
      ...(eigen && id ? { 'X-Request-Id': id } : {}),
      ...(eigen ? { [MORFIRA_USAGE_HEADER]: MORFIRA_USAGE_VALUE } : {}),
    };
  }

  /**
   * `fetch` with an overall timeout. If the call aborts because of it, a clean 504 is thrown (instead
   * of hanging indefinitely) — Node `fetch` has no overall timeout of its own.
   */
  async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted) {
        throw new AppError(
          504,
          'AI_TIMEOUT',
          `LLM gateway did not respond within ${timeoutMs / 1000}s`
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function post(body: Record<string, unknown>): Promise<OpenAiResponse> {
    const res = await fetchWithTimeout(`${requireBaseUrl()}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      // Sanitized (ADR 0248): with OpenRouter the body carried the key's management link.
      throw anbieterFehler(res.status, await res.text().catch(() => ''), 'chat/completions');
    }
    return (await res.json()) as OpenAiResponse;
  }

  /**
   * Streaming variant of `post`: sets `stream: true`, reads the OpenAI SSE chunks
   * (`data: {choices:[{delta:{content}}]}` … `data: [DONE]`), calls `onDelta` per text delta and at
   * the end returns the full text + token usage.
   *
   * Timeout here is an **idle** timeout: it aborts only if the gateway delivers no data at all within
   * the deadline — a healthy long stream is not cut off, a stalling one is.
   */
  async function postStream(
    body: Record<string, unknown>,
    onDelta: (text: string) => void
  ): Promise<{ text: string; usage?: LlmUsage; sources?: unknown }> {
    const controller = new AbortController();
    let timer = setTimeout(() => controller.abort(), timeoutMs);
    const resetIdle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), timeoutMs);
    };
    const timedOut = () =>
      new AppError(504, 'AI_TIMEOUT', `LLM gateway stalled (no data within ${timeoutMs / 1000}s)`);

    let res: Response;
    try {
      res = await fetch(`${requireBaseUrl()}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...authHeaders(),
        },
        // `include_usage`: a pure OpenAI endpoint reports a stream's consumption only on request —
        // without it a streamed chat stood there without numbers. Core ignores unknown
        // fields (`extra="ignore"`) and sends its usage frame anyway, OpenRouter always delivers it;
        // the setting does neither of them any harm.
        body: JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } }),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (controller.signal.aborted) throw timedOut();
      throw err;
    }
    if (!res.ok || !res.body) {
      clearTimeout(timer);
      // Sanitized (ADR 0248): with OpenRouter the body carried the key's management link.
      throw anbieterFehler(res.status, await res.text().catch(() => ''), 'chat/completions');
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    let usage: LlmUsage | undefined;
    // Core sends the citations as a frame of their own before the text begins (gateway `_sse`).
    let sources: unknown;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        resetIdle(); // Daten erhalten → Idle-Frist neu starten.
        buffer += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const line = buffer
            .slice(0, sep)
            .split('\n')
            .find((l) => l.startsWith('data:'));
          buffer = buffer.slice(sep + 2);
          if (!line) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]')
            return {
              text: full,
              ...(usage ? { usage } : {}),
              ...(sources !== undefined ? { sources } : {}),
            };
          try {
            const chunk = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: OpenAiUsage;
              sources?: unknown;
            };
            // Core sends the usage as a final frame of its own (choices:[] + usage) — take it along.
            if (chunk.usage) usage = toUsage(chunk.usage);
            if (chunk.sources !== undefined) sources = chunk.sources;
            const delta = chunk.choices?.[0]?.delta?.content;
            if (delta) {
              full += delta;
              onDelta(delta);
            }
          } catch {
            // Keep-alive/comment frame without JSON — ignore.
          }
        }
      }
    } catch (err) {
      if (controller.signal.aborted) throw timedOut();
      throw err;
    } finally {
      clearTimeout(timer);
    }
    return {
      text: full,
      ...(usage ? { usage } : {}),
      ...(sources !== undefined ? { sources } : {}),
    };
  }

  /**
   * Extension fields for Morfira Core, bound to the same condition as the identity:
   * `forwardEndUser` marks the connection as an "own installation" (ADR 0156). `session_id` is an
   * unknown field for a third-party gateway — and for a third-party provider an ID with which it
   * could link requests of the same person.
   */
  function eigeneAnlage(params: LlmChatParams): Record<string, unknown> {
    return cfg.forwardEndUser && params.sessionId ? { session_id: params.sessionId } : {};
  }

  /**
   * Turn off the model's thinking (ADR 0550) — as with the Anthropic driver, without a setting
   * `off` applies (ADR 0492): the platform's limits are calculated for answers, not for thinking
   * blocks. Only if the connection says **how** its service turns it off; otherwise nothing goes
   * along, because a service that does not know the field must not fail on it.
   */
  function ohneNachdenken(params: LlmChatParams): Record<string, unknown> {
    if (params.denken === 'modell') return {};
    if (cfg.denkenAus === 'reasoning_effort') return { reasoning_effort: 'none' };
    if (cfg.denkenAus === 'enable_thinking') {
      return { chat_template_kwargs: { enable_thinking: false } };
    }
    return {};
  }

  /** Model of the call, otherwise the connection's default model. */
  const modelOf = (m: string | undefined): string => m ?? cfg.defaultModel ?? 'default';

  return {
    isConfigured(): boolean {
      return Boolean(baseUrl);
    },

    async listModels(): Promise<Array<{ id: string; kind: 'model' | 'setup' }>> {
      const res = await fetchWithTimeout(`${requireBaseUrl()}/models`, { headers: authHeaders() });
      if (!res.ok) throw anbieterFehler(res.status, await res.text().catch(() => ''), 'models');
      const body = (await res.json()) as { data?: Array<{ id?: unknown; owned_by?: unknown }> };
      // Core's gateway lists models AND setups (ADR-002); `owned_by` tells them apart. A setup slug
      // travels like a model name and is resolved server-side into the setup (model+tools+prompt+RAG).
      // Gateways without `owned_by` (e.g. OpenRouter) thus simply deliver nothing but "model" entries.
      return (body.data ?? [])
        .map((m) => ({
          id: String(m.id ?? ''),
          kind: String(m.owned_by ?? '').includes('setup')
            ? ('setup' as const)
            : ('model' as const),
        }))
        .filter((m) => m.id.length > 0);
    },

    async createAgentMessage(params: LlmAgentParams): Promise<LlmAgentTurn> {
      const model = modelOf(params.model);
      const messages = [
        { role: 'system', content: params.system },
        ...toOpenAiMessages(params.messages),
      ];
      const data = await post({
        model,
        messages: nutztCacheMarken(model) ? mitCacheMarken(messages) : messages,
        tools: params.tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            ...(t.description ? { description: t.description } : {}),
            parameters: t.input_schema,
          },
        })),
        tool_choice: 'auto',
        max_tokens: agentMaxTokens,
      });
      const msg = firstMessage(data);
      const usage = toUsage(data.usage);
      return {
        text: typeof msg.content === 'string' ? msg.content : '',
        toolCalls: parseToolCalls(msg),
        raw: msg,
        ...(usage ? { usage } : {}),
        ...(data.choices?.[0]?.finish_reason === 'length' ? { truncated: true } : {}),
      };
    },

    async createChatMessage(params: LlmChatParams): Promise<LlmChatResult> {
      const data = await post({
        ...eigeneAnlage(params),
        ...ohneNachdenken(params),
        model: modelOf(params.model),
        messages: [
          { role: 'system', content: params.system },
          ...params.messages.map((m) => ({ role: m.role, content: toOpenAiContent(m.content) })),
        ],
        max_tokens: params.maxTokens ?? chatMaxTokens,
        temperature: params.temperature ?? 0.7,
      });
      const msg = firstMessage(data);
      const usage = toUsage(data.usage);
      // `council` is a non-standard extension of Morfira Core (Core ADR-020) — like
      // `tool_calls`/`agent_path` there. Third-party gateways do not deliver it; then the field is
      // absent, and every caller except the `council` step does not notice anyway.
      const council = (data as { council?: unknown }).council;
      // Likewise a Core extension: the citations of the RAG answer (Core ADR-026).
      const sources = (data as { sources?: unknown }).sources;
      return {
        text: typeof msg.content === 'string' ? msg.content : '',
        ...(usage ? { usage } : {}),
        ...(data.choices?.[0]?.finish_reason === 'length' ? { truncated: true } : {}),
        ...(council !== undefined && council !== null ? { council } : {}),
        ...(sources !== undefined && sources !== null ? { sources } : {}),
      };
    },

    async createChatStream(params: LlmChatParams, onDelta: LlmChatDelta): Promise<LlmChatResult> {
      const { text, usage, sources } = await postStream(
        {
          ...eigeneAnlage(params),
          ...ohneNachdenken(params),
          model: modelOf(params.model),
          messages: [
            { role: 'system', content: params.system },
            ...params.messages.map((m) => ({ role: m.role, content: toOpenAiContent(m.content) })),
          ],
          max_tokens: params.maxTokens ?? chatMaxTokens,
          temperature: params.temperature ?? 0.7,
        },
        onDelta
      );
      return { text, ...(usage ? { usage } : {}), ...(sources !== undefined ? { sources } : {}) };
    },
  };
}

registerLlmProvider('openai-compatible', createOpenAiCompatibleProvider, {
  needsBaseUrl: true,
  canListModels: true,
});
