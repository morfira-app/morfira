import { applyInteractionOutput } from './interaction.js';

/**
 * What a resumed wait point writes into the run variables (ADR 0151).
 *
 * Until the solver service there was exactly one case — the human approves rows, they land under
 * the `outputKey` of the `user_interaction` node. For that, the engine called `applyInteractionOutput`,
 * which was a no-op for every other node type; that kept the call type-free (ADR 0037).
 *
 * With the second case — a **service** reports a result back — this trick no longer holds:
 * a solver result belongs under the `resultKey` of the `solve` node, not under an
 * interaction key. Instead of extending the engine with a type branch (which would break its
 * dispatch invariant), the case distinction moves here: **one** function that the
 * engine calls, and the knowledge of the node types lies with the node types.
 */
export function applyResumeOutput(
  vars: Record<string, unknown>,
  node: Record<string, unknown>,
  output: Record<string, unknown> | undefined
): void {
  if (!output) return;

  if (node['type'] === 'solve') {
    // The key is on the node, not in the response: a service must not decide where
    // its result is written — otherwise a manipulated response would overwrite any
    // run variable.
    const key = typeof node['resultKey'] === 'string' ? node['resultKey'] : '';
    if (key !== '') vars[key] = output;
    return;
  }

  applyInteractionOutput(vars, node, output);
}
