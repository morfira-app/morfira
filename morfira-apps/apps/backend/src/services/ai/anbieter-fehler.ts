import { AppError } from '../../middleware/error-handler.js';
import { logger } from '../../logger.js';

/**
 * Errors of an AI provider, sanitized (side finding from spike V2 of the AI context layer, ADR 0248).
 *
 * Until now the OpenAI-compatible driver passed the provider's response body through as the error
 * text (`provider returned 403: {…}`), and the Anthropic driver threw the SDK message including the
 * body. An `AppError` goes verbatim to the caller — so not only to the admin, but to every chat
 * element, every user assistant, and every run log. OpenRouter thus sent the key's administration
 * link along with its ID; other providers echo parts of the request back.
 *
 * Therefore: **outward** a classification (what is wrong, who can fix it) and a sanitized short
 * version of the provider message; **into the server log** the body as it came.
 */

/** Classification by HTTP status — the remedy, not the technology — with the key of its translation. */
interface Einordnung {
  text: string;
  /** Key for the variant without provider detail; the one with detail is `keyDetail`. */
  key: string;
  keyDetail: string;
  /** Whether the text carries `(HTTP {{status}})` — every class except "not reachable" has a status. */
  mitStatus: boolean;
}

const E = (text: string, key: string, keyDetail: string, mitStatus = true): Einordnung => ({
  text,
  key,
  keyDetail,
  mitStatus,
});

const EINORDNUNG = {
  abgelehnt401: E(
    'The AI provider rejected the key',
    'serverErrors.anbieterFehlerKlassen.keyRejected',
    'serverErrors.anbieterFehlerKlassen.keyRejectedDetail'
  ),
  guthaben402: E(
    'The AI provider has run out of credit',
    'serverErrors.anbieterFehlerKlassen.noCredit',
    'serverErrors.anbieterFehlerKlassen.noCreditDetail'
  ),
  zugriff403: E(
    'The AI provider denies access (permission or key limit)',
    'serverErrors.anbieterFehlerKlassen.accessDenied',
    'serverErrors.anbieterFehlerKlassen.accessDeniedDetail'
  ),
  modell404: E(
    'The AI provider does not know the chosen model',
    'serverErrors.anbieterFehlerKlassen.modelUnknown',
    'serverErrors.anbieterFehlerKlassen.modelUnknownDetail'
  ),
  zeit408: E(
    'The AI provider took too long',
    'serverErrors.anbieterFehlerKlassen.timeout',
    'serverErrors.anbieterFehlerKlassen.timeoutDetail'
  ),
  gross413: E(
    'The request is too large for the AI provider',
    'serverErrors.anbieterFehlerKlassen.tooLarge',
    'serverErrors.anbieterFehlerKlassen.tooLargeDetail'
  ),
  drossel429: E(
    'The AI provider is currently throttling requests',
    'serverErrors.anbieterFehlerKlassen.throttled',
    'serverErrors.anbieterFehlerKlassen.throttledDetail'
  ),
  client4xx: E(
    'The AI provider rejected the request',
    'serverErrors.anbieterFehlerKlassen.requestRejected',
    'serverErrors.anbieterFehlerKlassen.requestRejectedDetail'
  ),
  server5xx: E(
    'The AI provider is down',
    'serverErrors.anbieterFehlerKlassen.providerDown',
    'serverErrors.anbieterFehlerKlassen.providerDownDetail'
  ),
  unerreichbar: E(
    'The AI provider is not reachable',
    'serverErrors.anbieterFehlerKlassen.unreachable',
    'serverErrors.anbieterFehlerKlassen.unreachableDetail',
    false
  ),
} as const;

function einordnung(status: number | undefined): Einordnung {
  if (status === 401) return EINORDNUNG.abgelehnt401;
  if (status === 402) return EINORDNUNG.guthaben402;
  if (status === 403) return EINORDNUNG.zugriff403;
  if (status === 404) return EINORDNUNG.modell404;
  if (status === 408) return EINORDNUNG.zeit408;
  if (status === 413) return EINORDNUNG.gross413;
  if (status === 429) return EINORDNUNG.drossel429;
  if (status !== undefined && status >= 400 && status < 500) return EINORDNUNG.client4xx;
  if (status !== undefined && status >= 500) return EINORDNUNG.server5xx;
  return EINORDNUNG.unerreichbar;
}

/** The actual message from an error body (`{"error":{"message":…}}` and relatives). */
function meldungAus(rumpf: string): string {
  const t = rumpf.trim();
  // SDK messages begin with the status: `403 {"type":"error",…}`.
  const json = t.replace(/^\d{3}\s+/, '');
  try {
    const o = JSON.parse(json) as Record<string, unknown>;
    const e = o['error'];
    if (typeof e === 'string') return e;
    if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string')
      return (e as { message: string }).message;
    if (typeof o['message'] === 'string') return o['message'];
    if (typeof o['detail'] === 'string') return o['detail'];
  } catch {
    // not JSON — then the text itself
  }
  return t;
}

/**
 * Removes what does not belong outside: links (administration links carry IDs), keys and
 * long IDs, email addresses. Shortened, because an error message is not a log.
 */
export function bereinigteMeldung(rumpf: string, max = 160): string {
  const m = meldungAus(rumpf)
    .replace(/https?:\/\/\S+/gi, '[link removed]')
    .replace(/\b(sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '[key removed]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[address removed]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[identifier removed]')
    .replace(/\s+/g, ' ')
    .trim();
  return m.length <= max ? m : `${m.slice(0, max).trimEnd()} …`;
}

/**
 * Codes with which Morfira Core reports an exhausted **own** budget (Core ADR-013): the
 * gateway and the council `BUDGET_EXCEEDED`, the agent executor `AGENT_BUDGET_EXCEEDED`. Core
 * answers as `{code, message}` — the code is at the top of the body, not under `error`.
 */
const CORE_BUDGET_CODES = new Set(['BUDGET_EXCEEDED', 'AGENT_BUDGET_EXCEEDED']);

/** Pure: the budget code of Core from an error body — `null` if it is none. */
export function coreBudgetCode(rumpf: string): string | null {
  try {
    const o = JSON.parse(rumpf.trim()) as unknown;
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      const code = (o as { code?: unknown }).code;
      if (typeof code === 'string' && CORE_BUDGET_CODES.has(code)) return code;
    }
  } catch {
    // not JSON — then it is not a budget of Core
  }
  return null;
}

/**
 * Where an admin finds Core's budget: “Betrieb” (Operations), group “KI-Kosten” (AI costs), next to the apps' usage
 * (ADR 0462; the place is in `BESTANDTEIL_REITER_IN_EINTRAEGEN`, the name in the bundle). The German
 * path lives in the fragment texts `anbieterFehler.coreBudget*`; this is the English `message`.
 */
export const CORE_BUDGET_ORT_EN = 'Whole instance › Operations › Budgets in Core';

/**
 * The error that callers see: 502 `AI_PROVIDER_ERROR` with classification and sanitized
 * short version. Only the server log gets the body as it came.
 *
 * **Exception: Core's budget** (ADR 0460). A 429 with `BUDGET_EXCEEDED` is not a throttling by the
 * provider that passes after a minute, but a daily limit that an admin set in Core — the message
 * “The AI provider is currently throttling requests” sent the admin to the wrong place. It becomes
 * `429 AI_CORE_BUDGET_EXHAUSTED` with the location of the limit; agents end their run cleanly on
 * it, as on their own quota (`isAiBudgetExhausted`).
 */
export function anbieterFehler(status: number | undefined, rumpf: string, wo: string): AppError {
  logger.warn({ status, wo, rumpf: rumpf.slice(0, 2000) }, 'KI-Anbieter meldet einen Fehler');
  const kurz = bereinigteMeldung(rumpf);
  const budgetCode = status === 429 ? coreBudgetCode(rumpf) : null;
  if (budgetCode) {
    return new AppError(
      429,
      'AI_CORE_BUDGET_EXHAUSTED',
      `The AI budget in Core is used up. Further requests through Morfira Core are possible again after the day changes (UTC) — or an administrator raises the limit under ${CORE_BUDGET_ORT_EN}.${kurz ? ` Core: "${kurz}"` : ''}`,
      { coreCode: budgetCode }
    ).withMessageKey(
      kurz
        ? 'serverErrors.anbieterFehler.coreBudgetWithDetail'
        : 'serverErrors.anbieterFehler.coreBudget',
      kurz ? { detail: kurz } : undefined
    );
  }
  const art = einordnung(status);
  const mitStatus = art.mitStatus && status !== undefined;
  const text = `${art.text}${mitStatus ? ` (HTTP ${status})` : ''}.${kurz ? ` Provider: "${kurz}"` : ''}`;
  const params: Record<string, string | number> = {
    ...(mitStatus ? { status } : {}),
    ...(kurz ? { detail: kurz } : {}),
  };
  return new AppError(
    502,
    'AI_PROVIDER_ERROR',
    text,
    status ? { providerStatus: status } : undefined
  ).withMessageKey(kurz ? art.keyDetail : art.key, params);
}

/**
 * What a driver threw raw, as a sanitized error (for the choke point `llm-client.ts`).
 * Own `AppError`s stay as they are — the platform writes those itself. Errors with an
 * HTTP status (Anthropic SDK) and network errors (`fetch failed`) become `AI_PROVIDER_ERROR`.
 */
export function alsAnbieterFehler(err: unknown, wo: string): unknown {
  if (err instanceof AppError) return err;
  if (err && typeof err === 'object') {
    const status = (err as { status?: unknown }).status;
    const message = err instanceof Error ? err.message : String(err);
    if (typeof status === 'number') return anbieterFehler(status, message, wo);
    if (err instanceof TypeError && /fetch failed|network|ECONN|ENOTFOUND|socket/i.test(message))
      return anbieterFehler(undefined, message, wo);
  }
  return err;
}
