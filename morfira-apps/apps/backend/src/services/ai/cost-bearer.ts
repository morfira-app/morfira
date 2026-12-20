import { AsyncLocalStorage } from 'node:async_hooks';

import { ALL_ROWS, runWithRowScope } from '../../db/row-scope.js';

/**
 * The **cost bearer** of a model call (ADR 0180).
 *
 * Every entry point through which a model call can arise knows its identity: the route the
 * logged-in user, the action engine user and app, the workflow engine `started_by` and the
 * workflow ID. At `llm-client.ts`, where counting happens, almost none of it arrived — workflow steps
 * passed nothing at all, and `enrichRequestContext` was called by nobody.
 *
 * Deliberately a **separate** context next to the request context (`request-context.ts`, ADR 0144): the
 * thread is intentionally empty outside a request, but a cost bearer is not — a schedule run
 * consumes tokens just like a click, and it needs a name most of all. And it is **replaced** at places
 * where the thread stays: an action a user triggers is paid by the user;
 * a workflow that an event of this action starts is paid by `system:event:<name>`.
 *
 * Like the thread it travels in the context instead of through signatures: a parameter would be forgotten at the
 * next new caller, and “forgotten” would mean here a call without a bearer. What nonetheless arrives without one
 * counts as `unbekannt` (unknown) — visible in the evaluation, never concealed.
 */

/**
 * What a model call happened for — the “kind” of the usage record (list and meaning in
 * `@morfira/zod-schemas`, `ai-budget.ts`: the administration needs it for function rules of the
 * AI quota, ADR 0181). A closed list, because every caller **must** state it in the type
 * (`LlmScope.kind`): a new caller without a kind does not compile.
 */
export { AI_USAGE_KINDS } from '@morfira/zod-schemas';
export type { AiUsageKind } from '@morfira/zod-schemas';

/** Bearer of a call for which no entry point has set one. */
export const UNKNOWN_BEARER = 'unbekannt';

export interface CostBearer {
  /**
   * Who is responsible for the call: a login name or a system bearer — `webhook`,
   * `system:cron`, `system:event:<name>`, `workflow:<id>` (the way `started_by` keeps it).
   */
  bearer: string;
  /** The app, if the entry point knows it (action). The facade prefers `scope.appId`. */
  appId?: number;
  actionId?: number;
  workflowId?: number;
  /**
   * The AI run (`ai_run`) within whose bracket the calls fall (ADR 0120). An action or a
   * workflow opens a bracket of **its own** and therefore does not carry it on.
   */
  runId?: number;
  /**
   * The **action run** (`application_action_run`) in which the call happens (ADR 0466) — so that
   * “Runs” can show the AI cost of a run. An action that calls another opens its
   * own bracket and sets its own.
   */
  actionRunId?: number;
  /**
   * Is the bearer a **global admin**? For the quota (ADR 0181, decision E3): admins
   * are always counted, but a **user** rule does not apply to them — instance, app and
   * function rules do. Set by `requireAuth`; an action or a workflow of the same
   * user inherits it (`runWithCostBearer`), a system bearer (`webhook`, `system:cron`) never.
   */
  globalAdmin?: boolean;
  /**
   * The **human** who stands behind everything written in this call tree (ADR 0420) —
   * never `system` or an access. Usually the same as `bearer`, but not always: a workflow after
   * an event **pays** `system:event:<name>`, but is answered for by the workflow's person
   * responsible. Hence a field of its own in the same context instead of a second context that would
   * drift apart in exactly these places (spike V5). `null` explicitly says “nobody” and ends the
   * inheriting — an event workflow does **not** inherit the human whose action triggered it (E8).
   */
  verantwortlich?: string | null;
  /** Who is executing right now — human, assistant, foreign agent, workflow or system (ADR 0420). */
  ausfuehrend?: Ausfuehrend;
}

/**
 * Kind of the executor in the record (ADR 0420). `mensch`: the person themselves; the assistants via their run;
 * `mcp` a foreign agent via an access; `workflow` the steps of a workflow run; `system`
 * a schedule job or a webhook.
 */
export type Ausfuehrend =
  | 'mensch'
  | 'bau-assistent'
  | 'anwender-assistent'
  | 'mcp'
  | 'workflow'
  | 'system';

const speicher = new AsyncLocalStorage<CostBearer>();

/**
 * Run `fn` with this cost bearer — replaces the previous one completely. Only exception:
 * if the **name** stays the same (an admin clicks a button, the action runs under their name),
 * `globalAdmin` is kept as well, unless the entry point states it itself. Otherwise an
 * admin would fall under their user rule in their own action, but not in the chat next to it (ADR 0181).
 */
export function runWithCostBearer<T>(bearer: CostBearer, fn: () => T): T {
  const bisher = speicher.getStore();
  const erbt =
    bearer.globalAdmin === undefined &&
    bisher?.globalAdmin === true &&
    bisher.bearer === bearer.bearer;
  // The record (ADR 0420) is **inherited** as long as the entry point says nothing else: an action a
  // human clicks is answered for by them; if a workflow calls it, by its person responsible. The
  // cost bearer, by contrast, is replaced by every entry point — both in the same place, regulated differently.
  const nachweis: Pick<CostBearer, 'verantwortlich' | 'ausfuehrend'> = {};
  const verantwortlich =
    bearer.verantwortlich !== undefined ? bearer.verantwortlich : bisher?.verantwortlich;
  const ausfuehrend = bearer.ausfuehrend ?? bisher?.ausfuehrend;
  if (verantwortlich !== undefined) nachweis.verantwortlich = verantwortlich;
  if (ausfuehrend !== undefined) nachweis.ausfuehrend = ausfuehrend;
  const lauf = { ...bearer, ...nachweis, ...(erbt ? { globalAdmin: true } : {}) };
  // A run without a human — a schedule job, a webhook, a workflow — sees every row (ADR 0625, E5):
  // an admin built it, and a month-end closing has to see all rows. The same one place that decides
  // who executes; whatever it hands on to people is its author's responsibility.
  if (nachweis.ausfuehrend === 'system' || nachweis.ausfuehrend === 'workflow') {
    return speicher.run(lauf, () => runWithRowScope(ALL_ROWS, fn));
  }
  return speicher.run(lauf, fn);
}

/**
 * Assign the calls in `fn` to the AI run `runId`. The bearer stays who it was; without an ID (the
 * log could not create the run) `fn` runs unchanged — a run without a bracket is
 * better than no run.
 */
export function runInAiRun<T>(runId: number | null, fn: () => T, ausfuehrend?: Ausfuehrend): T {
  const bisher = speicher.getStore() ?? { bearer: UNKNOWN_BEARER };
  // The kind applies even without a run ID: an assistant whose log could not write
  // executes anyway (ADR 0420).
  const art = ausfuehrend ? { ausfuehrend } : {};
  if (runId == null) return ausfuehrend ? speicher.run({ ...bisher, ...art }, fn) : fn();
  return speicher.run({ ...bisher, runId, ...art }, fn);
}

/**
 * Assign the calls in `fn` to the action run `actionRunId` (ADR 0466). The bearer stays who it
 * was — only the run in which counting happens is set.
 */
export function runInAktionsLauf<T>(actionRunId: number, fn: () => T): T {
  const bisher = speicher.getStore() ?? { bearer: UNKNOWN_BEARER };
  return speicher.run({ ...bisher, actionRunId }, fn);
}

/** The cost bearer of the running call tree — `undefined` if no entry point has set one. */
export function currentCostBearer(): CostBearer | undefined {
  return speicher.getStore();
}

/**
 * What the record knows about the running call tree (ADR 0420): who stands behind it and who executes.
 * `null` means “no entry point has set it” — the write runs anyway, but is counted
 * (`nachweisLuecken`), so that a forgotten entry point stands out instead of silently staying empty.
 */
export function aktuellerNachweis(): {
  verantwortlich: string | null;
  ausfuehrend: Ausfuehrend | null;
} {
  const t = speicher.getStore();
  return { verantwortlich: t?.verantwortlich ?? null, ausfuehrend: t?.ausfuehrend ?? null };
}

let luecken = 0;

/** Writes of the record without a responsible person since the start (ADR 0420). */
export function nachweisLuecken(): number {
  return luecken;
}

/** For tests only: reset the counter. */
export function resetNachweisLuecken(): void {
  luecken = 0;
}

/**
 * The record for a write — and counts it if nobody stands behind it. One place for
 * audit and history, so that both report the same gap.
 */
export function nachweisFuerSchreiben(): ReturnType<typeof aktuellerNachweis> {
  const n = aktuellerNachweis();
  if (n.verantwortlich === null) luecken += 1;
  return n;
}
