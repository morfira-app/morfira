import type { PiiType } from '@morfira/builder-shared';

/**
 * The response of `GET /api/admin/operations/ai-usage` (ADR 0180) — mirrored from
 * `apps/backend/src/services/ai/ai-usage.ts`. Amounts per currency as stored, plus converted into
 * the instance currency (ADR 0182).
 */
export interface AiUsageCost {
  currency: string;
  amount: number;
}

/** Amounts in the instance currency; what stayed without a rate is listed separately in `missing`. */
export interface AiConvertedCost {
  currency: string;
  amount: number;
  missing: AiUsageCost[];
}

/** Where the costs of a usage row come from (ADR 0182). */
export type AiCostSource = 'provider' | 'price_list' | 'none';

export interface AiUsageBucket {
  key: string;
  label: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedTokens: number;
  costs: AiUsageCost[];
  converted: AiConvertedCost;
  /** Tokens per origin of the costs: provider, price list, no price. */
  sourceTokens: Record<AiCostSource, number>;
  today: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costs: AiUsageCost[];
    converted: AiConvertedCost;
  };
}

export interface AiUsageDay {
  day: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AiUsageOverview {
  timezone: string;
  /** Instance currency (`ai.cost.currency`, default EUR). */
  currency: string;
  /** Currencies with costs in the period but without a rate into the instance currency. */
  missingRates: string[];
  days: number;
  total: AiUsageBucket;
  byApp: AiUsageBucket[];
  byBearer: AiUsageBucket[];
  byKind: AiUsageBucket[];
  byModel: AiUsageBucket[];
  /** The total by origin (ADR 0463): `apps` = Morfira, `core` = Core's own runs. */
  bySource: AiUsageBucket[];
  /** Broken down per origin: `apps|<kind>`, `core|<cost bearer>`. */
  bySourceDetail: AiUsageBucket[];
  /** State of the retrieval from Core (`core-kosten.ts`). */
  core: CoreKostenStand;
  daily: AiUsageDay[];
  writeFailures: number;
}

/** State of the retrieval of Core's own runs — mirrored from `services/ai/core-kosten.ts`. */
export type CoreKostenStand =
  | { kind: 'no-core' }
  | { kind: 'pending'; connection: string }
  | { kind: 'unreachable'; connection: string; reason: string; at: string }
  | { kind: 'outdated'; connection: string; at: string }
  | { kind: 'ok'; connection: string; at: string; imported: number };

/**
 * A rule of the AI quota with its state today — `GET /api/admin/operations/ai-budgets`
 * (ADR 0181), mirrored from `apps/backend/src/services/ai/ai-budget.ts` (`AiBudgetStatus`).
 */
export interface AiBudgetRule {
  id: number;
  scope: 'instance' | 'app' | 'user' | 'function';
  scopeRef: string | null;
  /** Function rule per cost bearer (ADR 0183): each bearer has its own limit. */
  perBearer: boolean;
  /** For `perBearer`: the most exhausted bearer of the day (`null`: none today). */
  bearer: string | null;
  limitTokens: number;
  limitCost: number | null;
  currency: string | null;
  warnPercent: number;
  enforce: boolean;
  active: boolean;
  note: string | null;
  usedTokens: number;
  usedCost: number;
  /** Currencies with costs today that this rule does not see for lack of a rate (ADR 0182). */
  unconvertedCurrencies: string[];
  /** 1 = 100 %; the higher exhaustion of tokens and costs. */
  ratio: number;
  state: 'ok' | 'warning' | 'exhausted';
}

export interface AiBudgetList {
  timezone: string;
  /** Instance currency — the default for a new cost limit. */
  currency: string;
  rules: AiBudgetRule[];
  /** Superseded settings that are set anyway — they no longer take effect (ADR 0183). */
  legacy: Array<{ key: string; value: string }>;
}

/**
 * Prices, rates and instance currency — `GET /api/admin/operations/ai-costs` (ADR 0182), mirrored from
 * `apps/backend/src/services/ai/ai-cost.ts`.
 */
export interface AiPrice {
  id: number;
  /** `@<connection>/<model>` or `@<connection>` for the fallback. */
  modelRef: string;
  connectionSlug: string;
  model: string | null;
  inputPerMillion: number;
  outputPerMillion: number;
  currency: string;
  note: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface AiExchangeRate {
  /** 1 `from` = `rate` `to`. */
  from: string;
  to: string;
  rate: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface AiCostSettings {
  currency: string;
  rates: AiExchangeRate[];
  prices: AiPrice[];
}

/** Preview of the recalculation — `GET /api/admin/operations/ai-costs/backfill`. */
export interface AiCostBackfillGroup {
  connectionSlug: string | null;
  model: string | null;
  connectionAssumed: boolean;
  rows: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estimated: boolean;
  price: {
    modelRef: string;
    fallback: boolean;
    inputPerMillion: number;
    outputPerMillion: number;
    currency: string;
  } | null;
  cost: number | null;
}

export interface AiCostBackfillPreview {
  defaultConnection: string | null;
  rows: number;
  pricedRows: number;
  costs: AiUsageCost[];
  groups: AiCostBackfillGroup[];
}

/**
 * The evaluation of the PII protection's measurement mode — `GET /api/admin/operations/ai-usage/pii`
 * (ADR 0186), mirrored from `apps/backend/src/services/ai/ai-pii-sicht.ts`. Counts only.
 */
/** The types of the shared detection (`@morfira/builder-shared`, precedence order). */
export type AiPiiType = PiiType;

export interface AiPiiZahlen {
  calls: number;
  callsWithHits: number;
  hits: number;
  files: number;
  incomplete: number;
}

export interface AiPiiEimer extends AiPiiZahlen {
  key: string;
  label: string;
  byType: Partial<Record<AiPiiType, number>>;
  today: AiPiiZahlen;
}

export interface AiPiiOverview {
  /** `protect`: the most recent inspected call was protected (ADR 0255); otherwise only measured. */
  mode: 'measure' | 'protect';
  /** Inspected calls in the period per applied action. */
  modes: Partial<Record<'measure' | 'pseudonymize' | 'redact' | 'block', number>>;
  timezone: string;
  days: number;
  measuredSince: string | null;
  allCalls: { period: number; today: number };
  total: AiPiiEimer;
  byType: Array<{ type: AiPiiType; hits: number; calls: number; todayHits: number }>;
  byApp: AiPiiEimer[];
  byKind: AiPiiEimer[];
  byConnection: AiPiiEimer[];
  measureFailures: number;
}

/** A Core model and how Core protects it (`GET …/ai-usage/core-privacy`, Core ADR-052). */
export interface CorePrivacyModel {
  name: string;
  dataLocation: 'local' | 'external';
  dataLocationSource: 'set' | 'derived';
  piiAction: 'pseudonymize' | 'redact' | 'block' | 'measure' | 'off';
  fileAction: 'block' | 'allow';
}

export interface CorePrivacySetup {
  slug: string;
  mode: string;
  models: string[];
  partial: boolean;
  guardrail: boolean;
  lage: 'local' | 'protected' | 'unprotected' | 'unknown';
  filesAllowed: boolean;
  external: string[];
}

export type CorePrivacyResult =
  | { kind: 'no-core' }
  | { kind: 'unreachable'; connection: string; reason: string }
  | { kind: 'outdated'; connection: string }
  | { kind: 'ok'; connection: string; models: CorePrivacyModel[]; setups: CorePrivacySetup[] };
