/**
 * Provider-neutral LLM contract (G2, coding rule 15d). Covers both paths of the platform:
 * the tool-calling loop of the builder agent (`createAgentMessage`) and the tool-less
 * runtime chat (`createChatMessage` — ai-chat/ai-summary elements, AI action/workflow steps).
 * Deliberately no SDK types in the contract — every driver maps to its native format.
 */

/** Tool definition in JSON Schema wire format (structurally compatible with Anthropic/OpenAI tools). */
export interface LlmToolDef {
  name: string;
  description?: string;
  input_schema: { type: 'object'; [key: string]: unknown };
}

export interface LlmToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** An image as base64 (without `data:` prefix) — screenshot, scan. */
export interface LlmImage {
  mediaType: string;
  base64: string;
}

export interface LlmToolResult {
  toolUseId: string;
  content: string;
  isError?: boolean;
  /**
   * Images the tool shows to the model (ADR 0490: the photo from `look_at_page`). Every driver
   * places them in its format **with this** result: Anthropic in the `tool_result` block, an
   * OpenAI-compatible gateway as a user message directly behind the tool messages (there tool
   * messages carry only text). Whether an image may go out is decided by the facade.
   */
  images?: LlmImage[];
}

/**
 * A conversation message of the agent loop. The `raw` variant carries the provider-native
 * assistant-turn payload from `LlmAgentTurn.raw` back unchanged (e.g. thinking blocks that a
 * provider expects back in the tool loop) — the agent core treats it as opaque.
 */
export type LlmAgentMessage =
  | { role: 'user' | 'assistant'; text: string }
  | { role: 'assistant'; raw: unknown }
  | { role: 'user'; toolResults: LlmToolResult[] };

export interface LlmAgentParams {
  system: string;
  tools: LlmToolDef[];
  messages: LlmAgentMessage[];
  /** Model name (selectable by the caller). Empty ⇒ the driver takes the instance-wide default/env fallback. */
  model?: string;
  /**
   * ID of the conversation. With it Morfira Core files the exchange in its history — the
   * prerequisite for a person to later say "that was good, remember it" (Core
   * ADR-026). It travels tied to **the same** condition as the identity (`forwardEndUser`):
   * only the own installation keeps this history; a third-party provider would get an ID for no
   * reason, with which it could link requests of the same person.
   */
  sessionId?: string;
}

/**
 * Token consumption of an LLM call, provided the driver/backend reports it (Anthropic: `usage`,
 * OpenAI-compatible/Core: `usage.prompt_tokens`/`completion_tokens`). Deliberately optional — a driver
 * without counting omits the field; callers must tolerate `undefined`. Makes the LLM costs visible on
 * the Apps side (otherwise only in Core's own KPIs).
 */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  /**
   * What the provider charged for the call, in **its** currency (`currency`) — only if it reports
   * it itself (OpenRouter: `usage.cost` in credits = US dollars). Apps does not compute prices;
   * without it the field is absent (ADR 0180).
   */
  cost?: number;
  currency?: string;
  /** Of which read from the prompt cache (included in `inputTokens`, ADR 0250). */
  cachedInputTokens?: number;
  /** Of which newly written to the prompt cache (included in `inputTokens`). */
  cacheWriteTokens?: number;
  /**
   * The numbers are estimated (characters / 4) because the provider reported none — e.g. with an
   * aborted stream. Set only by the counting point in `llm-client.ts`, never by a driver.
   */
  estimated?: boolean;
}

export interface LlmAgentTurn {
  /** Joined text of the response (empty if the turn contains only tool calls). */
  text: string;
  /** Requested tool calls; empty = final turn, the loop ends. */
  toolCalls: LlmToolCall[];
  /** Provider-native turn payload — hand it back into the conversation as `{ role: 'assistant', raw }`. */
  raw: unknown;
  /** Token consumption of this turn (absent if the driver does not report it). */
  usage?: LlmUsage;
  /**
   * The response ended at the output limit (Anthropic `stop_reason: max_tokens`, OpenAI
   * `finish_reason: length`) — tool calls in it can be incomplete (ADR 0271). The driver reports it
   * instead of silently discarding the calls: otherwise an agent run ends with an empty response, as
   * if the model had had nothing to say.
   */
  truncated?: boolean;
  /**
   * The model actually used. No driver sets it — `createMessage` adds it afterward, because only
   * there is the default chain resolved (ADR 0127).
   */
  model?: string;
}

/**
 * Multimodal content block of a chat message. `string` content remains the normal case (plain
 * text); a block array allows vision inputs (scanned images or PDF documents) for document
 * extraction. Deliberately no SDK types — every driver maps to its native format; drivers without
 * vision support evaluate only the `text` blocks.
 */
export type LlmContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mediaType: string; base64: string }
  | { type: 'document'; mediaType: string; base64: string };

export interface LlmChatParams {
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string | LlmContentBlock[] }>;
  maxTokens?: number;
  temperature?: number;
  /** Model name (selectable by the caller). Empty ⇒ the driver takes the instance-wide default/env fallback. */
  model?: string;
  /**
   * ID of the conversation. With it Morfira Core files the exchange in its history — the
   * prerequisite for a person to later say "that was good, remember it" (Core
   * ADR-026). It travels tied to **the same** condition as the identity (`forwardEndUser`):
   * only the own installation keeps this history; a third-party provider would get an ID for no
   * reason, with which it could link requests of the same person.
   */
  sessionId?: string;
  /**
   * The model's own thinking (ADR 0492, 0496). **Without a setting `off`:** as little as the model
   * allows. Models from Claude 5 on think adaptively without a `thinking` setting (Sonnet 5.5 at
   * effort `high`), and the thinking blocks count toward `maxTokens` — but every limit of the platform
   * was calculated for models that **do not** think without a setting (up to 4.8): the AI condition
   * with 10 tokens, the enrichment with the default 1,024. `modell` lets the model think according to
   * its default — for a caller who expressly wants that and calculates its limit accordingly. The
   * driver maps both onto the model's setting; a driver that does not know it ignores it.
   */
  denken?: 'aus' | 'modell';
}

export interface LlmChatResult {
  text: string;
  /**
   * The response ended at the output limit (Anthropic `stop_reason: max_tokens`, OpenAI
   * `finish_reason: length`), the text is cut off (ADR 0492) — like `truncated` in the agent turn.
   */
  truncated?: boolean;
  /** Token consumption of this call (absent if the driver does not report it). */
  usage?: LlmUsage;
  /**
   * Structure of a council run, if the addressed model was a council setup in Morfira Core
   * (Core ADR-020): individual voices per round, consensus/dissent, budget, failures.
   *
   * Deliberately `unknown` and optional: the driver passes through what the gateway reports and does
   * not validate it — the shape belongs to Core, and a driver that checked it too would have to follow
   * with every extension there. Whoever evaluates it (the `council` workflow step) checks itself.
   * Drivers without council knowledge (Anthropic) omit the field.
   */
  council?: unknown;
  /**
   * The citations of a RAG answer as the gateway reports them (title, `uri`, section,
   * document ID). Passed through and not validated, like `council`: the shape belongs to Core.
   * Without them an answer stands there without provenance — and that is exactly where the trace-back
   * "answer → note → correct" ended.
   */
  sources?: unknown;
}

/** Callback for incremental text deltas in streaming chat. */
export type LlmChatDelta = (text: string) => void;

/**
 * The configuration of **one** LLM connection (migration 108) — what used to come as a module constant
 * from `process.env`. The driver receives it at build time instead of reading it itself: only this
 * way can several backends be operated at the same time and changed at runtime.
 *
 * The `apiKey` is already **resolved** (from `secret_ref` via the secrets seam) and exists only
 * for the duration of the call — a plaintext secret is never stored (coding rule 15e).
 */
export interface LlmConnectionConfig {
  /** Base URL of the gateway (openai-compatible: `…/v1`). Empty ⇒ the driver uses its default. */
  baseUrl?: string;
  /** Resolved secret (bearer key). */
  apiKey?: string;
  /** Default model of this connection when the call names none. */
  defaultModel?: string;
  /** Additional headers per request (e.g. OpenRouter's `HTTP-Referer`/`X-Title`). */
  headers?: Record<string, string>;
  /** Overall or idle timeout in milliseconds. */
  timeoutMs?: number;
  /** Upper limit of the response tokens — separate for agent loop and tool-less chat. */
  agentMaxTokens?: number;
  chatMaxTokens?: number;
  /**
   * Whether the end user's identity (`X-End-User`) is sent along.
   *
   * For Morfira Core this is **necessary**: with it Core decides fail-closed which knowledge this
   * person may see (ADR-018). For a third-party cloud provider it would be a gratuitous disclosure of
   * personal data — so it is **off** by default and to be turned on per connection.
   */
  forwardEndUser?: boolean;
  /**
   * Does this connection stay in the house (data location `local`, ADR 0186)? Then, like Core, it is
   * an own installation: it gets the request's ID and the statement that Morfira counts the call
   * itself (`X-Morfira-Usage`, ADR 0463) — so a Core that a connection without identity forwarding
   * addresses still does not count the call as its own.
   */
  eigeneAnlage?: boolean;
  /**
   * With which field this service turns off thinking (ADR 0550) — if the setting is missing, the
   * driver cannot implement `denken: 'aus'` and sends nothing.
   */
  denkenAus?: 'reasoning_effort' | 'enable_thinking';
}

export interface LlmProvider {
  /** False as long as the driver lacks configuration (e.g. no API key) — the facade then answers 503. */
  isConfigured(): boolean;
  createAgentMessage(params: LlmAgentParams): Promise<LlmAgentTurn>;
  createChatMessage(params: LlmChatParams): Promise<LlmChatResult>;
  /**
   * Optional: streams the response as text deltas (`onDelta`) and returns the full text at the end.
   * Drivers without native streaming support omit the method — the facade then falls back to
   * `createChatMessage` (one delta with the full text). No tool/write path.
   */
  createChatStream?(params: LlmChatParams, onDelta: LlmChatDelta): Promise<LlmChatResult>;
  /**
   * Optional: lists the backend's available models (e.g. Morfira Core's `/v1/models`) so that
   * the UI can fill a model dropdown. Drivers without listing omit the method.
   */
  listModels?(): Promise<Array<{ id: string; kind: 'model' | 'setup' }>>;
}

/**
 * A driver is a **factory**, not a singleton: `createProvider(config)` builds the instance for a
 * concrete connection. Before, every driver was a module singleton over `process.env` — so there was
 * exactly one language-model backend per deployment, and a change needed a restart.
 */
export type LlmProviderFactory = (config: LlmConnectionConfig) => LlmProvider;

/**
 * What configuration the driver type expects — purely descriptive, so that the connection form
 * feeds from the registry instead of a second, hand-maintained list in the frontend.
 */
export interface LlmProviderMeta {
  /** Does this type need a base URL? (anthropic: no, openai-compatible: yes) */
  needsBaseUrl: boolean;
  /** Can it list the available models? */
  canListModels: boolean;
  /**
   * The provider's published list prices per model ID (or ID prefix, for dated versions) —
   * the fallback when the operator has maintained no price of their own (ADR 0275). Only for providers
   * with fixed, public prices; a gateway with changing models gives none.
   */
  listPrices?: Readonly<Record<string, LlmListPrice>>;
}

/** A list price per 1M tokens (ADR 0275). */
export interface LlmListPrice {
  inputPerMillion: number;
  outputPerMillion: number;
  /** Read from the prompt cache; absent ⇒ like input. */
  cacheReadPerMillion?: number;
  /** Written to the prompt cache (5-minute TTL); absent ⇒ like input. */
  cacheWritePerMillion?: number;
  currency: string;
  /** As-of date of the price (ISO date) — prices change, the as-of date belongs with it. */
  asOf: string;
  /**
   * A higher tier for long prompts (Claude Haiku 5.5: above 100,000 tokens). The prompt length of a
   * request counts all of its input — cache reads and cache writes included — and the whole request,
   * output too, pays the tier's prices.
   */
  longPrompt?: {
    aboveInputTokens: number;
    inputPerMillion: number;
    outputPerMillion: number;
    cacheReadPerMillion?: number;
    cacheWritePerMillion?: number;
  };
}
