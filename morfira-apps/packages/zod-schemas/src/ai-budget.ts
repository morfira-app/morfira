import { z } from 'zod';

/**
 * AI quota (ADR 0181): a daily limit per scope — the whole
 * instance, one app, one cost bearer (`user`) or one function (the kind of call, e.g.
 * `builder`) — the latter optionally separated per cost bearer (ADR 0183). If several rules apply,
 * the strictest decides.
 *
 * The limit is stated in **tokens** (mandatory — every provider reports them); costs are optional and
 * count only against calls in the same currency. `enforce` decides between warning and blocking.
 */

/**
 * What a model call was for — the “kind” of the usage record (`ai_usage.kind`, ADR 0180)
 * and the subject of a function rule. A closed list, because every caller of the LLM facade
 * **must** state it in the type (`LlmScope.kind`): a new caller without a kind does not compile. Here
 * rather than in the backend, because the administration needs it too (choosing a function rule, ADR 0181).
 */
export const AI_USAGE_KINDS = [
  /** Runtime chat: `ai-chat`, `ai-summary`, Knowledge (`/ai/chat`, `/ai/chat/stream`). */
  'chat',
  /** AI fill of a table column (`spreadsheet` via `/ai/chat`). */
  'fill',
  /** Council element and council workflow step. */
  'council',
  /** Skill agent at runtime (`/ai/agent`). */
  'skill',
  /** Build agent of the Administration. */
  'builder',
  /** User assistant. */
  'assistant',
  /** Free AI step in an action or workflow (`ai_generate`, `ai_completion`, `ai_condition`). */
  'step',
  /** Data enrichment over rows (`ai_classify`, `ai_extract`, `ai_summarize`). */
  'enrich',
  /** Document extraction via a vision model (`ai_vision_extract`). */
  'extract',
  /** Connection test of the Administration. */
  'probe',
  /** Meaning suggestion in the data model editor (ADR 0246). */
  'meaning',
  /** Writing aid in the notebook editor: smooth, structure, shorten, … (ADR 0343). */
  'write',
  /** Review run of the content gardener: one judgment per section pair (ADR 0347). */
  'check',
  /** Interview: one question per finding of the data profiler (ADR 0351). */
  'interview',
  /** Image judgment of the test bench: a photo of a page against the checklist (vision channel, ADR 0481). */
  'sicht',
  /** Run of a Core agent via step, action, element or workplace (ADR 0510). */
  'agent',
  /** A person's personal assistant — their conversation with it (ADR 0547). */
  'persoenlich',
] as const;
export type AiUsageKind = (typeof AI_USAGE_KINDS)[number];

/**
 * The kind of rows that Morfira **fetches** from the Core (ADR 0463, Core ADR-071): the Core's own runs —
 * heartbeats, MCP access, internal calls, administration. Deliberately **not** in
 * {@link AI_USAGE_KINDS}: no caller of the LLM facade writes them, and a function rule on them
 * would block nothing — these calls have already happened, they are limited by the budgets in the Core.
 */
export const AI_USAGE_CORE_KIND = 'core' as const;

/** Who counted (`ai_usage.source`, mig. 272): the counting point of the Apps or the Core (fetched). */
export const AI_USAGE_SOURCES = ['apps', 'core'] as const;
export type AiUsageSource = (typeof AI_USAGE_SOURCES)[number];

export const AI_BUDGET_SCOPES = ['instance', 'app', 'user', 'function'] as const;
export const aiBudgetScopeSchema = z.enum(AI_BUDGET_SCOPES);
export type AiBudgetScope = z.infer<typeof aiBudgetScopeSchema>;

/** State of a rule on the current day. */
export const AI_BUDGET_STATES = ['ok', 'warning', 'exhausted'] as const;
export type AiBudgetState = (typeof AI_BUDGET_STATES)[number];

const felder = {
  /** Upper limit per day in tokens (input + output). */
  limitTokens: z.number().int().positive().max(1_000_000_000_000),
  /** Optional upper limit in `currency` — only together with it. */
  limitCost: z.number().positive().max(1_000_000_000).nullable().optional(),
  /** ISO 4217, as the provider reports it (OpenRouter: `USD`). */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, 'currency must be a three-letter ISO code (e.g. USD)')
    .nullable()
    .optional(),
  /** From what percentage a warning is issued. */
  warnPercent: z.number().int().min(1).max(100).default(80),
  enforce: z.boolean().default(false),
  active: z.boolean().default(true),
  note: z.string().trim().max(500).nullable().optional(),
};

/** Limit and currency belong together — an amount without a currency would be incomparable. */
function kostenMitWaehrung(
  v: { limitCost?: number | null | undefined; currency?: string | null | undefined },
  ctx: z.RefinementCtx
): void {
  const hatBetrag = v.limitCost != null;
  const hatWaehrung = v.currency != null && v.currency !== '';
  if (hatBetrag !== hatWaehrung) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [hatBetrag ? 'currency' : 'limitCost'],
      message: 'limitCost and currency must be given together',
    });
  }
}

export const createAiBudgetSchema = z
  .object({
    scope: aiBudgetScopeSchema,
    /** App identifier, cost bearer or kind — empty only for `instance`. */
    scopeRef: z.string().trim().min(1).max(200).nullable().optional(),
    /**
     * Only for `function`: the limit applies **per cost bearer** separately instead of for all together
     * (ADR 0183) — this is how the user assistant's daily budget became a rule. Like the
     * scope, immutable when editing.
     */
    perBearer: z.boolean().optional(),
    ...felder,
  })
  .superRefine((v, ctx) => {
    const hatRef = v.scopeRef != null && v.scopeRef !== '';
    if ((v.scope === 'instance') === hatRef) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scopeRef'],
        message:
          v.scope === 'instance'
            ? 'an instance rule has no scopeRef'
            : `a ${v.scope} rule requires a scopeRef`,
      });
    }
    if (v.perBearer === true && v.scope !== 'function') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['perBearer'],
        message: 'only a function rule can apply per cost bearer',
      });
    }
    kostenMitWaehrung(v, ctx);
  });
export type CreateAiBudgetInput = z.infer<typeof createAiBudgetSchema>;

/**
 * Editing: the scope is immutable — a rule that changes its scope is a
 * different rule, and its alarm state belonged to the old one.
 */
export const updateAiBudgetSchema = z.object(felder).superRefine(kostenMitWaehrung);
export type UpdateAiBudgetInput = z.infer<typeof updateAiBudgetSchema>;

/** The time zone in which a “day” of the quota begins (instance setting `ai.usage.timezone`). */
export const aiUsageTimezoneSchema = z.object({
  timezone: z.string().trim().min(1).max(64),
});
export type AiUsageTimezoneInput = z.infer<typeof aiUsageTimezoneSchema>;
