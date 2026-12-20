import {
  AUSLOESER_OHNE_MENSCHEN,
  deriveActionRisk,
  normalizeActionConfig,
  normalizeWorkflowConfig,
  type ActionConfig,
  type ActionRisk,
  type ConnectorOperationLookup,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { operationenFuerStufe, sichtbareConnectoren } from '../http-connectors/operation-stufe.js';
import { grundTextIn } from './tools-daten.js';
import { text } from '../texte/index.js';
import { folgeWorkflowsFinder } from '../workflows/folge-workflows.js';

/**
 * **What runs without a human's click is not switched on by an agent with an external effect**
 * (ADR 0448: "Agents execute, humans take responsibility").
 *
 * The review for ADR 0446 found the path (N1): `build_create_workflow` with `triggerEvent:
 * "action:completed"` and a `connector_call` to a writing operation — the workflow was
 * switched on immediately, and the next harmless click of a human sent `POST /items`. The interval-based
 * poll was already created switched off (ADR 0445), event and schedule were not.
 *
 * **The rule, one yardstick:** the effect of a workflow or an action is the risk level of the
 * actions (`deriveActionRisk`, ADR 0252/0446) — with sub-actions and connector operations as they are
 * **now**. `confirm` means external effect (deleting, sending, authored SQL, unknown things …);
 * `autonomous` means: only records that the undo captures per run, and operations that
 * demonstrably only read. A second yardstick for automations would be the next gap.
 *
 * What runs **without a human**: a switched-on workflow with event, schedule or interval-based poll (also
 * a subscription to a "manual" one — the events do not check the type), a switched-on action with a
 * webhook — and everything one of them reaches via `invoke_action`, `for_each`, `parallel`, `try` or
 * `invoke_workflow`. This deliberately overestimates: a reference to a switched-off action
 * counts too.
 */

/** A trigger that fires without a human's click? (`event`, `cron`, `poll`) */
export function ausloeserOhneMenschen(triggerType: string | null | undefined): boolean {
  return (AUSLOESER_OHNE_MENSCHEN as readonly string[]).includes(triggerType ?? '');
}

/** All identifiers under a key — also in `branches` (`parallel`) and nested. */
function kennungen(wert: unknown, schluessel: string, aus = new Set<number>()): Set<number> {
  if (Array.isArray(wert)) {
    for (const w of wert) kennungen(w, schluessel, aus);
  } else if (wert && typeof wert === 'object') {
    for (const [k, v] of Object.entries(wert as Record<string, unknown>)) {
      if (k === schluessel && typeof v === 'number' && Number.isInteger(v)) aus.add(v);
      else kennungen(v, schluessel, aus);
    }
  }
  return aus;
}

/** The target apps of a workflow — a step sees their connectors. */
function zielApps(config: unknown): Set<number> {
  return kennungen(config, 'targetAppId');
}

function aktionsConfig(raw: unknown): ActionConfig | null {
  try {
    return normalizeActionConfig(raw);
  } catch {
    return null; // broken: like not found — strict
  }
}

/** Switched-on actions of the named apps — for sub-actions. */
async function aktionenNachschlagen(apps: Iterable<number>): Promise<Map<number, ActionConfig>> {
  const ids = [...new Set(apps)];
  const map = new Map<number, ActionConfig>();
  if (ids.length === 0) return map;
  const { rows } = await pool.query<{ id: number; config: unknown }>(
    'SELECT id, config FROM app.application_action WHERE app_id = ANY($1::int[]) AND is_active = true',
    [ids]
  );
  for (const r of rows ?? []) {
    const c = aktionsConfig(r.config);
    if (c) map.set(r.id, c);
  }
  return map;
}

/** Connectors of all named apps (and the instance-wide ones) — an identifier means the same everywhere. */
async function operationenAller(apps: Iterable<number | null>): Promise<ConnectorOperationLookup> {
  const lookups = await Promise.all([...new Set(apps)].map((a) => operationenFuerStufe(a)));
  return (id, key) => {
    for (const l of lookups) {
      const c = l(id, key);
      if (c) return c;
    }
    return undefined;
  };
}

/**
 * The effect of an automation — for human and agent in reasons. `aussen`: it must not run without a
 * human's consent without humans. The reasons are written in one language (`sprache` of
 * `aktionsWirkung`/`workflowWirkung`): English for a model, the person's for a request for consent.
 */
export interface AutomatikWirkung {
  aussen: boolean;
  /** What the automation itself does to the outside. */
  gruende: string[];
  /**
   * Switched-on follow-up workflows that it triggers without humans — by name and with what they do.
   * Strict: every one counts, even one that only writes records (ADR 0448; relaxation deliberately not made).
   */
  folge?: string[];
}

type Knoten = Record<string, unknown>;

function knotenVon(config: ActionConfig): Knoten[] {
  return (config.nodes ?? []).filter((n) => n.type !== 'start') as unknown as Knoten[];
}

/**
 * **Reading foreign systems without humans** (ADR 0448 § 1, correction round B): a `connector_call` that
 * demonstrably only reads, and a `query` against an external database are, for an action's level,
 * no reason to ask a follow-up question — a human clicks, and sees what is read. In an automation
 * of an agent the same reading runs without humans, on the beat of an event that the agent itself can
 * trigger, and what it reads can end up in a table that the agent may read. That is why it counts
 * here as an external effect — like the reading interval-based poll, which is always created switched off
 * (ADR 0445). Sub-actions are read along.
 */
function fremdesLesen(
  knoten: Knoten[],
  aktionen: Map<number, ActionConfig>,
  sprache: string,
  gesehen: Set<number> = new Set()
): Array<{ text: string; operation?: string }> {
  const out: Array<{ text: string; operation?: string }> = [];
  for (const n of knoten) {
    const t = n['type'];
    if (t === 'connector_call') {
      const key = typeof n['operation'] === 'string' ? n['operation'] : undefined;
      out.push({
        text: text(sprache, 'bau.liestFremdesSystem', {
          op: key ? text(sprache, 'bau.opBenannt', { op: key }) : text(sprache, 'bau.opEine'),
        }),
        ...(key ? { operation: key } : {}),
      });
    } else if ((t === 'query' || t === 'db_transfer') && typeof n['connectorId'] === 'number') {
      out.push({
        text: text(sprache, 'bau.liestFremdeDb', { id: n['connectorId'] }),
      });
    }
    for (const id of kennungen(n, 'actionId')) {
      if (gesehen.has(id)) continue;
      gesehen.add(id);
      const sub = aktionen.get(id);
      if (sub) out.push(...fremdesLesen(knotenVon(sub), aktionen, sprache, gesehen));
    }
  }
  return out;
}

function wirkung(
  risk: ActionRisk,
  extra: Array<{ text: string; operation?: string }>,
  sprache: string
): AutomatikWirkung {
  // An operation that is already justified as writing/deleting is not once more "reads".
  const zusatz = extra
    .filter(
      (e) => e.operation === undefined || !risk.reasons.some((r) => r.operation === e.operation)
    )
    .map((e) => e.text);
  const gruende = [...new Set([...risk.reasons.map((r) => grundTextIn(r, sprache)), ...zusatz])];
  return { aussen: risk.level === 'confirm' || zusatz.length > 0, gruende };
}

/**
 * The effect of an action that runs without humans (webhook, called by an automation) — the same
 * level as for `run_action`, plus foreign reading and, for a webhook, **what it triggers**: a
 * switched-on workflow that listens to `action:completed`, `action:failed` or `webhook:received` of this
 * action then also runs without humans — the same check as for `run_action`
 * (`folgeWorkflowPruefer`, review MCP S-25), strict: every such workflow counts. An action that a
 * workflow calls triggers no events (`suppressWorkflowEvents`).
 */
export async function aktionsWirkung(
  appId: number,
  config: unknown,
  opts: { actionId?: number; webhook?: boolean; sprache?: string } = {}
): Promise<AutomatikWirkung> {
  const sprache = opts.sprache ?? 'en';
  const c = aktionsConfig(config);
  if (!c) return { aussen: true, gruende: [text(sprache, 'bau.nichtLesbarerSchritt')] };
  const [aktionen, operationen, finde] = await Promise.all([
    aktionenNachschlagen([appId]),
    operationenFuerStufe(appId),
    opts.webhook && opts.actionId !== undefined
      ? folgeWorkflowsFinder(appId, { webhook: true })
      : Promise.resolve(() => []),
  ]);
  const risk = deriveActionRisk(c, (id) => aktionen.get(id), new Set(), operationen);
  const eigen = wirkung(risk, fremdesLesen(knotenVon(c), aktionen, sprache), sprache);
  const folgeWorkflows = opts.actionId !== undefined ? finde(opts.actionId) : [];
  if (folgeWorkflows.length === 0) return eigen;
  // The follow-up workflows by name — and what they do themselves (post-acceptance round 3).
  const folge = await Promise.all(
    folgeWorkflows.map(async (f) => {
      const w = await workflowWirkung(f.config, sprache);
      return w.aussen
        ? text(sprache, 'bau.folgeWorkflowAussen', {
            name: f.name,
            id: f.id,
            wirkung: wirkungText(w, sprache),
          })
        : text(sprache, 'bau.folgeWorkflowDaten', { name: f.name, id: f.id });
    })
  );
  return { aussen: true, gruende: eigen.gruende, folge };
}

/**
 * The effect of a workflow — its steps read like those of an action, plus foreign reading.
 * Workflow-specific steps (`approval`, `user_interaction`, `invoke_workflow`, `parallel` …) are not known to
 * the level: they count as "not classified" and thus strict (decision in ADR 0448). What a
 * workflow triggers is `emit_event` — for the level already an external effect.
 */
export async function workflowWirkung(config: unknown, sprache = 'en'): Promise<AutomatikWirkung> {
  let c: ActionConfig;
  try {
    c = normalizeWorkflowConfig(config) as unknown as ActionConfig;
  } catch {
    return { aussen: true, gruende: [text(sprache, 'bau.nichtLesbarerSchritt')] };
  }
  const apps = zielApps(c);
  const [aktionen, operationen] = await Promise.all([
    aktionenNachschlagen(apps),
    operationenAller([null, ...apps]),
  ]);
  const risk = deriveActionRisk(c, (id) => aktionen.get(id), new Set(), operationen);
  return wirkung(risk, fremdesLesen(knotenVon(c), aktionen, sprache), sprache);
}

/** The reasons in one line for human and agent — in the language the effect was written in. */
export function wirkungText(w: AutomatikWirkung, sprache = 'en'): string {
  return [
    ...w.gruende,
    ...(w.folge ?? []).map((f) => text(sprache, 'bau.loestAus', { folge: f })),
  ].join('; ');
}

/**
 * The sentence for the follow-up question: "has an external effect: …" only where the automation itself acts on the outside;
 * otherwise "triggers …" (the follow-up question says beforehand "runs without a human's click") — with names of the
 * follow-up workflows and the way out for the human.
 */
export function wirkungSatz(w: AutomatikWirkung, sprache = 'en'): string {
  const folge = w.folge ?? [];
  const teile: string[] = [];
  if (w.gruende.length > 0) {
    teile.push(text(sprache, 'bau.wirktNachAussen', { gruende: w.gruende.join('; ') }));
  }
  if (folge.length > 0) teile.push(text(sprache, 'bau.loestFolgeAus', { folge: folge.join('; ') }));
  return teile.join(text(sprache, 'bau.undVerbinder'));
}

/**
 * Who calls an automation that runs without humans (a value of `ohneMenschenErreichbar`), as part of
 * a request for consent: `webhook`, a trigger type, `workflow:<id>` or `action:<id>`.
 */
export function aufrufText(von: string, sprache: string): string {
  const [art, id] = von.split(':');
  if (art === 'workflow' && id) return text(sprache, 'bau.vonWorkflow', { id });
  if (art === 'action' && id) return text(sprache, 'bau.vonAktion', { id });
  if (von === 'webhook') return text(sprache, 'bau.vonWebhook');
  if (von === 'cron') return text(sprache, 'bau.wannZeitplan');
  if (von === 'poll') return text(sprache, 'bau.wannAbruf');
  if (von === 'event') return text(sprache, 'bau.wannEreignis');
  return von;
}

export interface OhneMenschen {
  /**
   * Workflow → why it runs without humans: its trigger (`event`, `cron`, `poll`) or the path there
   * (`workflow:<id>`, `action:<id>`); `aufrufText` words it.
   */
  workflows: Map<number, string>;
  aktionen: Map<number, string>;
}

/**
 * What runs **now** without humans or is reached from there. Roots: switched-on workflows with
 * event/time/poll trigger or a switched-on subscription, switched-on actions with a webhook. From there
 * via every `actionId` (action, `for_each`, `parallel`, `try`) and every `workflowId` (`invoke_workflow`).
 */
export async function ohneMenschenErreichbar(): Promise<OhneMenschen> {
  const [wf, akt] = await Promise.all([
    pool.query<{
      id: number;
      trigger_type: string;
      is_active: boolean;
      config: unknown;
      abo: boolean;
    }>(
      `SELECT w.id, w.trigger_type, w.is_active, w.config,
              EXISTS (SELECT 1 FROM app.workflow_subscription s
                       WHERE s.workflow_id = w.id AND s.is_active = true) AS abo
         FROM app.workflow w`
    ),
    pool.query<{ id: number; is_active: boolean; config: unknown; webhook: boolean }>(
      `SELECT id, is_active, config, webhook_token_hash IS NOT NULL AS webhook
         FROM app.application_action`
    ),
  ]);
  const workflows = new Map((wf.rows ?? []).map((r) => [r.id, r]));
  const aktionen = new Map((akt.rows ?? []).map((r) => [r.id, r]));
  const out: OhneMenschen = { workflows: new Map(), aktionen: new Map() };
  const offen: Array<['workflow' | 'aktion', number]> = [];

  for (const w of workflows.values()) {
    if (!w.is_active) continue;
    if (ausloeserOhneMenschen(w.trigger_type) || w.abo) {
      out.workflows.set(
        w.id,
        w.abo && !ausloeserOhneMenschen(w.trigger_type) ? 'event' : w.trigger_type
      );
      offen.push(['workflow', w.id]);
    }
  }
  for (const a of aktionen.values()) {
    if (a.is_active && a.webhook) {
      out.aktionen.set(a.id, 'webhook');
      offen.push(['aktion', a.id]);
    }
  }
  while (offen.length > 0) {
    const [art, id] = offen.pop()!;
    const config = art === 'workflow' ? workflows.get(id)?.config : aktionen.get(id)?.config;
    // An identifier, not a sentence: `aufrufText` words it in the reader's language.
    const von = art === 'workflow' ? `workflow:${id}` : `action:${id}`;
    for (const a of kennungen(config, 'actionId')) {
      if (!out.aktionen.has(a)) {
        out.aktionen.set(a, von);
        offen.push(['aktion', a]);
      }
    }
    for (const w of kennungen(config, 'workflowId')) {
      if (!out.workflows.has(w)) {
        out.workflows.set(w, von);
        offen.push(['workflow', w]);
      }
    }
  }
  return out;
}

// ── Bound to an app (MCP build, test bench): a workflow is instance-wide ────────────────────

/** What binds a workflow to apps: target apps of the steps, filters of the subscriptions, app of the poll trigger. */
export interface WorkflowBindung {
  config: unknown;
  /** `filter_config.appId` per subscription — `null` for a subscription without an app filter (events of all apps). */
  aboApps: Array<number | null>;
  pollApp?: number | null;
  /** The workflow has a poll trigger — then it must name the app (otherwise instance-wide view). */
  poll?: boolean;
}

/**
 * A workflow is **instance-wide** — unlike everything else an agent builds. If the run is bound to an
 * app (`lockedAppId`: MCP build, test bench), it may create or change only a workflow
 * that lies **entirely** in this app: every target app, every subscription filter and the poll trigger name it,
 * and a subscription without an app filter (events of all apps) does not exist. Otherwise an access that is released for
 * app 1 would write via a workflow into app 2 — or change a workflow of a human that
 * has nothing to do with its app. `null` = fine, otherwise the reason.
 */
export function bindungsProblem(gebunden: number, w: WorkflowBindung): string | null {
  const fremd = [...zielApps(w.config)].filter((a) => a !== gebunden);
  if (fremd.length > 0) {
    return `steps target app ${fremd.join(', ')} — this run is locked to app ${gebunden}`;
  }
  if (w.aboApps.some((a) => a === null)) {
    return `its event trigger has no filterAppId — it would fire for events of every app; this run is locked to app ${gebunden} (pass filterAppId: ${gebunden})`;
  }
  const fremdeAbos = w.aboApps.filter((a) => a !== gebunden);
  if (fremdeAbos.length > 0) {
    return `its event trigger listens to app ${fremdeAbos.join(', ')} — this run is locked to app ${gebunden}`;
  }
  if (w.pollApp != null && w.pollApp !== gebunden) {
    return `its poll trigger reads a connector of app ${w.pollApp} — this run is locked to app ${gebunden}`;
  }
  // Without an app a poll runs with the instance-wide view — every instance-wide connector, even without
  // a release for this app (correction round B).
  if (w.poll && w.pollApp == null) {
    return `its poll trigger names no app — pass appId: ${gebunden}; this run is locked to app ${gebunden}`;
  }
  // A step with a connector but without a target app runs with the instance-wide view: every instance-wide
  // connector, even one without a release for this app (correction round B). With a target app the runtime loads
  // it the way the app may see it (`loadHttpConnector`: own and released ones).
  const ohneZiel = connectorKnoten(w.config).filter((n) => n['targetAppId'] !== gebunden);
  if (ohneZiel.length > 0) {
    return `a step that calls a connector (${ohneZiel.map((n) => String(n['type'])).join(', ')}) has no targetAppId — pass targetAppId: ${gebunden}; without it the step would see every instance-wide connector, also ones not granted to app ${gebunden}`;
  }
  if (zielApps(w.config).size === 0 && w.aboApps.length === 0 && w.pollApp == null) {
    return `it names no app at all (no targetAppId, no filterAppId) — this run is locked to app ${gebunden}`;
  }
  return null;
}

/** Nodes that name an HTTP connector (`connector_call`, `http_request` with `httpConnectorId` …). */
function connectorKnoten(config: unknown): Knoten[] {
  const nodes = (config as { nodes?: unknown } | null)?.nodes;
  return Array.isArray(nodes)
    ? (nodes as Knoten[]).filter((n) => n && typeof n['httpConnectorId'] === 'number')
    : [];
}

/**
 * **Bound: only connectors that the app may see** (correction round B) — own and instance-wide ones
 * released for it, the same view as `loadHttpConnector` for this app. Checked for every
 * step of an action or workflow and the poll trigger, at build time; at runtime the
 * same view holds, because a bound workflow must name the app at every connector step
 * (`bindungsProblem`) and an action runs in its app. `null` = fine, otherwise the reason.
 */
export async function connectorSichtProblem(
  gebunden: number,
  config: unknown,
  weitere: number[] = []
): Promise<string | null> {
  const ids = [
    ...new Set([...connectorKnoten(config).map((n) => n['httpConnectorId'] as number), ...weitere]),
  ];
  if (ids.length === 0) return null;
  const sichtbar = await sichtbareConnectoren(gebunden);
  const fremd = ids.filter((id) => !sichtbar.has(id));
  return fremd.length > 0
    ? `connector ${fremd.join(', ')} is not visible to app ${gebunden} (neither its own nor granted to it) — this run is locked to app ${gebunden}`
    : null;
}

/** The binding of a stored workflow. */
export async function gespeicherteBindung(
  workflowId: number,
  config: unknown,
  triggerType: string | undefined,
  triggerConfig: unknown
): Promise<WorkflowBindung> {
  const { rows } = await pool.query<{ filter_config: Record<string, unknown> | null }>(
    'SELECT filter_config FROM app.workflow_subscription WHERE workflow_id = $1',
    [workflowId]
  );
  const aboApps = (rows ?? []).map((r) =>
    typeof r.filter_config?.['appId'] === 'number' ? (r.filter_config['appId'] as number) : null
  );
  const pollApp =
    triggerType === 'poll' &&
    triggerConfig &&
    typeof (triggerConfig as Record<string, unknown>)['appId'] === 'number'
      ? ((triggerConfig as Record<string, unknown>)['appId'] as number)
      : null;
  return { config, aboApps, pollApp, poll: triggerType === 'poll' };
}
