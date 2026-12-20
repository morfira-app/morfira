import { AsyncLocalStorage } from 'node:async_hooks';
import type {
  AiBudgetScope,
  AiBudgetState,
  CreateAiBudgetInput,
  UpdateAiBudgetInput,
} from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { betriebsSprache, text, zahl as zahlFormat } from '../texte/index.js';
import { getInstanceSetting } from '../instance-settings.js';
import { raiseOpsAlert } from '../ops/alerts.js';
import { AI_USAGE_TIMEZONE_KEY, validTimezone } from './ai-usage.js';
import { instanceCurrency, kurseNach, listExchangeRates, umrechnen } from './ai-cost.js';
import {
  AI_USAGE_KINDS,
  currentCostBearer,
  UNKNOWN_BEARER,
  type AiUsageKind,
} from './cost-bearer.js';

/**
 * The **AI quota** (ADR 0181): rules (`app.ai_budget`,
 * migration 154) and their check before every model call.
 *
 * The model is Core ADR-013 (`autonomy/budgets.py`): scopes, warning threshold, `enforce`, debounced
 * alerts, consumption from the existing log instead of from a counter table. Unlike
 * there:
 *
 *  - **One checkpoint, before every call.** `llm-client.ts` calls `assertWithinAiBudget` before every
 *    model call — thus also before every step of an agent (spike V4). No caller can get
 *    around it, because none can get around the facade (ADR 0180). There is no reservation:
 *    a run can exceed the limit by at most one step per concurrent run.
 *  - **The strictest rule applies** (E2): all matching active rules come back in **one** query
 *    with their daily consumption; the lock applies as soon as an enforcing one is exhausted, and the
 *    note names the one that is most used up.
 *  - **The day is the instance's calendar day** (`ai.usage.timezone`), as in the view.
 *  - **Function rules per cost bearer** (ADR 0183, `per_bearer`): the same kind, but every
 *    cost bearer has its own limit — so the user assistant's daily budget (ADR 0102)
 *    has become a rule like any other, instead of a counter of its own.
 *  - **Cost limits in the instance currency** (ADR 0182) count every currency at its maintained
 *    rate; costs without a rate do not count — not even as 0 —, but appear in the rule's state
 *    (`unconvertedCurrencies`), so that the tab says that the limit does not see them. A rule in
 *    another currency counts, as before, only rows of exactly that currency.
 *
 * Checking is not silent: if the query fails because the database is missing, the
 * call fails with this reason — without a database Apps does not run anyway, and a quota that waves things through
 * on an error would be ineffective under exactly the load it is meant to protect against.
 */

/** State of a rule on today's date. */
export interface AiBudgetStatus {
  id: number;
  scope: AiBudgetScope;
  scopeRef: string | null;
  /**
   * Only for function rules: does the limit apply **per cost bearer** separately instead of for all together
   * (ADR 0183)? Then the state means one cost bearer — `bearer`.
   */
  perBearer: boolean;
  /**
   * For a rule per cost bearer: whose consumption the state shows — in the check that of the
   * caller, in administration the most used-up one of the day (`null`: none today).
   */
  bearer: string | null;
  limitTokens: number;
  limitCost: number | null;
  currency: string | null;
  warnPercent: number;
  enforce: boolean;
  active: boolean;
  note: string | null;
  usedTokens: number;
  /**
   * Costs of the day in `currency`: for a rule in the instance currency all currencies with a
   * maintained rate converted, otherwise only calls in exactly `currency` (ADR 0182).
   */
  usedCost: number;
  /**
   * Currencies in which costs arose today that this rule **does not** see for lack of a rate — only for
   * a cost limit in the instance currency. Empty means: nothing overlooked.
   */
  unconvertedCurrencies: string[];
  /** The higher of the two utilizations (tokens, costs); 1 = 100 %. */
  ratio: number;
  state: AiBudgetState;
}

/** The note that an AI element shows: how far today's quota is used up. */
export interface AiBudgetNotice {
  state: Exclude<AiBudgetState, 'ok'>;
  /** Whole percent, rounded down — "80 %" appears only when 80 % has really been reached. */
  percent: number;
  scope: AiBudgetScope;
}

/** What is being checked for: the kind of call and its app (the bearer comes from the context). */
export interface AiBudgetCheck {
  kind: AiUsageKind;
  appId: number | null;
}

// ── State of the rules ──────────────────────────────────────────────────────────────────────────

interface RegelZeile {
  id: number;
  scope: AiBudgetScope;
  scope_ref: string | null;
  per_bearer: boolean;
  /** For a rule per cost bearer: the bearer whose consumption this row sums up. */
  traeger: string | null;
  limit_tokens: string | number;
  limit_cost: string | number | null;
  currency: string | null;
  warn_percent: number;
  enforce: boolean;
  active: boolean;
  note: string | null;
  last_alert_state: 'warning' | 'exhausted' | null;
  last_alert_day: string | null;
  today: string;
  used_tokens: string | number | null;
  /** Costs of the day in exactly the rule's currency. */
  used_cost: string | number | null;
  /** Costs of the day per currency — formed only for rules with a cost limit (ADR 0182). */
  used_costs?: Record<string, string | number> | null;
}

// The start of the day in the instance time zone (`$1`). As an expression instead of a parameter from Node: the
// planner sees a fixed value and uses the index on `ai_usage.created_at` (spike V2).
const HEUTE = `(date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1)`;

/**
 * Does the usage row `u` belong to rule `b`? By the rule's scope. `traeger` (SQL expression,
 * never an input) narrows a rule **per cost bearer** to this one bearer; without it
 * all bearers belong, and the query groups by them (ADR 0183).
 */
function passt(u: string, b: string, traeger?: string): string {
  const jeTraeger = traeger ? ` AND (NOT ${b}.per_bearer OR ${u}.bearer = ${traeger})` : '';
  return `(${b}.scope = 'instance'
              OR (${b}.scope = 'app' AND ${u}.app_id::text = ${b}.scope_ref)
              OR (${b}.scope = 'user' AND ${u}.bearer = ${b}.scope_ref)
              OR (${b}.scope = 'function' AND ${u}.kind = ${b}.scope_ref${jeTraeger}))`;
}

/**
 * Rules together with today's consumption — one query for all. `filter` narrows the rules (code,
 * not an input; its parameters start at `$2`). Which `ai_usage` rows belong to a rule
 * is determined by its scope: all (instance), those of the app, those of the bearer, those of the kind.
 *
 * The rows of the day are read **once** (`MATERIALIZED`, via the timestamp index) and
 * then filtered per rule — otherwise the planner would read them from the table again for every matching rule
 * (on a throwaway database with 100,000 rows: ~0.7 ms instead of up to 2.7 ms, ADR 0181).
 *
 * For rules with a cost limit the costs of the day also come back **per currency**
 * (`used_costs`): conversion happens in Node with the same rates as in the view (ADR 0182) — one
 * conversion, not two that could drift apart.
 *
 * A rule **per cost bearer** (ADR 0183) sums per bearer (`traeger`): with `traeger` (the
 * check, SQL expression of the caller) exactly one row with its consumption comes back, without it (the
 * administration) one row per bearer with consumption — `listAiBudgets` picks the highest of them.
 */
function regelnMitVerbrauch(filter: string, traeger?: string): string {
  // Only what Morfira itself counted (ADR 0463): the runs fetched from the Core have happened
  // and are limited by the budgets in the Core — a rule here could no longer prevent them, but would
  // lock Morfira's own calls for runs it did not trigger. They are in the view's total
  // nonetheless (`ai-usage.ts`).
  return `WITH heute AS MATERIALIZED (
            SELECT bearer, app_id, kind, input_tokens + output_tokens AS tokens, cost, currency
              FROM app.ai_usage
             WHERE created_at >= ${HEUTE} AND source = 'apps'),
          regel AS (
            SELECT b.id, b.scope, b.scope_ref, b.per_bearer, b.limit_tokens, b.limit_cost,
                   b.currency, b.warn_percent, b.enforce, b.active, b.note, b.last_alert_state,
                   CASE WHEN b.per_bearer THEN u.bearer END AS traeger,
                   to_char(b.last_alert_day, 'YYYY-MM-DD') AS last_alert_day,
                   to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS today,
                   COALESCE(SUM(u.tokens), 0) AS used_tokens,
                   COALESCE(SUM(u.cost) FILTER (WHERE u.currency = b.currency), 0) AS used_cost
              FROM app.ai_budget b
              LEFT JOIN heute u ON ${passt('u', 'b', traeger)}
             WHERE ${filter}
             GROUP BY b.id, CASE WHEN b.per_bearer THEN u.bearer END)
          SELECT r.*, k.used_costs
            FROM regel r
            LEFT JOIN LATERAL (
              SELECT jsonb_object_agg(w.currency, w.cost) AS used_costs
                FROM (SELECT u.currency, SUM(u.cost) AS cost
                        FROM heute u
                       WHERE r.limit_cost IS NOT NULL
                         AND u.cost IS NOT NULL AND u.currency IS NOT NULL
                         AND ${passt('u', 'r', 'r.traeger')}
                       GROUP BY u.currency) w) k ON true
           ORDER BY r.id`;
}

const zahl = (v: unknown): number => (v == null ? 0 : Number(v));

/** Instance currency and its rates — loaded only if a rule has a cost limit. */
interface Umrechnung {
  waehrung: string;
  kurse: Map<string, number>;
}

/**
 * What the rules need for conversion. Without a cost limit nothing (the common situation thus costs no
 * more queries than before ADR 0182); the rates only if a rule in the instance currency sees costs
 * in another currency today.
 */
async function umrechnungFuer(
  rows: RegelZeile[],
  bekannteWaehrung?: string
): Promise<Umrechnung | null> {
  const mitKosten = rows.filter((z) => z.limit_cost != null);
  if (mitKosten.length === 0) return null;
  const waehrung = bekannteWaehrung ?? (await instanceCurrency());
  const brauchtKurse = mitKosten.some(
    (z) => z.currency === waehrung && Object.keys(z.used_costs ?? {}).some((c) => c !== waehrung)
  );
  return {
    waehrung,
    kurse: brauchtKurse ? kurseNach(await listExchangeRates(), waehrung) : new Map(),
  };
}

/**
 * The costs that a rule sees (ADR 0182). In the instance currency: its own currency 1:1 (from
 * SQL, as before) plus every other one with a rate; without a rate it stays out and is named. In
 * another currency: only exactly that one.
 */
function kostenDerRegel(
  z: RegelZeile,
  u: Umrechnung | null
): { usedCost: number; unconvertedCurrencies: string[] } {
  const eigene = zahl(z.used_cost);
  if (!u || z.limit_cost == null || z.currency !== u.waehrung) {
    return { usedCost: eigene, unconvertedCurrencies: [] };
  }
  const fremde = Object.entries(z.used_costs ?? {})
    .filter(([waehrung]) => waehrung !== z.currency)
    .map(([currency, amount]) => ({ currency, amount: zahl(amount) }));
  const r = umrechnen(fremde, u.waehrung, u.kurse);
  return {
    usedCost: eigene + r.amount,
    unconvertedCurrencies: r.missing.map((m) => m.currency).sort(),
  };
}

function zustand(z: RegelZeile, u: Umrechnung | null = null): AiBudgetStatus {
  const limitTokens = zahl(z.limit_tokens);
  const limitCost = z.limit_cost == null ? null : zahl(z.limit_cost);
  const usedTokens = zahl(z.used_tokens);
  const { usedCost, unconvertedCurrencies } = kostenDerRegel(z, u);
  const ratio = Math.max(
    limitTokens > 0 ? usedTokens / limitTokens : 0,
    limitCost ? usedCost / limitCost : 0
  );
  const state: AiBudgetState =
    ratio >= 1 ? 'exhausted' : ratio * 100 >= z.warn_percent ? 'warning' : 'ok';
  return {
    id: z.id,
    scope: z.scope,
    scopeRef: z.scope_ref,
    perBearer: z.per_bearer === true,
    bearer: z.per_bearer ? z.traeger : null,
    limitTokens,
    limitCost,
    currency: z.currency,
    warnPercent: z.warn_percent,
    enforce: z.enforce,
    active: z.active,
    note: z.note,
    usedTokens,
    usedCost,
    unconvertedCurrencies,
    ratio,
    state,
  };
}

async function zeitzone(): Promise<string> {
  return validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY));
}

/**
 * The old setting of the assistant budget (ADR 0102). Since migration 156 the limit is in a
 * rule, and the setting is **no longer read** (ADR 0183). Whoever sets it again by hand afterwards
 * — for instance following an old guide — should not take it for effective: administration reports
 * it instead of silently ignoring it.
 */
export const LEGACY_ASSISTANT_DAILY_TURNS_KEY = 'assistant.daily_turns';

/** A setting that used to be a limit and is no longer read today. */
export interface AiBudgetLegacySetting {
  key: string;
  value: string;
}

/**
 * One row per rule: for a rule per cost bearer the query yields one row per bearer —
 * the most used-up one is shown (on a tie the one with more tokens), because whether the rule
 * locks anyone today is decided by that bearer's state.
 */
function hoechsterJeRegel(staende: AiBudgetStatus[]): AiBudgetStatus[] {
  const je = new Map<number, AiBudgetStatus>();
  for (const s of staende) {
    const bisher = je.get(s.id);
    if (
      !bisher ||
      s.ratio > bisher.ratio ||
      (s.ratio === bisher.ratio && s.usedTokens > bisher.usedTokens)
    ) {
      je.set(s.id, s);
    }
  }
  return [...je.values()].sort((a, b) => a.id - b.id);
}

/**
 * All rules with their state today — for administration (including inactive ones), plus the
 * instance currency: the form suggests a cost limit in it (ADR 0182). `legacy` names
 * superseded settings that are (again) set nonetheless (ADR 0183).
 */
export async function listAiBudgets(): Promise<{
  timezone: string;
  currency: string;
  rules: AiBudgetStatus[];
  legacy: AiBudgetLegacySetting[];
}> {
  const tz = await zeitzone();
  const [{ rows }, currency, alteGrenze] = await Promise.all([
    pool.query<RegelZeile>(regelnMitVerbrauch('true'), [tz]),
    instanceCurrency(),
    getInstanceSetting(LEGACY_ASSISTANT_DAILY_TURNS_KEY),
  ]);
  const u = await umrechnungFuer(rows, currency);
  return {
    timezone: tz,
    currency,
    rules: hoechsterJeRegel(rows.map((z) => zustand(z, u))),
    legacy:
      alteGrenze === null ? [] : [{ key: LEGACY_ASSISTANT_DAILY_TURNS_KEY, value: alteGrenze }],
  };
}

// ── The check before every call ─────────────────────────────────────────────────────────────────

const RANG = { warning: 1, exhausted: 2 } as const;

/**
 * Report a rule's alert — at most once per state and day. The debouncing lives in the
 * database (`last_alert_state`/`last_alert_day`) and is atomic: two simultaneous calls that
 * both see the threshold set the state, but only one gets the row back — and only it
 * reports. A restart therefore does not report again either.
 */
async function alarmieren(z: RegelZeile, s: AiBudgetStatus): Promise<void> {
  if (s.state === 'ok') return;
  const schonGemeldet =
    z.last_alert_day === z.today &&
    z.last_alert_state !== null &&
    RANG[z.last_alert_state] >= RANG[s.state];
  if (schonGemeldet) return;
  const { rowCount } = await pool.query(
    `UPDATE app.ai_budget
        SET last_alert_state = $2, last_alert_day = $3::date
      WHERE id = $1
        AND (last_alert_day IS DISTINCT FROM $3::date
             OR last_alert_state IS NULL
             OR (last_alert_state = 'warning' AND $2 = 'exhausted'))`,
    [s.id, s.state, z.today]
  );
  if (!rowCount) return;
  raiseOpsAlert({ key: `ai-budget:${s.id}`, message: alarmText(s, betriebsSprache()) });
}

function bereichText(
  s: Pick<AiBudgetStatus, 'scope' | 'scopeRef' | 'perBearer' | 'bearer'>,
  sprache: string
): string {
  const ref = s.scopeRef ?? '?';
  switch (s.scope) {
    case 'instance':
      return text(sprache, 'budget.bereichInstanz');
    case 'app':
      return text(sprache, 'budget.bereichApp', { ref });
    case 'user':
      return text(sprache, 'budget.bereichNutzer', { ref });
    case 'function':
      if (!s.perBearer) return text(sprache, 'budget.bereichFunktion', { ref });
      return s.bearer
        ? text(sprache, 'budget.bereichFunktionJeTraegerMit', { ref, bearer: s.bearer })
        : text(sprache, 'budget.bereichFunktionJeTraeger', { ref });
  }
}

function standText(s: AiBudgetStatus, sprache: string): string {
  const tokens = text(sprache, 'budget.standTokens', {
    used: zahlFormat(sprache, s.usedTokens),
    limit: zahlFormat(sprache, s.limitTokens),
  });
  if (s.limitCost == null || !s.currency) return tokens;
  // Not silent (ADR 0182): costs without a rate are not in the sum — that is then stated alongside.
  const ohneKurs = s.unconvertedCurrencies.length
    ? text(sprache, 'budget.standOhneKurs', { waehrungen: s.unconvertedCurrencies.join(', ') })
    : '';
  return text(sprache, 'budget.standKosten', {
    tokens,
    used: zahlFormat(sprache, s.usedCost, { minimumFractionDigits: 4, maximumFractionDigits: 4 }),
    limit: zahlFormat(sprache, s.limitCost, { maximumFractionDigits: 4 }),
    currency: s.currency,
    ohneKurs,
  });
}

/** Operations alert: written in the operators' language (the instance default). */
function alarmText(s: AiBudgetStatus, sprache: string): string {
  const folge =
    s.state === 'exhausted'
      ? text(sprache, s.enforce ? 'budget.alarmFolgeGesperrt' : 'budget.alarmFolgeNurWarnung')
      : text(
          sprache,
          s.enforce ? 'budget.alarmFolgeSchwelleSperrt' : 'budget.alarmFolgeSchwelleWarnung'
        );
  return text(sprache, 'budget.alarm', {
    bereich: bereichText(s, sprache),
    prozent: Math.floor(s.ratio * 100),
    stand: standText(s, sprache),
    folge,
  });
}

/** Message variant of a lock: the frontend key and its values (raw numbers and names). */
function sperrVariante(s: AiBudgetStatus): {
  schluessel: string;
  werte: Record<string, string | number>;
} {
  const werte = { used: s.usedTokens, limit: s.limitTokens };
  if (s.scope === 'function' && s.perBearer) {
    return s.scopeRef === 'assistant'
      ? { schluessel: 'serverErrors.aiBudget.assistantOwn', werte }
      : {
          schluessel: 'serverErrors.aiBudget.functionOwn',
          werte: { ...werte, name: s.scopeRef ?? '?' },
        };
  }
  const name = s.scopeRef ?? '?';
  switch (s.scope) {
    case 'instance':
      return { schluessel: 'serverErrors.aiBudget.areaInstance', werte };
    case 'app':
      return { schluessel: 'serverErrors.aiBudget.areaApp', werte: { ...werte, name } };
    case 'user':
      return { schluessel: 'serverErrors.aiBudget.areaUser', werte: { ...werte, name } };
    case 'function':
      return { schluessel: 'serverErrors.aiBudget.areaFunction', werte: { ...werte, name } };
  }
}

/**
 * The message of a lock — English (it also lands in workflow runs and logs; the UI translates it
 * via the message key). A rule per cost bearer is the caller's **own** quota and says so
 * (ADR 0183); for the assistant the way the user knows it (ADR 0102).
 */
function sperrText(s: AiBudgetStatus): string {
  const sprache = 'en';
  const stand = standText(s, sprache);
  const bis = text(sprache, 'budget.sperrBis');
  if (s.scope === 'function' && s.perBearer) {
    return s.scopeRef === 'assistant'
      ? text(sprache, 'budget.sperrAssistent', { stand, bis })
      : text(sprache, 'budget.sperrFunktion', { ref: s.scopeRef ?? '?', stand, bis });
  }
  return text(sprache, 'budget.sperrBereich', { bereich: bereichText(s, sprache), stand, bis });
}

const hinweisSpeicher = new AsyncLocalStorage<{ notice?: AiBudgetNotice }>();

/**
 * Execute `fn` and collect the quota hint that the checks leave behind in it — for
 * the runtime AI routes whose element shows "80 % of today's quota used". Via the
 * context instead of as the facade's return value: the hint arises three layers deeper (in the agent
 * per step), and every intermediate layer would otherwise have to pass it through.
 */
export async function withAiBudgetNotice<T>(
  fn: () => Promise<T>
): Promise<{ result: T; notice?: AiBudgetNotice }> {
  const sammler: { notice?: AiBudgetNotice } = {};
  const result = await hinweisSpeicher.run(sammler, fn);
  return sammler.notice ? { result, notice: sammler.notice } : { result };
}

function hinweisMerken(s: AiBudgetStatus): void {
  const sammler = hinweisSpeicher.getStore();
  if (!sammler) return;
  const percent = Math.floor(s.ratio * 100);
  if (sammler.notice && sammler.notice.percent >= percent) return;
  sammler.notice = {
    state: s.state === 'exhausted' ? 'exhausted' : 'warning',
    percent,
    scope: s.scope,
  };
}

/**
 * The checkpoint (ADR 0181). Loads all active rules that match this call, with their
 * consumption today — **one** query — and
 *
 *  - throws `AppError(429, 'AI_BUDGET_EXHAUSTED')` if an **enforcing** rule is exhausted
 *    (with several, the message names the most used-up one);
 *  - otherwise reports warning threshold and exhaustion as an operations alert (once per rule, state and day)
 *    and leaves the hint for the AI element (`withAiBudgetNotice`).
 *
 * Which rules match: the instance rule always; the function rule of the kind; the app rule if the
 * call names an app; the user rule of the cost bearer — **not** for global admins (E3) and
 * not for `unbekannt`: a quota for "nobody" would be one for all unassigned calls
 * at once, and without a bearer there is no user it belongs to.
 *
 * A function rule **per cost bearer** (ADR 0183) is a function rule: it also applies to
 * global admins (like the assistant budget it replaces, ADR 0102) and counts only the consumption of the
 * caller. Calls without a bearer share **one** pot `unbekannt` in it — strict, but not a
 * second entrance past the boundary.
 */
export async function assertWithinAiBudget(c: AiBudgetCheck): Promise<void> {
  const traeger = currentCostBearer();
  const bearer = traeger?.bearer ?? UNKNOWN_BEARER;
  const appId = c.appId ?? traeger?.appId ?? null;
  const nutzerRegel = traeger?.globalAdmin === true || bearer === UNKNOWN_BEARER ? null : bearer;

  const tz = await zeitzone();
  const { rows } = await pool.query<RegelZeile>(
    regelnMitVerbrauch(
      `b.active
         AND (b.scope = 'instance'
              OR (b.scope = 'app' AND b.scope_ref = $2)
              OR (b.scope = 'user' AND b.scope_ref = $3)
              OR (b.scope = 'function' AND b.scope_ref = $4))`,
      '$5'
    ),
    [tz, appId === null ? null : String(appId), nutzerRegel, c.kind, bearer]
  );
  if (rows.length === 0) return;

  const umrechnung = await umrechnungFuer(rows);
  const staende = rows.map((z) => ({ z, s: zustand(z, umrechnung) }));
  // Report first, then lock: the call that fails on the exhausted rule is exactly the one
  // for which the operator needs the alert.
  for (const { z, s } of staende) await alarmieren(z, s);

  const sperrend = staende
    .map(({ s }) => s)
    .filter((s) => s.enforce && s.state === 'exhausted')
    .sort((a, b) => b.ratio - a.ratio)[0];
  if (sperrend) {
    const variante = sperrVariante(sperrend);
    throw new AppError(429, 'AI_BUDGET_EXHAUSTED', sperrText(sperrend), {
      budget: {
        scope: sperrend.scope,
        scopeRef: sperrend.scopeRef,
        ...(sperrend.perBearer ? { perBearer: true } : {}),
        usedTokens: sperrend.usedTokens,
        limitTokens: sperrend.limitTokens,
        ...(sperrend.limitCost != null
          ? {
              usedCost: sperrend.usedCost,
              limitCost: sperrend.limitCost,
              currency: sperrend.currency,
            }
          : {}),
      },
    }).withMessageKey(variante.schluessel, variante.werte);
  }

  const strengste = staende
    .map(({ s }) => s)
    .filter((s) => s.state !== 'ok')
    .sort((a, b) => b.ratio - a.ratio)[0];
  if (strengste) hinweisMerken(strengste);
}

/**
 * Is `err` the lock of a quota? (Agents then end their run cleanly instead of crashing.)
 * Also the exhausted budget **in the Core** (ADR 0460) — another attempt fails there just the same.
 */
export function isAiBudgetExhausted(err: unknown): err is AppError {
  return (
    err instanceof AppError &&
    (err.code === 'AI_BUDGET_EXHAUSTED' || err.code === 'AI_CORE_BUDGET_EXHAUSTED')
  );
}

// ── Maintenance of the rules (administration) ───────────────────────────────────────────────────

/**
 * Check a rule's reference: an existing app, a known kind, a cost bearer other than
 * `unbekannt`. A typo in the reference would otherwise yield a rule that never applies — and that the
 * operator takes for a protection.
 */
async function bezugPruefen(
  scope: AiBudgetScope,
  ref: string | null,
  perBearer: boolean
): Promise<void> {
  if (perBearer && scope !== 'function') {
    // The database checks it too (`ai_budget_per_bearer_scope`) — here with a message that says
    // what works instead (ADR 0183).
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Only a function rule can apply per cost bearer — for one bearer use a user rule'
    );
  }
  if (scope === 'app') {
    const id = Number(ref);
    if (!Number.isInteger(id) || id <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'An app rule needs an app id as scopeRef');
    }
    const { rowCount } = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [id]);
    if (!rowCount) throw new AppError(404, 'APP_NOT_FOUND', `App ${id} not found`);
  } else if (scope === 'function') {
    if (!(AI_USAGE_KINDS as readonly string[]).includes(ref ?? '')) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `A function rule needs one of: ${AI_USAGE_KINDS.join(', ')}`
      );
    }
  } else if (scope === 'user' && ref === UNKNOWN_BEARER) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `"${UNKNOWN_BEARER}" is not a cost bearer — limit unassigned calls with an instance or function rule`
    );
  }
}

const SPALTEN = `id, scope, scope_ref, per_bearer, limit_tokens, limit_cost, currency, warn_percent,
                 enforce, active, note`;

function istDoppelt(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === '23505';
}

export async function createAiBudget(
  input: CreateAiBudgetInput,
  by: string
): Promise<Record<string, unknown>> {
  const ref = input.scope === 'instance' ? null : (input.scopeRef ?? null);
  // An app identifier is stored normalized (`007` → `7`), otherwise the text comparison with
  // `ai_usage.app_id::text` would never match.
  const scopeRef = input.scope === 'app' && ref !== null ? String(Number(ref)) : ref;
  const perBearer = input.perBearer === true;
  await bezugPruefen(input.scope, scopeRef, perBearer);
  try {
    const { rows } = await pool.query(
      `INSERT INTO app.ai_budget (scope, scope_ref, per_bearer, limit_tokens, limit_cost, currency,
                                  warn_percent, enforce, active, note, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
       RETURNING ${SPALTEN}`,
      [
        input.scope,
        scopeRef,
        perBearer,
        input.limitTokens,
        input.limitCost ?? null,
        input.limitCost != null ? (input.currency ?? null) : null,
        input.warnPercent,
        input.enforce,
        input.active,
        input.note || null,
        by,
      ]
    );
    return rows[0] as Record<string, unknown>;
  } catch (err) {
    if (istDoppelt(err)) {
      throw new AppError(409, 'CONFLICT', 'There is already a rule for this scope');
    }
    throw err;
  }
}

export async function getAiBudget(id: number): Promise<Record<string, unknown> | null> {
  const { rows } = await pool.query(`SELECT ${SPALTEN} FROM app.ai_budget WHERE id = $1`, [id]);
  return (rows[0] as Record<string, unknown> | undefined) ?? null;
}

/**
 * Change limits, threshold, enforcement and activity — the scope stays. The alert state is
 * reset: after a new limit the next overrun should report again, not be swallowed as
 * "already reported today".
 */
export async function updateAiBudget(
  id: number,
  input: UpdateAiBudgetInput,
  by: string
): Promise<Record<string, unknown> | null> {
  const { rows } = await pool.query(
    `UPDATE app.ai_budget
        SET limit_tokens = $2, limit_cost = $3, currency = $4, warn_percent = $5, enforce = $6,
            active = $7, note = $8, last_alert_state = NULL, last_alert_day = NULL,
            updated_at = now(), updated_by = $9
      WHERE id = $1
      RETURNING ${SPALTEN}`,
    [
      id,
      input.limitTokens,
      input.limitCost ?? null,
      input.limitCost != null ? (input.currency ?? null) : null,
      input.warnPercent,
      input.enforce,
      input.active,
      input.note || null,
      by,
    ]
  );
  return (rows[0] as Record<string, unknown> | undefined) ?? null;
}

export async function deleteAiBudget(id: number): Promise<Record<string, unknown> | null> {
  const { rows } = await pool.query(
    `DELETE FROM app.ai_budget WHERE id = $1 RETURNING ${SPALTEN}`,
    [id]
  );
  return (rows[0] as Record<string, unknown> | undefined) ?? null;
}
