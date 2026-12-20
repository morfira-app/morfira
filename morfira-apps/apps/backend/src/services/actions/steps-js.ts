import { resolveStructuredTokenValue, resolveTokens } from '@morfira/token-resolver';

import { runStoredJsTransform } from '../pluggable-steps.js';
import { registerStep } from './registry.js';
import type { JsTransformStep } from './step-types.js';

/**
 * `js_transform` step (ADR 0068): runs a **stored** computation rule in a
 * QuickJS sandbox. The typical path there: an LLM writes the rule, a human checks
 * it in the editor with a test run, then it runs here — deterministically and without access to network,
 * file system, clock or randomness.
 *
 * **The code comes from the database, not from the step.** An inline field would be more convenient and
 * exactly the path that audit finding S-01 describes: whoever can poison the RAG/user content
 * would otherwise co-author the executed code on every run. Via the reference this narrows to
 * a one-time, reviewable action.
 *
 * **Input:** `input` is a token template. A single placeholder that is a record or a list goes in
 * as such (ADR 0620) — `${vars.zeile}`. Everything else is resolved to text and read as JSON; if
 * that is not valid JSON, it travels as a string: `{"a": ${vars.n}}` (composed) or a plain text.
 *
 * **Output:** `vars[resultKey] = { ok, value, error, durationMs, codeHash }`. The hash later makes
 * provable **which** version computed — for a computation rule the core of
 * traceability.
 */
registerStep<JsTransformStep>('js_transform', async (step, ctx) => {
  let input: unknown = resolveStructuredTokenValue(step.input ?? '', ctx.context, ctx.isAdmin);
  if (input === undefined) {
    const rawInput = resolveTokens(step.input ?? '{}', ctx.context, ctx.isAdmin);
    try {
      input = JSON.parse(rawInput);
    } catch {
      input = rawInput;
    }
  }

  // Via the **transaction client**: if the rule is changed in the same run, the step sees
  // the same state as the rest of the action.
  const output = await runStoredJsTransform(ctx.client, ctx.context.app.APP_ID, step.fn, input);

  // `failOnError` (default true): a guest error fails the step, so that a wrong result
  // does not silently travel on. Whoever wants to handle the error case themselves sets it to false and
  // reads `vars[resultKey].ok`.
  if (!output.ok && step.failOnError !== false) {
    throw new Error(`js_transform: ${output.error ?? 'sandbox failed'}`);
  }

  // The step contract is `{ output }` — the engine stores it under `resultKey` in `vars`
  // (`applyResultKey` in `registry.ts`).
  return { output };
});
