import type { LlmUsage } from './types.js';

/**
 * Sums two optional `LlmUsage` values — for multi-step agent loops that accumulate the token
 * consumption over all turns. If only one is set, that one wins; if both are empty, it stays
 * `undefined` (the caller then omits the field).
 *
 * Costs are added only in the **same** currency; if a turn reports a different one, the sum stays
 * at the first, instead of mixing dollars and euros into one number. What counts for the analysis
 * anyway is the evidence per call (`ai_usage`, ADR 0180), not this sum.
 */
export function addUsage(a: LlmUsage | undefined, b: LlmUsage | undefined): LlmUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  const sum: LlmUsage = {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
  const cached = (a.cachedInputTokens ?? 0) + (b.cachedInputTokens ?? 0);
  if (cached > 0) sum.cachedInputTokens = cached;
  const written = (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0);
  if (written > 0) sum.cacheWriteTokens = written;
  const cost = addCost(a, b);
  if (cost) Object.assign(sum, cost);
  if (a.estimated || b.estimated) sum.estimated = true;
  return sum;
}

function addCost(a: LlmUsage, b: LlmUsage): { cost: number; currency: string } | undefined {
  if (a.cost === undefined || !a.currency) {
    return b.cost !== undefined && b.currency ? { cost: b.cost, currency: b.currency } : undefined;
  }
  if (b.cost === undefined || b.currency !== a.currency) {
    return { cost: a.cost, currency: a.currency };
  }
  return { cost: a.cost + b.cost, currency: a.currency };
}
