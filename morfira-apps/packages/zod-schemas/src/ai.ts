import { z } from 'zod';

/**
 * Admin AI builder agent chat (Phase 16). The conversation history is plain text turns.
 * `conversationId` continues a server-persisted thread (ADR 0086); `model` overrides the
 * per-function default for this turn; `context` carries what the admin currently has open —
 * the server appends it to the last user message (so it is honest part of the transcript).
 */
export const aiChatSchema = z.object({
  appId: z.number().int().positive().optional(),
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1) }))
    .min(1)
    .max(50),
  conversationId: z.number().int().positive().optional(),
  model: z.string().max(200).optional(),
  /**
   * Binds the run to `appId` (ADR 0129): tools that name a different app are
   * rejected. Intended for automated runs in a throwaway app; the UI does not set it,
   * because an admin should be able to deliberately work across apps.
   */
  lockToApp: z.boolean().optional(),
  context: z
    .object({
      pageSlug: z.string().max(200).optional(),
      selectedElement: z
        .object({
          id: z.number().int(),
          type: z.string().max(100),
          ref: z.string().max(200).nullable().optional(),
        })
        .optional(),
      /**
       * The **diagnostic bundle v2** of the open page (ADR 0146): element table, trace excerpt,
       * state and hints — as Markdown, built from an allowlist and redacted (ADR 0142).
       *
       * It travels as a separate block of the last user message, not in the system prompt: the
       * prompt is frozen and cached, this is the state of **this** moment. The
       * limit is generous, but there is one — the assistant should read the trace, not
       * drown in it; what lies above it is cut and marked as cut (like the
       * tool outputs, ADR 0084).
       */
      diagnostics: z.string().max(24000).optional(),
    })
    .optional(),
});
export type AiChatInput = z.infer<typeof aiChatSchema>;

/**
 * Runtime AI context source (used by the `ai-chat` / `ai-summary` page elements). The query is
 * admin-authored in the element config and resolved **read-only** server-side; `external_sql`
 * routes through a connector. (There is intentionally
 * no standalone table-registry source.)
 */
export const aiContextSourceSchema = z.object({
  // `schema` (R10): the tables of the app itself (+ sample rows) instead of a hand-written
  // query — never the catalog of the platform DB (ADR 0204).
  type: z.enum(['sql', 'external_sql', 'schema']),
  query: z.string().optional(),
  connectorId: z.number().int().positive().optional(),
  label: z.string().optional(),
  /** For `schema`: cap on tables and sampled rows per table. */
  maxTables: z.number().int().positive().max(50).optional(),
  maxRows: z.number().int().nonnegative().max(100).optional(),
});
export type AiContextSource = z.infer<typeof aiContextSourceSchema>;

/**
 * Length limits of the runtime AI routes (`/ai/chat`, `/ai/chat/stream`, `/ai/agent`; ADR 0176).
 *
 * Every message goes as input tokens to a paid model. Before, only the request body was limited
 * (1 MB) — at 20 requests per minute and IP that is about a quarter of a million tokens per
 * request, for every viewer of a page with an AI element. The cap is therefore put on the length per
 * message **and** the sum: the table element sends up to 200 rows in one message
 * (hence the generous single limit), a long chat many short ones (hence the sum). The
 * UI shortens its history itself to these limits instead of failing on them.
 */
export const AI_RUNTIME_MAX_MESSAGES = 50;
export const AI_RUNTIME_MAX_MESSAGE_CHARS = 50_000;
export const AI_RUNTIME_MAX_TOTAL_CHARS = 100_000;

const aiRuntimeMessagesSchema = z
  .array(
    z.object({
      role: z.enum(['user', 'assistant']),
      content: z.string().min(1).max(AI_RUNTIME_MAX_MESSAGE_CHARS),
    })
  )
  .min(1)
  .max(AI_RUNTIME_MAX_MESSAGES)
  .refine(
    (messages) =>
      messages.reduce((sum, m) => sum + m.content.length, 0) <= AI_RUNTIME_MAX_TOTAL_CHARS,
    { message: `messages exceed ${AI_RUNTIME_MAX_TOTAL_CHARS} characters in total` }
  );

/**
 * Runtime skill agent run (Agentic Low Code, Stufe D / AL8). A tool-calling agent whose tool-set is
 * composed at runtime from the **installed, active** skills' invocable capabilities (skill-provided
 * action-step macros). Side-effecting; RBAC-gated (editor) at the route and capability-gated at
 * runtime. `dryRun` (R4) describes the effect without persisting.
 */
export const aiAgentRunSchema = z.object({
  messages: aiRuntimeMessagesSchema,
  params: z.record(z.string()).optional(),
  flow: z.record(z.string()).optional(),
  dryRun: z.boolean().optional(),
});
export type AiAgentRunInput = z.infer<typeof aiAgentRunSchema>;

/** Runtime AI chat/summary turn (page elements). Non-tool completion with injected data context. */
/**
 * Question to the **user assistant** (ADR 0100). Unlike the tool-less `ai-chat`, the
 * caller brings no system prompt and no context sources: what may be read is decided
 * solely by the release of the views (ADR 0099). The client sends only the conversation history and —
 * as with the page load — the current params/flow values for the user's context.
 */
export const assistantChatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) }))
    .min(1)
    .max(30),
  /** Continues an existing thread (ADR 0101); if missing, a new one begins. */
  conversationId: z.number().int().positive().optional(),
  params: z.record(z.string()).optional(),
  flow: z.record(z.string()).optional(),
});
export type AssistantChatInput = z.infer<typeof assistantChatSchema>;

/**
 * Rows of a released view for embedding in a note (ADR 0520). The body names
 * only the view, the amount and a sort order — no source, no query.
 */
export const assistantViewRowsSchema = z.object({
  view: z.string().trim().min(1).max(200),
  limit: z.number().int().min(1).max(50).optional(),
  sort: z
    .object({ field: z.string().trim().min(1).max(100), dir: z.enum(['asc', 'desc']).optional() })
    .optional(),
});
export type AssistantViewRowsInput = z.infer<typeof assistantViewRowsSchema>;

/** The context sources of an `ai-chat`/`ai-summary` element, as they stand in its configuration. */
export const aiContextSourcesSchema = z.array(aiContextSourceSchema).max(10);

/**
 * **The system prompt travels only from global admins** (ADR 0178). The runtime elements name their
 * element (`pageId` + `elementId`), and the server loads the prompt from the stored
 * configuration and substitutes its tokens itself. If it took it from the request, a
 * viewer would replace the admin's presets and could have the server-loaded context rows
 * output raw. The schema does not know the caller — the refusal (400) for non-admins is spoken
 * by the route (`runtimeSystemPrompt`); an admin may still set it freely (validation harness).
 */
const aiRuntimeSystemPromptSchema = z.string().max(20000).optional();

/**
 * Values of the page elements that the stored system prompt names (`${page.elements.<ref>…}`),
 * in the form of the page context — as when reloading via `/resolve`. The server substitutes them when
 * resolving the prompt (ADR 0178); the element sends only those its prompt needs.
 */
const aiRuntimeElementValuesSchema = z.record(z.unknown()).optional();

export const aiRuntimeChatSchema = z
  .object({
    systemPrompt: aiRuntimeSystemPromptSchema,
    elements: aiRuntimeElementValuesSchema,
    /**
     * **Context sources do not travel over the wire** (ADR 0162). They are queries with the rights
     * of the server; taken from the request, they would be an open read access to the whole
     * platform database for every viewer. The element names only *who* it is (`pageId` +
     * `elementId`), and the server loads the sources from the stored configuration checked against the app.
     * A client that sends them anyway gets a clear refusal instead of a
     * silent discard.
     */
    contextSources: z
      .undefined({
        message:
          'contextSources werden nicht angenommen — sie kommen aus der gespeicherten Element-Konfiguration (pageId + elementId)',
      })
      .optional(),
    /** Page and element whose stored context sources and system prompt apply (both or neither). */
    pageId: z.number().int().positive().optional(),
    elementId: z.number().int().optional(),
    messages: aiRuntimeMessagesSchema,
    params: z.record(z.string()).optional(),
    flow: z.record(z.string()).optional(),
    maxTokens: z.number().int().positive().max(4000).optional(),
    temperature: z.number().min(0).max(2).optional(),
    /**
     * Optional: model (from Core's registry); empty ⇒ instance-wide default model. For non-admins
     * only together with `pageId` + `elementId` of the element whose stored template allows it
     * (ADR 0172). The length is limited because the comparison with the template is a pattern.
     */
    model: z.string().max(200).optional(),
    /**
     * Identifier of the conversation (generated by the element, stable over a conversation). Morfira Core stores
     * the exchange under it in its history — the prerequisite for “that was good, remember it”
     * (Core ADR-026). It leaves the installation only if the connection identifies it as its own.
     */
    sessionId: z.string().min(1).max(100).optional(),
  })
  .refine((b) => (b.pageId === undefined) === (b.elementId === undefined), {
    message: 'pageId und elementId gehören zusammen',
    path: ['elementId'],
  });
export type AiRuntimeChatInput = z.infer<typeof aiRuntimeChatSchema>;

/**
 * Request of the `council` runtime element. Unlike the chat, `model` is **mandatory**: it
 * names the council setup in Core, and without a council there is nothing to show here — the
 * instance-wide default model would be a single voice.
 */
export const aiRuntimeCouncilSchema = z
  .object({
    question: z.string().min(1).max(20000),
    model: z.string().min(1).max(200),
    systemPrompt: aiRuntimeSystemPromptSchema,
    elements: aiRuntimeElementValuesSchema,
    /**
     * The `council` element whose stored template allows the model (ADR 0172) and whose
     * system prompt applies (ADR 0178).
     */
    pageId: z.number().int().positive().optional(),
    elementId: z.number().int().optional(),
    params: z.record(z.string()).optional(),
    flow: z.record(z.string()).optional(),
  })
  .refine((b) => (b.pageId === undefined) === (b.elementId === undefined), {
    message: 'pageId und elementId gehören zusammen',
    path: ['elementId'],
  });
export type AiRuntimeCouncilInput = z.infer<typeof aiRuntimeCouncilSchema>;

/**
 * Result of a council run, as Morfira Core reports it (Core ADR-020): several roles
 * deliberate the same question, their voices are merged.
 *
 * The schema is deliberately **tolerant** (`.passthrough()`, almost everything optional): it belongs to the
 * Core, not to this side. A stricter schema here would mean having to follow up on every extension
 * there — and until then a valid result would run into a validation error.
 * Only what the `council` step actually evaluates is checked.
 */
export const councilTurnSchema = z
  .object({
    memberId: z.string(),
    label: z.string().optional(),
    round: z.number().optional(),
    model: z.string().optional(),
    content: z.string().optional(),
    error: z.string().nullable().optional(),
  })
  .passthrough();

export const councilResultSchema = z
  .object({
    processType: z.string().optional(),
    outputFormat: z.string().optional(),
    roundsRun: z.number().optional(),
    turns: z.array(councilTurnSchema).default([]),
    synthesis: z.string().nullable().optional(),
    agreements: z.array(z.string()).default([]),
    disagreements: z.array(z.string()).default([]),
    stances: z.record(z.string(), z.string()).default({}),
    /** `null` means: no stance could be assigned — **not** “no agreement”. */
    consensus: z.number().nullable().optional(),
    failed: z.array(z.string()).default([]),
    budget: z
      .object({
        tokensIn: z.number().optional(),
        tokensOut: z.number().optional(),
        cost: z.number().optional(),
      })
      .passthrough()
      .optional(),
    stoppedReason: z.string().nullable().optional(),
  })
  .passthrough();
export type CouncilResult = z.infer<typeof councilResultSchema>;

/**
 * AI help in the notebook editor (ADR 0343): one manipulation of a text. The browser names element,
 * manipulation and text — no prompt and no model; both live on the server or in the
 * stored configuration of the element.
 */
export const AI_NOTE_ASSIST_MODES = [
  'smooth',
  'structure',
  'shorten',
  'steps',
  'gaps',
  // Since ADR 0520: text from bullet points, text as a table, translate, continue writing, free assignment.
  'prose',
  'table',
  'translate',
  'continue',
  'custom',
] as const;
/** Languages the writing aid translates into — a fixed list, no free text in the prompt. */
export const AI_NOTE_ASSIST_LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'tr'] as const;
export const aiNoteAssistSchema = z
  .object({
    pageId: z.number().int().positive(),
    elementId: z.number().int(),
    mode: z.enum(AI_NOTE_ASSIST_MODES),
    text: z.string().trim().min(1).max(30_000),
    /** Target language for `translate`. */
    language: z.enum(AI_NOTE_ASSIST_LANGUAGES).optional(),
    /**
     * The free assignment for `custom` — it travels as **content** of the user message, never as
     * system prompt (ADR 0178 stands: the server sets that).
     */
    instruction: z.string().trim().min(3).max(500).optional(),
  })
  .refine((v) => v.mode !== 'translate' || v.language !== undefined, {
    message: 'language is required for translate',
    path: ['language'],
  })
  .refine((v) => v.mode !== 'custom' || v.instruction !== undefined, {
    message: 'instruction is required for custom',
    path: ['instruction'],
  });
export type AiNoteAssistInput = z.infer<typeof aiNoteAssistSchema>;
