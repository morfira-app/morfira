import type { AgentMetricsView } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { agentenUmfang, siehtInhalt, type AgentenWahl } from './agenten-sicht.js';
import {
  beaufsichtigt,
  coreAgenten,
  type CoreActiveRun,
  type CoreAgentSummary,
  type Person,
} from './core-agenten.js';

/**
 * **Activity and figures of the Core agents as rows** (Apps ADR 0593, Core ADR-113).
 *
 * Core answers with nested objects; the elements of a page want flat rows. This file is the one
 * place that turns one into the other — and the one place that adds what only Morfira knows:
 * the **cost of a single run** (`app.ai_usage`, joined over the identifier of the request, spike
 * V1). Cost per agent comes from Core, at the price of the agent's model.
 */

/** A run as Core's `/agent-activity` delivers it. */
export interface CoreLauf {
  id: string;
  agent: string;
  app_slug: string | null;
  trigger: string;
  question: string | null;
  answer: string | null;
  agent_path: string[];
  tokens_in: number;
  tokens_out: number;
  duration_ms: number;
  status: string;
  error: string | null;
  finish_reason: string | null;
  output_valid: boolean | null;
  tool_calls: number | null;
  source: string | null;
  request_id: string | null;
  responsible: string | null;
  started_by: string | null;
  created_at: string | null;
  approvals: Record<string, number>;
}

export interface CoreAktivitaet {
  since: string;
  until: string;
  total: number;
  items: CoreLauf[];
}

/** The figures of one agent as Core's `/agent-metrics` delivers them. */
export interface CoreAgentKennzahlen {
  agent: string;
  app_slug: string | null;
  responsible: string | null;
  active: boolean;
  paused: boolean;
  personal: boolean;
  runs: number;
  delegated_runs: number;
  by_status: Record<string, number>;
  by_trigger: Record<string, number>;
  error_rate: number | null;
  cancel_rate: number | null;
  tokens_in: number;
  tokens_out: number;
  cost: number | null;
  avg_duration_ms: number | null;
  max_duration_ms: number | null;
  runs_tool_calls_known: number;
  runs_without_tools: number;
  output_checked: number;
  output_valid: number;
  finish_reasons: Record<string, number>;
  tools: Array<{ tool: string; calls: number; errors: number; avg_duration_ms: number | null }>;
  approvals: {
    total: number;
    by_status: Record<string, number>;
    by_rule: number;
    avg_decision_seconds: number | null;
  };
  interventions: { cancelled: number; rejected: number; rate: number | null };
  budget: { tokens_today: number; max_tokens_per_day: number | null };
  last_run: {
    id: string;
    at: string | null;
    status: string;
    trigger: string;
    finish_reason: string | null;
  } | null;
  /** Core ADR-119: how far it acts on its own — derived, never set (older Core: missing). */
  autonomy?: { level: string; outward_tools: string[]; rules: number } | null;
  /** Core ADR-119: tools a human approved often and never rejected, without a rule yet. */
  rule_suggestions?: Array<{ tool: string; label?: string; approved: number }>;
  /** Core ADR-119: feedback of the people who started a run — per agent, never per person. */
  ratings?: { up: number; down: number };
  helpful_rate?: number | null;
}

export interface CoreKennzahlen {
  since: string;
  until: string;
  statuses: string[];
  triggers: string[];
  totals: {
    agents: number;
    runs: number;
    errors: number;
    cancelled: number;
    error_rate: number | null;
    tokens_in: number;
    tokens_out: number;
    cost: number;
    cost_unknown: number;
    currency: string;
    approvals: number;
    approvals_by_rule: number;
  };
  agents: CoreAgentKennzahlen[];
  timeline: Array<{ day: string; runs: number; errors: number; cancelled: number; tokens: number }>;
}

/** What is waiting at one agent, as Core's `/agent-queue` delivers it. */
export interface CoreWarteschlange {
  agent: string;
  tasks_open: number;
  tasks_in_progress: number;
  next_task: { id: string; title: string; created_at: string | null } | null;
  messages_unread: number;
  approvals_pending: number;
  /** Questions of the agent waiting for its responsible person (Core ADR-117; older Core: none). */
  questions_open?: number;
  running: CoreActiveRun[];
}

export type Zeile = Record<string, unknown>;

export async function holeAktivitaet(q: URLSearchParams, p: Person): Promise<CoreAktivitaet> {
  return coreAgenten<CoreAktivitaet>(`/agent-activity?${q}`, { person: p.username });
}

export async function holeKennzahlen(q: URLSearchParams, p: Person): Promise<CoreKennzahlen> {
  return coreAgenten<CoreKennzahlen>(`/agent-metrics?${q}`, { person: p.username });
}

/**
 * What is waiting at the agents. A Core before the queue (ADR-113, point 8) answers 404 — then
 * there is no queue to show, and the figures stand without it.
 */
export async function holeWarteschlange(
  q: URLSearchParams,
  p: Person
): Promise<Map<string, CoreWarteschlange>> {
  try {
    const antwort = await coreAgenten<{ agents: CoreWarteschlange[] }>(`/agent-queue?${q}`, {
      person: p.username,
    });
    return new Map(antwort.agents.map((a) => [a.agent, a]));
  } catch (err) {
    if (err instanceof AppError && err.code === 'CORE_OUTDATED') return new Map();
    throw err;
  }
}

// ── Cost of a run ──────────────────────────────────────────────────────────────────────────

export interface LaufKosten {
  /** `null`: booked, but without a price (a local model, or a model without one). */
  cost: number | null;
  currency: string | null;
}

/**
 * The cost of runs by the identifier of their request (spike V1): a run started in Morfira is
 * booked there (`agent`, `persoenlich`), one Core started itself arrives with the pickup
 * (`core`). A request without a booking is missing from the map — unknown, not free.
 */
export async function kostenJeAnfrage(requestIds: string[]): Promise<Map<string, LaufKosten>> {
  const ids = [...new Set(requestIds.filter((id) => id))];
  if (ids.length === 0) return new Map();
  const { rows } = await pool.query<{
    request_id: string;
    cost: string | null;
    currency: string | null;
  }>(
    `SELECT request_id, SUM(cost) AS cost, MIN(currency) AS currency
       FROM app.ai_usage
      WHERE request_id = ANY($1::text[]) AND kind IN ('agent', 'persoenlich', 'core')
      GROUP BY request_id`,
    [ids]
  );
  return new Map(
    rows.map((r) => [
      r.request_id,
      { cost: r.cost === null ? null : Number(r.cost), currency: r.currency },
    ])
  );
}

// ── Rows ───────────────────────────────────────────────────────────────────────────────────

const anteil = (teil: number, ganzes: number): number | null =>
  ganzes > 0 ? Math.round((teil / ganzes) * 1000) / 1000 : null;

const summe = (werte: Record<string, number>): number =>
  Object.values(werte).reduce((a, b) => a + b, 0);

/** Pure: a run as a row — question and answer only for whoever may read them. */
export function laufZeile(l: CoreLauf, p: Person, kosten: Map<string, LaufKosten>): Zeile {
  const inhalt = siehtInhalt(l, p);
  const k = l.request_id ? kosten.get(l.request_id) : undefined;
  return {
    id: l.id,
    agent: l.agent,
    app_slug: l.app_slug,
    started_at: l.created_at,
    trigger: l.trigger,
    status: l.status,
    finish_reason: l.finish_reason,
    output_valid: l.output_valid,
    tool_calls: l.tool_calls,
    approvals: summe(l.approvals ?? {}),
    approvals_pending: l.approvals?.['pending'] ?? 0,
    approvals_rejected: l.approvals?.['rejected'] ?? 0,
    question: inhalt ? l.question : null,
    answer: inhalt ? l.answer : null,
    error: inhalt ? l.error : l.error ? 'error' : null,
    tokens_in: l.tokens_in,
    tokens_out: l.tokens_out,
    tokens: l.tokens_in + l.tokens_out,
    duration_ms: l.duration_ms,
    cost: k ? k.cost : null,
    currency: k ? k.currency : null,
    responsible: l.responsible,
    started_by: l.started_by,
    path: (l.agent_path ?? []).join(' → '),
  };
}

type Zeitplan = Pick<CoreAgentSummary, 'heartbeat_enabled' | 'heartbeat_cron'> & {
  last_heartbeat_at?: string | null;
  next_run_at?: string | null;
};

/** Pure: what is waiting at an agent as columns — and which running run this person may cancel. */
export function warteSpalten(w: CoreWarteschlange | undefined, p?: Person): Zeile {
  if (!w) {
    return {
      tasks_open: null,
      tasks_in_progress: null,
      next_task: null,
      messages_unread: null,
      questions_open: null,
      running: null,
      running_since: null,
      cancel_run_id: null,
    };
  }
  // Cancel: whoever is responsible for the run, started it, or is instance admin (ADR 0510).
  const abbrechbar = p ? w.running.find((r) => !r.cancelling && beaufsichtigt(r, p)) : undefined;
  return {
    tasks_open: w.tasks_open,
    tasks_in_progress: w.tasks_in_progress,
    next_task: w.next_task?.title ?? null,
    messages_unread: w.messages_unread,
    questions_open: w.questions_open ?? 0,
    running: w.running.length,
    running_since: w.running[0]?.started_at ?? null,
    cancel_run_id: abbrechbar?.run_id ?? null,
  };
}

/** Pure: the figures of one agent as a flat row. */
export function agentZeile(
  a: CoreAgentKennzahlen,
  currency: string,
  plan?: Zeitplan,
  warteschlange?: CoreWarteschlange,
  p?: Person
): Zeile {
  const status = a.by_status ?? {};
  const freigaben = a.approvals.by_status ?? {};
  const limit = a.budget.max_tokens_per_day;
  return {
    agent: a.agent,
    app_slug: a.app_slug,
    responsible: a.responsible,
    active: a.active,
    paused: a.paused,
    state: !a.active ? 'off' : a.paused ? 'paused' : 'active',
    runs: a.runs,
    delegated_runs: a.delegated_runs,
    ok: status['ok'] ?? 0,
    errors: status['error'] ?? 0,
    cancelled: status['cancelled'] ?? 0,
    error_rate: a.error_rate,
    cancel_rate: a.cancel_rate,
    tokens_in: a.tokens_in,
    tokens_out: a.tokens_out,
    tokens: a.tokens_in + a.tokens_out,
    cost: a.cost,
    currency: a.cost === null ? null : currency,
    cost_per_run: a.cost !== null && a.runs > 0 ? Math.round((a.cost / a.runs) * 1e6) / 1e6 : null,
    avg_duration_ms: a.avg_duration_ms,
    max_duration_ms: a.max_duration_ms,
    runs_without_tools: a.runs_without_tools,
    without_tools_rate: anteil(a.runs_without_tools, a.runs_tool_calls_known),
    output_checked: a.output_checked,
    output_valid: a.output_valid,
    output_valid_rate: anteil(a.output_valid, a.output_checked),
    approvals: a.approvals.total,
    // Waiting **now** where Core says so; otherwise the pending ones of the period.
    approvals_pending: warteschlange?.approvals_pending ?? freigaben['pending'] ?? 0,
    approvals_rejected: freigaben['rejected'] ?? 0,
    approvals_by_rule: a.approvals.by_rule,
    rule_share: anteil(a.approvals.by_rule, a.approvals.total),
    avg_decision_seconds: a.approvals.avg_decision_seconds,
    interventions: a.interventions.cancelled + a.interventions.rejected,
    intervention_rate: a.interventions.rate,
    tokens_today: a.budget.tokens_today,
    max_tokens_per_day: limit,
    budget_used: limit ? anteil(a.budget.tokens_today, limit) : null,
    last_run_at: a.last_run?.at ?? null,
    last_run_status: a.last_run?.status ?? null,
    last_run_id: a.last_run?.id ?? null,
    schedule_enabled: plan?.heartbeat_enabled ?? false,
    schedule: plan?.heartbeat_cron ?? null,
    last_scheduled_at: plan?.last_heartbeat_at ?? null,
    next_run_at: plan?.next_run_at ?? null,
    // Core ADR-119 — flat, so that a table, a KPI and the tile read the same columns.
    autonomy_level: a.autonomy?.level ?? null,
    outward_tools: a.autonomy ? a.autonomy.outward_tools.join(', ') : null,
    approval_rules: a.autonomy?.rules ?? null,
    rule_suggestion_tool: a.rule_suggestions?.[0]?.tool ?? null,
    rule_suggestion_label: a.rule_suggestions?.[0]?.label ?? a.rule_suggestions?.[0]?.tool ?? null,
    rule_suggestion_approved: a.rule_suggestions?.[0]?.approved ?? null,
    rated_up: a.ratings?.up ?? null,
    rated_down: a.ratings?.down ?? null,
    helpful_rate: a.helpful_rate ?? null,
    ...warteSpalten(warteschlange, p),
  };
}

/** Pure: the rows of one view of the figures. */
export function kennzahlenZeilen(
  k: CoreKennzahlen,
  view: AgentMetricsView,
  plaene: Map<string, Zeitplan> = new Map(),
  warteschlangen: Map<string, CoreWarteschlange> = new Map(),
  p?: Person
): Zeile[] {
  if (view === 'timeline') return k.timeline.map((t) => ({ ...t }));
  if (view === 'tools') {
    return k.agents.flatMap((a) =>
      a.tools.map((t) => ({
        agent: a.agent,
        tool: t.tool,
        calls: t.calls,
        errors: t.errors,
        error_rate: anteil(t.errors, t.calls),
        avg_duration_ms: t.avg_duration_ms,
      }))
    );
  }
  if (view === 'totals') {
    const t = k.totals;
    const zeilen = k.agents;
    const sum = (f: (a: CoreAgentKennzahlen) => number) => zeilen.reduce((n, a) => n + f(a), 0);
    const eingriffe = sum((a) => a.interventions.cancelled + a.interventions.rejected);
    const geprueft = sum((a) => a.output_checked);
    const bekannt = sum((a) => a.runs_tool_calls_known);
    return [
      {
        since: k.since,
        until: k.until,
        agents: t.agents,
        runs: t.runs,
        errors: t.errors,
        cancelled: t.cancelled,
        error_rate: t.error_rate,
        tokens_in: t.tokens_in,
        tokens_out: t.tokens_out,
        tokens: t.tokens_in + t.tokens_out,
        cost: t.cost,
        cost_unknown: t.cost_unknown,
        currency: t.currency,
        approvals: t.approvals,
        approvals_pending: sum((a) => a.approvals.by_status['pending'] ?? 0),
        approvals_by_rule: t.approvals_by_rule,
        rule_share: anteil(t.approvals_by_rule, t.approvals),
        interventions: eingriffe,
        intervention_rate: anteil(eingriffe, t.runs),
        runs_without_tools: sum((a) => a.runs_without_tools),
        without_tools_rate: anteil(
          sum((a) => a.runs_without_tools),
          bekannt
        ),
        output_valid_rate: anteil(
          sum((a) => a.output_valid),
          geprueft
        ),
      },
    ];
  }
  return k.agents.map((a) =>
    agentZeile(a, k.totals.currency, plaene.get(a.agent), warteschlangen.get(a.agent), p)
  );
}

/**
 * One row per agent the person sees figures of: figures of the period, schedule, and what is
 * waiting right now — the rows of the `agent-metrics` source (view `agents`) and of the element
 * `agent-overview` (ADR 0594). `null`: the person sees no agent here.
 */
export async function agentenZeilen(
  p: Person,
  wahl: AgentenWahl,
  days: number
): Promise<Zeile[] | null> {
  const { kennzahlen, agenten } = await agentenUmfang(p, wahl);
  if (!kennzahlen) return null;
  const jetzt = new URLSearchParams(kennzahlen);
  kennzahlen.set('since', new Date(Date.now() - days * 86_400_000).toISOString());
  const [antwort, warteschlangen] = await Promise.all([
    holeKennzahlen(kennzahlen, p),
    holeWarteschlange(jetzt, p),
  ]);
  const plaene = new Map(agenten.map((a) => [a.name, a]));
  return kennzahlenZeilen(antwort, 'agents', plaene, warteschlangen, p);
}
