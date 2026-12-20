/**
 * Templates for new LLM connections — pure **form prefill**, no backend special case.
 *
 * All three speak the same OpenAI-compatible API and run through the same driver (coding rule
 * 15d); they differ in base URL, headers and in whether the end user's identity
 * may travel along. Exactly these three fields are taken off your hands by the template — they are the places at
 * which a setup otherwise fails.
 */
export interface LlmPreset {
  key: string;
  label: string;
  provider: string;
  baseUrl?: string;
  defaultModel?: string;
  headers?: Record<string, string>;
  forwardEndUser?: boolean;
  /** Short hint on what the operator still has to contribute. */
  hintKey: string;
}

export const LLM_PRESETS: LlmPreset[] = [
  {
    key: 'openrouter',
    label: 'OpenRouter',
    provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    // OpenRouter evaluates both headers for its provider statistics; they are optional, but
    // recommended — and they contain nothing personal.
    headers: { 'HTTP-Referer': 'https://morfira.local', 'X-Title': 'Morfira' },
    // A foreign cloud provider gets no login name: deliberately off.
    forwardEndUser: false,
    hintKey: 'llm.preset.openrouterHint',
  },
  {
    key: 'core',
    label: 'Morfira Core',
    provider: 'openai-compatible',
    baseUrl: 'http://localhost:8000/v1',
    // Core decides, based on the identity passed along, what knowledge this person may see.
    forwardEndUser: true,
    hintKey: 'llm.preset.coreHint',
  },
  {
    key: 'ollama',
    label: 'Ollama (lokal)',
    provider: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3',
    forwardEndUser: false,
    hintKey: 'llm.preset.ollamaHint',
  },
  {
    key: 'anthropic',
    label: 'Anthropic',
    provider: 'anthropic',
    defaultModel: 'claude-sonnet-4-5',
    forwardEndUser: false,
    hintKey: 'llm.preset.anthropicHint',
  },
];

/** Slug suggestion from the name: lowercase, only letters/digits/hyphen (Zod-conformant). */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
