import type { TFunction } from 'i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';

/**
 * The AI quota from the point of view of an AI element (ADR 0181): the **notice** when the
 * warning threshold is reached, which the runtime routes attach to the answer as `budgetNotice`, and the **block**
 * (`429 AI_BUDGET_EXHAUSTED`) in the user's language.
 *
 * The server writes its message in German — it also lands in the workflow run and in the log,
 * where there is no interface language. From code and details the element builds a sentence
 * in the user's language; if the details are missing, the server message remains.
 */

/** As the route sends it (`services/ai/ai-budget.ts`, `AiBudgetNotice`). */
export interface AiBudgetNotice {
  state: 'warning' | 'exhausted';
  percent: number;
  scope: 'instance' | 'app' | 'user' | 'function';
}

export const AI_BUDGET_EXHAUSTED = 'AI_BUDGET_EXHAUSTED';
/** The budget **in the core** is exhausted (ADR 0460) — a different limit in a different place. */
export const AI_CORE_BUDGET_EXHAUSTED = 'AI_CORE_BUDGET_EXHAUSTED';

interface SperrDetails {
  budget?: { scope?: string; perBearer?: boolean; usedTokens?: number; limitTokens?: number };
}

/** The sentence for the notice: “80 % des heutigen KI-Kontingents verbraucht” (80 % of today's AI quota used). */
export function aiBudgetNoticeText(t: TFunction, notice: AiBudgetNotice): string {
  return t('element.aiBudget.notice', { percent: notice.percent });
}

/**
 * The message for an error: for a quota block a translated sentence with area and
 * state, for the exhausted budget of the core (ADR 0460) the sentence with its location, otherwise `fallback` (the
 * server's message).
 */
export function aiBudgetErrorText(
  t: TFunction,
  code: string | undefined,
  details: unknown,
  fallback: string
): string {
  if (code === AI_CORE_BUDGET_EXHAUSTED) return t('element.aiBudget.exhaustedCore');
  if (code !== AI_BUDGET_EXHAUSTED) return fallback;
  const budget = (details as SperrDetails | null | undefined)?.budget;
  if (!budget || typeof budget.usedTokens !== 'number' || typeof budget.limitTokens !== 'number') {
    return t('element.aiBudget.exhaustedShort');
  }
  const bekannt = ['instance', 'app', 'user', 'function'].includes(budget.scope ?? '')
    ? (budget.scope as string)
    : 'instance';
  // A feature rule per cost bearer is the user's own quota (ADR 0183) — e.g. the
  // daily budget of the user assistant. “diese KI-Funktion” alone (this AI feature) would sound like a limit for everyone.
  const scope = bekannt === 'function' && budget.perBearer === true ? 'functionPerBearer' : bekannt;
  return t('element.aiBudget.exhausted', {
    scope: t(`element.aiBudget.scope_${scope}`),
    // i18next formats numbers in the interface language (`{{used, number}}`).
    used: budget.usedTokens,
    limit: budget.limitTokens,
  });
}

/** For errors from `api.*` (ApiClientError) and from raw `fetch` alike. */
export function aiErrorText(t: TFunction, err: unknown): string {
  const e = err as { code?: unknown; details?: unknown; message?: unknown } | null;
  const message = apiErrorLine(err, t);
  return aiBudgetErrorText(
    t,
    typeof e?.code === 'string' ? e.code : undefined,
    e?.details,
    message
  );
}

/** An error with code and details from a raw `fetch` body (`{ code, message, details }`). */
export class AiRouteError extends Error {
  readonly code: string | undefined;
  readonly details: unknown;
  /** HTTP status of the response — from 500 the fault lay with a service, not with the question. */
  readonly status: number;
  constructor(body: { code?: string; message?: string; details?: unknown } | null, status: number) {
    super(body?.message ?? `HTTP ${status}`);
    this.name = 'AiRouteError';
    this.code = body?.code;
    this.details = body?.details;
    this.status = status;
  }
}
