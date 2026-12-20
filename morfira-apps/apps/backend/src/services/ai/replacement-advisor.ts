/**
 * AI replacement assistant (extension idea 4). Pure heuristic: for the manual steps of an
 * action/workflow it suggests where an existing `ai_*` step could replace the step — the basis for
 * "replace manual steps with AI step by step, with full control".
 *
 * Deliberately conservative: only step types for which there is a direct AI building block in the
 * step registry (ai_condition/ai_classify/ai_extract/ai_summarize). No write access, no LLM calls —
 * pure, deterministic analysis over the step types. The final decision is made by the human.
 */

export interface AiReplacementSuggestion {
  /** Node/step ID in the graph, if present (for the UI highlight). */
  nodeId?: string;
  /** Heutiger (manueller) Schritt-Typ. */
  fromType: string;
  /** Suggested AI step type from the step registry. */
  toType: string;
  /** Reason for the suggestion — English; the build agent reads it (`suggest_ai_replacements`). */
  reason: string;
  /** The same reason for the interface (ADR 0591): a key under `actions.aiSuggestions.reason`. */
  reasonKey: string;
}

/** Manual step types → possible AI replacements. One source of truth for the heuristic. */
const REPLACEMENTS: Readonly<
  Record<string, ReadonlyArray<{ toType: string; reason: string; reasonKey: string }>>
> = {
  condition: [
    {
      toType: 'ai_condition',
      reason:
        'Conditions over free text or unstructured data can often be phrased more robustly as an AI condition.',
      reasonKey: 'actions.aiSuggestions.reason.condition',
    },
  ],
  transform: [
    {
      toType: 'ai_classify',
      reason: 'An AI classification can take over the manual categorizing of records.',
      reasonKey: 'actions.aiSuggestions.reason.classify',
    },
    {
      toType: 'ai_extract',
      reason: 'Pulling structured fields out of free text is a typical AI extraction.',
      reasonKey: 'actions.aiSuggestions.reason.extract',
    },
  ],
  aggregate: [
    {
      toType: 'ai_summarize',
      reason: 'An AI summary can replace a condensing aggregation of texts.',
      reasonKey: 'actions.aiSuggestions.reason.summarize',
    },
  ],
};

/**
 * Returns the AI replacement suggestions for the given steps (step type + optional node ID).
 * Steps without a known replacement candidate are skipped.
 */
export function suggestAiStepReplacements(
  steps: ReadonlyArray<{ type: string; id?: string }>
): AiReplacementSuggestion[] {
  const out: AiReplacementSuggestion[] = [];
  for (const step of steps) {
    const candidates = REPLACEMENTS[step.type];
    if (!candidates) continue;
    for (const c of candidates) {
      out.push({
        ...(step.id ? { nodeId: step.id } : {}),
        fromType: step.type,
        toType: c.toType,
        reason: c.reason,
        reasonKey: c.reasonKey,
      });
    }
  }
  return out;
}

/**
 * Extracts `{ type, id }` from an action/workflow config. Accepts the graph form (`nodes`) and the
 * legacy form (`steps`) and needs **no** schema validation — the advisor reads only the step types
 * and must not fail on an incomplete config.
 */
export function stepsFromGraphConfig(config: unknown): { type: string; id?: string }[] {
  const cfg = config && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  const nodes = Array.isArray(cfg['nodes'])
    ? cfg['nodes']
    : Array.isArray(cfg['steps'])
      ? cfg['steps']
      : [];
  return nodes
    .map((n) => (n && typeof n === 'object' ? (n as Record<string, unknown>) : null))
    .filter((n): n is Record<string, unknown> => n !== null)
    .map((n) => {
      const type = typeof n['type'] === 'string' ? (n['type'] as string) : '';
      const id = typeof n['id'] === 'string' ? (n['id'] as string) : undefined;
      return id ? { type, id } : { type };
    })
    .filter((s) => s.type.length > 0);
}
