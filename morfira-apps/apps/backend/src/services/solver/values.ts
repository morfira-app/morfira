import { resolveTokens } from '@morfira/token-resolver';

import { readPriorResult, type PriorResult } from './chain.js';

type TokenContext = Parameters<typeof resolveTokens>[1];

/**
 * The three inflows of the values, merged in **one** place (ADR 0148).
 *
 * The step has two fields — `values` (a token template that delivers a whole JSON object)
 * and `valueFields` (single values from the properties). Both engines need the same
 * merge; two copies would be two chances to make it differ — exactly the
 * mistake that `pluggable-steps.ts` and `json-tokens.ts` have already fixed for their cases.
 *
 * **Order: `values` first, `valueFields` wins.** The field is the more specific statement;
 * whoever sets a single parameter by hand while the rest comes from an AI answer wants
 * exactly that.
 *
 * A single value is read as JSON if it can be read that way — otherwise it stays text. Thus
 * `{"budget": "5000"}` works just as well as a row list from `${vars.zeilen}`, without the
 * builder having to think about quotation marks.
 */
export function collectSolverValues(
  step: { values?: string | undefined; valueFields?: Record<string, string> | undefined },
  context: TokenContext,
  isAdmin: boolean
): Record<string, unknown> {
  const out: Record<string, unknown> = {};

  if (step.values !== undefined && step.values.trim() !== '') {
    const raw = resolveTokens(step.values, context, isAdmin).trim();
    if (raw !== '') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        // An unreadable whole is a build error and should be noticed — unlike a
        // single value, which may legitimately be text.
        throw new Error('solve: `values` did not resolve to valid JSON');
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('solve: `values` must resolve to a JSON object');
      }
      Object.assign(out, parsed as Record<string, unknown>);
    }
  }

  for (const [key, template] of Object.entries(step.valueFields ?? {})) {
    const raw = resolveTokens(template, context, isAdmin).trim();
    if (raw === '') continue;
    try {
      out[key] = JSON.parse(raw);
    } catch {
      out[key] = raw;
    }
  }

  return out;
}

/**
 * Resolves the previous result of a chain (ADR 0154).
 *
 * If there is nothing usable — the previous stage was infeasible, the token points into the void —, that is
 * a **build error** and tips the step: a chain whose second stage silently computes without
 * the first delivers a result that nobody recognizes as wrong.
 */
export function resolvePriorForChain(
  inherit: { from: string; mode: string; tolerance?: number | undefined },
  context: Parameters<typeof resolveTokens>[1],
  isAdmin: boolean
): PriorResult {
  const raw = resolveTokens(inherit.from, context, isAdmin).trim();
  let parsed: unknown = raw;
  try {
    parsed = JSON.parse(raw);
  } catch {
    /* stays text — `readPriorResult` rejects it */
  }
  const prior = readPriorResult(parsed);
  if (!prior) {
    throw new Error(
      `solve: '${inherit.from}' holds no usable result to inherit from — the previous stage may ` +
        'have been infeasible, or the token points nowhere'
    );
  }
  return prior;
}
