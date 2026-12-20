/**
 * Pure parts of the element `agent-overview` (ADR 0594): the row as the server delivers it and
 * what a tile derives from it. Kept apart from the component so that they are testable without a
 * DOM.
 */

/** One agent as `/api/apps/:appId/agenten/uebersicht` delivers it — a row of `agent-metrics`. */
export interface AgentenZeile {
  agent: string;
  responsible: string | null;
  state: 'active' | 'paused' | 'off';
  runs: number;
  /** Runs a parent agent handed down — the agent worked, although nobody asked it directly. */
  delegated_runs: number;
  error_rate: number | null;
  intervention_rate: number | null;
  approvals_pending: number;
  budget_used: number | null;
  last_run_at: string | null;
  last_run_status: string | null;
  schedule_enabled: boolean;
  next_run_at: string | null;
  tasks_open: number | null;
  messages_unread: number | null;
  /** Questions of the agent waiting for its responsible person (Core ADR-117, ADR 0596). */
  questions_open: number | null;
  /** Core ADR-119, ADR 0598: how far it acts on its own — derived; `null` from an older Core. */
  autonomy_level?: string | null;
  /** Core ADR-119: a tool humans approved often and never rejected, without a rule yet. */
  rule_suggestion_tool?: string | null;
  /** The name the server gave the tool — what a person recognises. */
  rule_suggestion_label?: string | null;
  rule_suggestion_approved?: number | null;
  /** Core ADR-119: feedback on results — per agent, never per person. */
  rated_up?: number | null;
  rated_down?: number | null;
  next_task: string | null;
  running: number | null;
  cancel_run_id: string | null;
}

export type Ton = 'neutral' | 'gut' | 'warnung' | 'kritisch';

/**
 * How a tile is to be read at a glance: critical when the last run failed, a warning when a
 * human is needed (approval or question waiting) or the agent is paused, otherwise good — and neutral for an
 * agent that is switched off or has never run.
 */
export function kachelTon(a: AgentenZeile): Ton {
  if (a.state === 'off') return 'neutral';
  if (a.last_run_status === 'error') return 'kritisch';
  if (a.approvals_pending > 0 || (a.questions_open ?? 0) > 0 || a.state === 'paused') {
    return 'warnung';
  }
  if (a.last_run_status === 'cancelled') return 'warnung';
  return a.last_run_status ? 'gut' : 'neutral';
}

/** Is the schedule overdue — due in the past, waiting for the next tick? */
export function ueberfaellig(a: AgentenZeile, jetzt: number = Date.now()): boolean {
  if (!a.next_run_at) return false;
  const faellig = Date.parse(a.next_run_at);
  return Number.isFinite(faellig) && faellig < jetzt - 5 * 60_000;
}

/** Share as a whole percentage for the budget bar, clamped to 0–100; `null` without a limit. */
export function budgetProzent(a: AgentenZeile): number | null {
  if (a.budget_used === null || !Number.isFinite(a.budget_used)) return null;
  return Math.max(0, Math.min(100, Math.round(a.budget_used * 100)));
}

/** Tiles in the order a person responsible needs them: what needs her first, then by name. */
export function sortiert(zeilen: readonly AgentenZeile[]): AgentenZeile[] {
  const rang = (a: AgentenZeile) =>
    ({ kritisch: 0, warnung: 1, gut: 2, neutral: 3 })[kachelTon(a)] + (a.running ? -0.5 : 0);
  return [...zeilen].sort((a, b) => rang(a) - rang(b) || a.agent.localeCompare(b.agent));
}
