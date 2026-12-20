import type { ActionStep, ActionStepType } from '@morfira/zod-schemas';
import type { StepHandler, StepResult } from './types.js';
import { ohneGegenstelle, type SchrittFehlerInfo } from '../schritt-fehler.js';

/**
 * Step registry (plugin architecture, analogous to the element registry). A new step type
 * is data: Zod schema (`@morfira/zod-schemas`) + handler registered here + possibly
 * `config_schema` rows for the editor — **no** special case in the engine core.
 */
const handlers = new Map<ActionStepType, StepHandler>();

export function registerStep<S extends ActionStep>(type: S['type'], handler: StepHandler<S>): void {
  handlers.set(type, handler as StepHandler);
}

export function getStepHandler(type: ActionStepType): StepHandler | undefined {
  return handlers.get(type);
}

/**
 * Stores a step's result under its `resultKey` — `value`, otherwise `output`. The one
 * place for all three runners (engine, sub-graph, macro).
 *
 * **Why handlers do not write into `vars` themselves:** until 2026-10-24 seven did (`parse_file`,
 * `html_extract`, `import_file`, `load_resource`, `ocr_extract`, `solve`, `upsert_record`) and returned
 * a short form as `output` — which the runners then wrote over their value. In an
 * action, `parse_file`'s `resultKey` held `{ format, rows: <count> }` instead of the
 * rows since August; the handler tests called only the handler and never saw it. The workflow was not affected.
 */
/**
 * A skipped step (`onError: 'skip'`) leaves an error envelope `{ ok: false, error }` under its
 * `resultKey` (ADR 0373). Before, the variable stayed empty, and an error branch
 * that checks `${vars.<key>.ok}` compared the unresolved placeholder — it worked only by chance. This way
 * a failed fetch has the same shape as a response with an error status (`ok: false`).
 */
/**
 * The envelope of a skipped step (`onError: skip`): `{ ok: false, error }`, and for a
 * structured error additionally `errorInfo` with kind and parts (ADR 0440) — so that a follow-up step
 * can branch on the kind instead of on the English text. Never with the remote side's message: the
 * variables go back to the trigger, and `message` is neutral anyway.
 */
export function applyErrorResultKey(
  step: ActionStep,
  message: string,
  vars: Record<string, unknown>,
  info?: SchrittFehlerInfo
): void {
  const resultKey = (step as { resultKey?: string }).resultKey;
  if (resultKey)
    vars[resultKey] = {
      ok: false,
      error: message,
      ...(info ? { errorInfo: ohneGegenstelle(info) } : {}),
    };
}

export function applyResultKey(
  step: ActionStep,
  result: StepResult,
  vars: Record<string, unknown>
): void {
  const resultKey = (step as { resultKey?: string }).resultKey;
  if (!resultKey) return;
  const value = result.value !== undefined ? result.value : result.output;
  if (value !== undefined) vars[resultKey] = value;
}
