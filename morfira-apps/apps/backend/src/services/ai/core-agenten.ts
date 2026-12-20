import type { AiUsageKind, AppRole } from '@morfira/zod-schemas';

import { AppError } from '../../middleware/error-handler.js';
import { logger } from '../../logger.js';
import { currentRequestId } from '../request-context.js';
import { spracheVon } from '../texte/index.js';
import { assertWithinAiBudget } from './ai-budget.js';
import { recordAiUsage } from './ai-usage.js';
import { currentCostBearer, UNKNOWN_BEARER } from './cost-bearer.js';
import { INSTANZ_ADMIN_KOPF } from './agenten-rechte.js';
import { findCoreConnection } from './core-status.js';
import { buildProviderConfig, listLlmConnections, type LlmConnection } from './llm-connections.js';
import { MORFIRA_USAGE_HEADER, MORFIRA_USAGE_VALUE } from './providers/openai-compatible.js';

/**
 * **Core agents in Morfira** (Apps ADR 0510, Core ADR-086).
 *
 * Core is the machine, Morfira the workplace and the oversight (E1). This service talks to the
 * agent bridge `/v1/morfira/agents…` of Core — with the key of the Core connection (`act_as`),
 * **never** with the admin key of the administration. The bridge trusts Morfira's server; **Morfira checks
 * the permissions** (`darfAgent…` below) — Core knows only keys, Morfira knows roles,
 * app managers and responsible persons.
 *
 * Every request carries the person (`X-End-User`): Core books it as `started_by` or
 * `decided_by` and writes it into its audit trail. A run also carries `X-Morfira-Usage`:
 * Morfira counts it itself ({@link bucheAgentenLauf}) and against the person's quota (E7 c, I6) —
 * Core then does not hand it out again when its own runs are fetched.
 */

/** What a model call happened for — here: a run of a Core agent via step, element, person. */
export const AGENT_USAGE_KIND = 'agent' as const;

export interface CoreAgentSummary {
  name: string;
  parent: string | null;
  model: string | null;
  profile: string;
  active: boolean;
  paused: boolean;
  responsible: string | null;
  app_slug: string | null;
  is_template: boolean;
  template_of: string | null;
  owner: string | null;
  expires_at: string | null;
  heartbeat_enabled: boolean;
  heartbeat_cron: string | null;
  has_output_schema: boolean;
  output_schema: Record<string, unknown>;
  tools: string[];
  mcp_servers: string[];
  playbook_suggestion: boolean;
}

export interface CoreAgentRunResult {
  run_id: string;
  answer: string;
  finish_reason: string;
  agent_path: string[];
  tool_calls: Array<{ tool: string; arguments: unknown; error: boolean }>;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    cost?: number;
    currency?: string;
  };
  output_valid: boolean | null;
  output_error: string | null;
  approvals: string[];
  /** Core ADR-114: a dry run, and what it recorded instead of executing. */
  dry_run?: boolean;
  dry_actions?: Array<{
    agent: string;
    tool: string;
    arguments: unknown;
    category: string;
    needs_approval: boolean;
  }>;
}

export interface CoreApproval {
  id: string;
  requester: string;
  action_type: string;
  payload: Record<string, unknown>;
  status: string;
  decided_by: string | null;
  expires_at: string | null;
  created_at: string | null;
  result: string | null;
}

/** A question of an agent to its responsible person (Core ADR-117). */
export interface CoreQuestion {
  id: string;
  agent: string | null;
  run_id: string;
  question: string;
  /** Answers to choose from; empty = free text. */
  choices: string[];
  responsible: string;
  started_by: string | null;
  status: string;
  answer: string | null;
  answered_by: string | null;
  answered_at: string | null;
  followup_run_id: string | null;
  expires_at: string | null;
  created_at: string | null;
}

export interface CoreActiveRun {
  run_id: string;
  agent: string;
  current_agent: string;
  trigger: string;
  responsible: string | null;
  started_by: string | null;
  started_at: string;
  cancelling: boolean;
}

interface CoreZiel {
  basis: string;
  headers: Record<string, string>;
  connection: LlmConnection;
}

/** The Core connection including login — `null` if this instance runs without Core. */
export async function coreZiel(): Promise<CoreZiel | null> {
  const core = findCoreConnection(await listLlmConnections(null, { activeOnly: true }));
  if (!core) return null;
  const cfg = await buildProviderConfig(core);
  if (!cfg.baseUrl) return null;
  return {
    basis: cfg.baseUrl.replace(/\/$/, ''),
    headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
    connection: core,
  };
}

export interface AufrufOptionen {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Who Morfira acts for — login name; without: the server itself (`morfira`). */
  person?: string | null;
  /** Morfira counts this call itself (a run). */
  zaehltSelbst?: boolean;
  /**
   * The person is an instance admin — only then does Core give an agent permissions (Core ADR-109,
   * Apps ADR 0588). Without the statement the boundary stays closed: even an admin would get 403.
   */
  instanzAdmin?: boolean;
  timeoutMs?: number;
}

const STANDARD_TIMEOUT_MS = 15_000;
/** An agent run may take a while — tools, sub-agents, model. */
export const LAUF_TIMEOUT_MS = 10 * 60_000;

/**
 * The language Core's model writes in for the person (Mehrsprachigkeit AP9, Core ADR-112): Core's
 * prompts are English and name the answer language explicitly, taken from this header — the
 * person's stored choice, else Morfira's instance language (ADR 0589). If the lookup fails, the
 * header stays away and Core uses its own instance language.
 */
async function sprachKopf(person: string | null | undefined): Promise<Record<string, string>> {
  if (!person) return {};
  try {
    return { 'X-End-User-Language': await spracheVon(person) };
  } catch {
    return {};
  }
}

async function kopfzeilen(ziel: CoreZiel, o: AufrufOptionen): Promise<Record<string, string>> {
  const h: Record<string, string> = { ...ziel.headers, Accept: 'application/json' };
  if (o.body !== undefined) h['Content-Type'] = 'application/json';
  if (o.person) Object.assign(h, { 'X-End-User': o.person }, await sprachKopf(o.person));
  if (o.zaehltSelbst) h[MORFIRA_USAGE_HEADER] = MORFIRA_USAGE_VALUE;
  if (o.instanzAdmin) h[INSTANZ_ADMIN_KOPF] = 'true';
  const rid = currentRequestId();
  if (rid) h['X-Request-Id'] = rid;
  return h;
}

/** A call of the bridge. Errors of Core come with status, code and message as `AppError`. */
export async function coreAgenten<T>(pfad: string, o: AufrufOptionen = {}): Promise<T> {
  const ziel = await coreZiel();
  if (!ziel) {
    throw new AppError(
      409,
      'CORE_NOT_CONNECTED',
      'Agents need Morfira Core — this instance has no connection to the Core'
    ).withMessageKey('serverErrors.coreAgenten.notConnected');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? STANDARD_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${ziel.basis}/morfira${pfad}`, {
      method: o.method ?? 'GET',
      headers: await kopfzeilen(ziel, o),
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
      signal: controller.signal,
    });
  } catch (err) {
    const timedOut = controller.signal.aborted;
    throw new AppError(
      502,
      'CORE_UNREACHABLE',
      timedOut ? 'The Core does not respond in time' : 'The Core is not reachable',
      { cause: err instanceof Error ? err.message : String(err) }
    ).withMessageKey(
      timedOut ? 'serverErrors.coreAgenten.timeout' : 'serverErrors.coreAgenten.unreachable'
    );
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const b = (body ?? {}) as { code?: string; message?: string };
    // A Core before ADR-086 does not know the bridge — say that, instead of “not found”.
    if (res.status === 404 && !b.code) {
      throw new AppError(
        409,
        'CORE_OUTDATED',
        'The Core does not know the agent bridge yet (Core ADR-086)'
      ).withMessageKey('serverErrors.coreAgenten.outdated');
    }
    throw new AppError(
      res.status >= 500 ? 502 : res.status,
      'CORE_AGENT_ERROR',
      b.message ?? `Core responded ${res.status}`,
      { coreCode: b.code ?? null }
    ).withMessageKey('serverErrors.coreAgenten.noAnswer', { status: res.status });
  }
  return body as T;
}

/** The stream of a run as a raw response — the caller passes it on to the browser. */
export async function coreAgentenStrom(
  pfad: string,
  body: unknown,
  person: string,
  signal: AbortSignal
): Promise<{ res: Response; ziel: CoreZiel }> {
  const ziel = await coreZiel();
  if (!ziel) {
    throw new AppError(409, 'CORE_NOT_CONNECTED', 'Agents need Morfira Core').withMessageKey(
      'serverErrors.coreAgenten.needsCore'
    );
  }
  const res = await fetch(`${ziel.basis}/morfira${pfad}`, {
    method: 'POST',
    headers: {
      ...(await kopfzeilen(ziel, { body, person, zaehltSelbst: true })),
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    signal,
  });
  return { res, ziel };
}

// ── Lesen ───────────────────────────────────────────────────────────────────────────────────

export async function listeAgenten(filter: { app?: string; owner?: string } = {}): Promise<{
  agents_enabled: boolean;
  /** Time zone of the schedules (Core ADR-093); missing for a Core before that. */
  heartbeat_timezone?: string;
  agents: CoreAgentSummary[];
}> {
  const q = new URLSearchParams();
  if (filter.app) q.set('app', filter.app);
  if (filter.owner) q.set('owner', filter.owner);
  return coreAgenten(`/agents${q.size ? `?${q}` : ''}`);
}

export async function holeAgent(name: string): Promise<Record<string, unknown>> {
  return coreAgenten(`/agents/${encodeURIComponent(name)}`);
}

// ── Rechte ──────────────────────────────────────────────────────────────────────────────────

export interface Person {
  username: string;
  isAdmin: boolean;
}

/** The person's role in every app whose slug an agent can carry. */
export type RollenJeApp = (slug: string) => Promise<AppRole | null>;

/**
 * **Who may edit an agent** (graded): the instance admin every one; the
 * app manager (role `admin` of the app) the agents of **their** app; the person their **personal**
 * agent. Nobody else — not even the person responsible: being responsible means overseeing, not
 * rebuilding.
 */
export async function darfAgentBearbeiten(
  agent: Pick<CoreAgentSummary, 'app_slug' | 'owner'>,
  person: Person,
  rolle: RollenJeApp
): Promise<boolean> {
  if (person.isAdmin) return true;
  if (agent.owner) return agent.owner === person.username;
  if (agent.app_slug) return (await rolle(agent.app_slug)) === 'admin';
  return false;
}

/** Who may cancel a run and see an approval: admin, person responsible, starter. */
/**
 * Manage the approval rules of an agent (Core ADR-087): a rule makes the decision of the
 * person responsible **in advance** — so only the admin or the person responsible themselves, and never
 * for a personal agent (it can never do more than its template). `null` = allowed, otherwise the
 * reason (English text plus translation key). That the person may edit the agent at all is checked by the caller beforehand.
 */
export function regelnVerwaltenVerboten(
  a: Pick<CoreAgentSummary, 'responsible' | 'owner' | 'template_of'>,
  p: Person
): { text: string; key: string } | null {
  if (p.isAdmin) return null;
  if (a.owner || a.template_of) {
    return {
      text: 'Personal agents get no approval rules',
      key: 'serverErrors.coreAgentenRegeln.personalAgent',
    };
  }
  if (a.responsible !== p.username) {
    return {
      text: 'Only the person responsible for the agent sets approval rules',
      key: 'serverErrors.coreAgentenRegeln.responsibleOnly',
    };
  }
  return null;
}

/** Does the tool belong to the agent — bound directly or via one of its MCP servers? */
export function werkzeugDesAgenten(
  a: Pick<CoreAgentSummary, 'tools' | 'mcp_servers'>,
  tool: string
): boolean {
  return a.tools.includes(tool) || a.mcp_servers.some((s) => tool.startsWith(`mcp_${s}_`));
}

export function beaufsichtigt(
  eintrag: { responsible?: string | null; started_by?: string | null },
  person: Person
): boolean {
  return (
    person.isAdmin ||
    (!!eintrag.responsible && eintrag.responsible === person.username) ||
    (!!eintrag.started_by && eintrag.started_by === person.username)
  );
}

// ── Starten ─────────────────────────────────────────────────────────────────────────────────

export interface StartOptionen {
  question: string;
  variables?: Record<string, unknown>;
  /** Who the run is for — carries `started_by` in Core, the usage in Morfira. */
  person: string;
  appId: number | null;
  /**
   * A dry run (Core ADR-114): the agent thinks and reads, what it would change is recorded
   * (`dry_actions`) instead of done. Only the test run of the workspace sets it — a step or an
   * element that ran "dry" would silently do nothing.
   */
  dryRun?: boolean;
  /** Core ADR-116: the run this one repeats — Core books it as predecessor. */
  wiederholt?: string;
}

/**
 * The path a run starts on. A dry run has **its own path**, not a field in the body: a Core
 * that does not know dry runs would ignore a field and run for real; an unknown path it answers
 * with 404 ({@link keinProbelauf}).
 */
export const laufPfad = (name: string, probe: boolean): string =>
  `/agents/${encodeURIComponent(name)}/${probe ? 'dry-run' : 'run'}`;

/** The Core is older than dry runs (Core ADR-114) — said plainly, and nothing ran. */
export const keinProbelauf = (): AppError =>
  new AppError(
    409,
    'CORE_OUTDATED',
    'The Core does not know dry runs yet (Core ADR-114) — nothing was run'
  ).withMessageKey('serverErrors.coreAgenten.noDryRun');

/**
 * Starts an agent, waits for the response and **books** the usage (quota checked beforehand).
 * For steps and actions; the element takes the stream ({@link coreAgentenStrom}).
 */
export async function starteAgent(name: string, o: StartOptionen): Promise<CoreAgentRunResult> {
  await assertWithinAiBudget({ kind: AGENT_USAGE_KIND, appId: o.appId });
  const beginn = Date.now();
  try {
    const ergebnis = await coreAgenten<CoreAgentRunResult>(laufPfad(name, o.dryRun === true), {
      method: 'POST',
      body: {
        question: o.question,
        variables: o.variables ?? {},
        mode: 'wait',
        ...(o.wiederholt ? { retry_of: o.wiederholt } : {}),
      },
      person: o.person,
      zaehltSelbst: true,
      timeoutMs: LAUF_TIMEOUT_MS,
    });
    await bucheAgentenLauf(name, o, ergebnis.usage, Date.now() - beginn, null);
    return ergebnis;
  } catch (err) {
    const code = err instanceof AppError ? err.code : 'AGENT_ERROR';
    await bucheAgentenLauf(name, o, undefined, Date.now() - beginn, code);
    // The bridge exists (the agent was just read through it) — an unknown path is the dry run.
    if (o.dryRun && code === 'CORE_OUTDATED') throw keinProbelauf();
    throw err;
  }
}

/** A row in `ai_usage` — exactly once per run, on success as on error (like the counting point). */
export async function bucheAgentenLauf(
  name: string,
  o: Pick<StartOptionen, 'person' | 'appId'>,
  usage: CoreAgentRunResult['usage'] | undefined,
  dauerMs: number,
  fehler: string | null,
  /** Under which kind it is booked — the conversation with the assistant counts separately (ADR 0547). */
  kind: AiUsageKind = AGENT_USAGE_KIND
): Promise<void> {
  try {
    const traeger = currentCostBearer();
    const core = (await coreZiel())?.connection ?? null;
    const kosten =
      typeof usage?.cost === 'number' && Number.isFinite(usage.cost) ? usage.cost : null;
    await recordAiUsage({
      bearer: traeger?.bearer && traeger.bearer !== UNKNOWN_BEARER ? traeger.bearer : o.person,
      appId: o.appId ?? traeger?.appId ?? null,
      kind,
      runId: traeger?.runId ?? null,
      actionId: traeger?.actionId ?? null,
      workflowId: traeger?.workflowId ?? null,
      model: `agent:${name}`,
      connectionSlug: core?.slug ?? null,
      inputTokens: usage?.prompt_tokens ?? 0,
      outputTokens: usage?.completion_tokens ?? 0,
      estimated: false,
      cost: kosten,
      currency: kosten !== null ? (usage?.currency ?? 'EUR') : null,
      costSource: kosten !== null ? 'provider' : 'none',
      durationMs: dauerMs,
      ok: fehler === null,
      errorCode: fehler,
      // Core is the own facility; whether its models leave the house is protected by it itself
      // (Core ADR-050) — Morfira never sees the values of the tools.
      dataLocation: 'local',
      pii: null,
      anCore: true,
    });
  } catch (err) {
    logger.warn({ err }, 'core-agenten: Verbrauch nicht gebucht');
  }
}
