/**
 * The AI functions and their inheritance — a file of its own, so that `llm-client.ts` and
 * `app-standards.ts` can share them without importing each other (ADR 0470). `llm-client.ts`
 * re-exports both; existing imports stay valid.
 */

/**
 * AI function categories that can each have their own **default model** (setting
 * `ai.default_model.<key>`). Applies when a concrete call sets no model of its own — before the
 * global default. This way, e.g., classification can be put on a small local model and generation
 * on a strong one, without maintaining every step/element individually.
 */
export const AI_FUNCTION_KEYS = [
  'agent',
  'chat',
  'classify',
  'extract',
  'summarize',
  'generate',
  'vision',
  'meaning',
] as const;
export type AiFunctionKey = (typeof AI_FUNCTION_KEYS)[number];

/**
 * Functions that, without a setting of their own, inherit the model of **another function** before
 * the global default applies (ADR 0247). `meaning` — suggesting meanings of tables — inherits from
 * the assistant: the global default is often a small model for bulk tasks, and one like that
 * invented meanings for abbreviations in spike V2 that were explained nowhere.
 */
export const AI_FUNCTION_INHERITS: Partial<Record<AiFunctionKey, AiFunctionKey>> = {
  meaning: 'agent',
};
