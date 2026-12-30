import { createMessage } from './llm-client.js';
import { addUsage } from './providers/usage.js';
import type { LlmAgentMessage, LlmToolDef, LlmToolResult, LlmUsage } from './providers/types.js';
import { buildSystemPrompt } from './system-prompt.js';
import { betriebsSprache, text } from '../texte/index.js';
import { ABNAHME_SCHRITTE, agentBudget, MAX_REPAIR_ROUNDS } from './agent-limits.js';
import { AGENT_TOOLS, type AgentToolContext } from './tools.js';
import { pruefeWerkzeugGegenBestandteil } from './bestandteil-werkzeuge.js';
import {
  validateBuiltApp,
  repairInstruction,
  zusammenfassen,
  snapshotApp,
  changedScope,
  type BuildIssue,
} from './builder-validate.js';
import { exportApp } from '../app-transfer.js';
import {
  abnahmeAuftrag,
  abnahmeHinweis,
  behebbar,
  nimmAb,
  type Abnahme,
  type AbnahmeZiel,
} from './abnahme.js';
import { checkAppZaehlung } from './check-app-zaehlung.js';
import type { AiRunToolCall } from './ai-runs.js';
import { kapsleFremddaten } from './fremddaten.js';
import {
  bestaetigteEingaben,
  bestaetigungsBehauptung,
  bestaetigungsHinweis,
  merkeEingabe,
  type Bestaetigungsanfrage,
} from './bestaetigung.js';
import { isAiBudgetExhausted } from './ai-budget.js';
import { BildKanal, bildBegleittext, istBildAbgewiesen } from './bild-an-modell.js';
import { AppError } from '../../middleware/error-handler.js';

// How much of a tool call's outcome goes into the log (ADR 0127). Successes briefly — they
// answer "did it go through, and what came back"; errors more generously, because they have to explain
// why the next move looks the way it does.
const MAX_RESULT_LOG = 400;
/**
 * How many times in a row a turn may end at the output limit before the run gives up (ADR 0271).
 * The first truncated turn gets a hint and a second chance; if that one fails too,
 * repeating does not help — then the human should split the task, not the run burn tokens.
 */
const MAX_TRUNCATED_TURNS = 2;
const MAX_ERROR_LOG = 800;

/** Truncates and says that it truncated — otherwise a remainder reads like a whole. */
function kuerzen(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}… (${text.length} Zeichen)`;
}

// The step budget lives in `agent-limits.ts` — the system prompt names the same number (ADR 0119).
const TOOL_DEFS: LlmToolDef[] = AGENT_TOOLS.map((t) => t.definition);
const TOOL_BY_NAME = new Map(AGENT_TOOLS.map((t) => [t.definition.name, t]));

/** Tools that change the app **structure** — only after such a mutation is the re-check worthwhile. */
const MUTATING_TOOLS = new Set([
  'create_page',
  'add_element',
  'layout_page',
  'create_action',
  'create_workflow',
  'update_element',
  'update_page',
  'update_action',
  'update_workflow',
  'delete_element',
  'delete_page',
  'delete_action',
  'set_ui_rules',
  'generate_crud_page',
  'set_app_theme',
  'set_variable',
  'delete_variable',
  'create_report',
  'update_report',
  'set_navigation',
  'set_app_persons',
  'set_page_roles',
  'set_element_roles',
  'save_role',
  // Deliberately NOT: scaffold_from_template — it builds ANOTHER app; the re-check
  // (validateBuiltApp) would run on the current one and check the wrong thing.
]);

export interface AgentResult {
  reply: string;
  toolCalls: AiRunToolCall[];
  iterations: number;
  /** Cumulative token usage across all loop turns (missing if the driver reports nothing). */
  usage?: LlmUsage;
  /** The model actually used — for the log (ADR 0127). */
  model?: string;
  /** Self-repair (N4): defects remaining after the build, not fixed (only with `selfRepair`). */
  unresolvedIssues?: BuildIssue[];
  /** Number of repair rounds run (only with `selfRepair`). */
  repairRounds?: number;
  /**
   * The step budget that applied at the end (only with `selfRepair`): `agentBudget(true)`, extended by the
   * round of the platform acceptance check if it began shortly before the limit (ADR 0496). Appears in the run log.
   */
  budget?: number;
  /**
   * Apps that this run created with `create_app` (ADR 0501, GL2) — the route attaches the thread of a
   * run without an app to the new app, so that the build continues where the human looks next.
   */
  createdApps?: number[];
  /**
   * Why the run ended, if not regularly (ADR 0119). The UI turns this into a sentence in
   * the user's language — the reason travels as a key, not as finished text.
   * `budget_exhausted`: the AI quota locked in the middle of the run (ADR 0181).
   * `output_limit`: the model's answers repeatedly ran into the output limit (ADR 0271).
   * `error`: a model call failed in the middle of the run (provider, network, privacy filter) — the
   * run ends with what has been produced (ADR 0409); the reason is in `stopError`.
   */
  stopReason?: 'max_iterations' | 'budget_exhausted' | 'output_limit' | 'error';
  /** For `stopReason: 'error'`: the message of the failed call, for the UI. */
  stopError?: string;
  /**
   * For `max_iterations`: `reply` is the model's summary from the closing round (done,
   * open, please check — in the user's language), not the fallback text (demo finding A2).
   */
  stopSummary?: boolean;
}

/** Live progress for the streaming endpoint: one event when a tool starts, one when it finishes. */
export type AgentEvent =
  | { type: 'tool'; name: string }
  | { type: 'tool_result'; name: string; ok: boolean };

export interface RunAgentOptions {
  /**
   * After the build, validate the whole app and feed defects back to the agent in a bounded way (N4,
   * ADR 0041). Only for the **builder** path (with `ctx.appId`); off by default, so that the runtime agent and
   * existing tests stay untouched.
   */
  selfRepair?: boolean;
  /** Model override for this run (ADR 0086) — otherwise the function default `agent` applies. */
  model?: string;
  /**
   * The language of the person the agent works for (Mehrsprachigkeit AP9) — the answer and every
   * text the agent writes into the app for people. The route passes `resolveLocale(req)`; without
   * it the instance language applies (`betriebsSprache()`).
   */
  sprache?: string;
}

/**
 * Runs the admin builder agent: a manual tool-call loop over the provider-neutral LLM facade
 * (G2 — no SDK types in here). Each iteration calls the LLM with the (cached) system prompt +
 * tools; requested tool calls are executed through the validated handlers and fed back as tool
 * results. The agent can only mutate via validated + audited tools (no raw-write tool).
 *
 * With `opts.selfRepair` (builder path, ADR 0041): as soon as the agent stops and has previously
 * changed the app structure, what the run touched is checked (`validateBuiltApp` against the state before the
 * run, ADR 0274); defects found are fed back as a
 * repair task (up to `MAX_REPAIR_ROUNDS`), remaining ones land in
 * `unresolvedIssues`.
 */
export async function runAgent(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  ctx: AgentToolContext,
  onEvent?: (ev: AgentEvent) => void,
  opts?: RunAgentOptions
): Promise<AgentResult> {
  const convo: LlmAgentMessage[] = messages.map((m) => ({ role: m.role, text: m.content }));
  const toolCalls: AiRunToolCall[] = [];
  let verwendetesModell: string | undefined;
  let usage: LlmUsage | undefined;
  let mutated = false;
  let repairRounds = 0;
  let unresolvedIssues: BuildIssue[] = [];

  // Also without an app (global administration, ADR 0434): the run that creates an app is the most important one —
  // it gets the same budget, the same self-repair and acceptance check as a run inside the app (GL1,
  // ADR 0501). Before, `agentBudget(false)` = 8 applied there, while the system prompt and `ai_run.budget` said
  // 14; what is then checked is what the run created (`neueApps`).
  const selfRepair = opts?.selfRepair === true;
  const sprache = opts?.sprache ?? betriebsSprache();
  const system = buildSystemPrompt(sprache);
  // `let`: the platform acceptance round brings its steps along (ADR 0496, `ABNAHME_SCHRITTE`).
  let maxIterations = agentBudget(selfRepair);
  // State before the run (ADR 0274): self-repair checks only what this run touched —
  // otherwise a run that changes one column would rearrange other people's and hand-designed pages.
  const standVorher = selfRepair && ctx.appId != null ? await snapshotApp(ctx.appId) : null;
  // Open requests for consent (ADR 0169): the delete tools deposit them here, and the
  // answer gets them appended at the end as the server's text — however the run ends.
  const confirmations: Bestaetigungsanfrage[] = [];
  // The run's image path (ADR 0490): `look_at_page` stores photos, here they go to the result.
  const bildKanal = ctx.bildKanal ?? BildKanal.fuerLauf(opts?.model, ctx.appId ?? null);
  const toolCtx: AgentToolContext = { ...ctx, confirmations, bildKanal, sprache };
  // The human answered a request with its code: the input they agreed to comes along (ADR 0642).
  const bestaetigt = bestaetigteEingaben(ctx);
  if (bestaetigt) convo.push({ role: 'user', text: bestaetigt });
  let abgeschnittenInFolge = 0;
  // An invented placeholder gets a second chance (ADR 0409) — not arbitrarily many.
  let piiNachfragen = 0;
  // Platform acceptance check (U18, ADR 0398): fed back once, always noted at the end.
  let abnahmeRunden = 0;
  // The first acceptance check and the state before the rework (ADR 0500, G6): the note at the end names
  // what appeared only afterwards, and pages that only the rework changed are looked at first.
  let ersteAbnahme: Abnahme | null = null;
  let standVorRunde: Awaited<ReturnType<typeof snapshotApp>> = null;
  // Apps that this run created with `create_app`: the first build of an app starts in another one
  // (demo run 908 built from "Listen" (lists) out) — without them self-repair and acceptance check would miss exactly
  // the most important run. Their state before is empty, so everything counts as changed.
  const neueApps: number[] = [];
  const abnahme = async (): Promise<Abnahme | null> => {
    if (!selfRepair || !mutated || (!standVorher && neueApps.length === 0)) return null;
    try {
      const ziele: AbnahmeZiel[] = [];
      if (ctx.appId != null && standVorher) {
        const nachher = await exportApp(ctx.appId);
        ziele.push({
          appId: ctx.appId,
          slugs: [...changedScope(standVorher, nachher).pages],
          ...(standVorRunde ? { vorrang: changedScope(standVorRunde, nachher).pages } : {}),
        });
      }
      for (const appId of neueApps) {
        ziele.push({ appId, slugs: (await exportApp(appId)).pages.map((p) => p.slug) });
      }
      return await nimmAb(ziele, ctx.sitzung, (slug) => {
        // Visible in the log and in the progress like a tool — marked as an act of the platform.
        toolCalls.push({ name: 'look_at_page', input: { page: slug, by: 'platform' }, ok: true });
        onEvent?.({ type: 'tool', name: 'look_at_page' });
      });
    } catch {
      // The acceptance check is a bonus: if it fails entirely, the answer stays as it was.
      return null;
    }
  };

  for (let i = 0; i < maxIterations; i++) {
    let turn: Awaited<ReturnType<typeof createMessage>>;
    try {
      turn = await createMessage(
        {
          system,
          tools: TOOL_DEFS,
          messages: convo,
          ...(opts?.model ? { model: opts.model } : {}),
        },
        'agent',
        ctx.appId != null ? { appId: ctx.appId, kind: 'builder' } : { kind: 'builder' }
      );
    } catch (err) {
      // An image that the model does not accept (ADR 0490): the step is repeated once without an image,
      // and the run shows no more. The image is in the last tool result,
      // which no model has seen yet — replacing it changes no history to which a
      // thinking block would be bound.
      if (istBildAbgewiesen(err) && bilderZurueckziehen(convo, err)) {
        bildKanal.ablehnen(
          `The AI provider rejected the request carrying a screenshot (${err instanceof Error ? err.message.slice(0, 160) : 'error'}) — text only for the rest of this run.`
        );
        i -= 1;
        continue;
      }
      // The quota locks **before** every step (ADR 0181). Before the first one nothing has
      // happened yet — then the lock is the answer (429). In the middle of the run, on the other hand, the agent has already
      // built: a crash would lose diff and checkpoint and leave the admin with a half
      // rebuilt app without an overview. The run therefore ends like at the step budget — with
      // what has been produced, and the checkpoint for reverting (E3).
      if (i > 0 && isAiBudgetExhausted(err)) {
        return {
          reply:
            buildBudgetStoppedReply(toolCalls, err.message) +
            bestaetigungsHinweis(confirmations, sprache),
          stopReason: 'budget_exhausted',
          toolCalls,
          iterations: i,
          ...(usage ? { usage } : {}),
          ...(verwendetesModell ? { model: verwendetesModell } : {}),
          ...(selfRepair ? { unresolvedIssues, repairRounds, budget: maxIterations } : {}),
          ...(neueApps.length > 0 ? { createdApps: [...neueApps] } : {}),
        };
      }
      // Invented placeholder (physio demo PH1): the answer is unusable, the run is not. The
      // turn is discarded and the model learns what it did wrong — where it continues writing.
      if (istErfundenerPlatzhalter(err) && piiNachfragen < MAX_PII_NACHFRAGEN) {
        piiNachfragen += 1;
        convo.push({ role: 'user', text: PLATZHALTER_ERFUNDEN_HINWEIS });
        continue;
      }
      // In the middle of the run the agent has already worked (ADR 0409, physio demo PH2): a crash lost
      // answer, log, thread and checkpoint although app and tables had already been created. It
      // therefore ends like at the quota — with what has been produced, and the reason.
      if (toolCalls.length > 0) {
        const meldung = err instanceof Error ? err.message : String(err);
        return {
          reply:
            buildErrorStoppedReply(toolCalls, meldung) +
            bestaetigungsHinweis(confirmations, sprache),
          stopReason: 'error',
          stopError: meldung,
          toolCalls,
          iterations: i,
          ...(usage ? { usage } : {}),
          ...(verwendetesModell ? { model: verwendetesModell } : {}),
          ...(selfRepair ? { unresolvedIssues, repairRounds, budget: maxIterations } : {}),
          ...(neueApps.length > 0 ? { createdApps: [...neueApps] } : {}),
        };
      }
      throw err;
    }
    usage = addUsage(usage, turn.usage);
    if (turn.model) verwendetesModell = turn.model;

    // Truncated turn (ADR 0271): its tool calls may be incomplete, so
    // none of them is executed — and the turn itself is not put into the history, because a `tool_use`
    // without a result is rejected by the provider on the next turn. Until now the run ended at this
    // point with an empty answer, without a change and without a reason (roofer demo, D3).
    if (turn.truncated) {
      abgeschnittenInFolge += 1;
      if (abgeschnittenInFolge >= MAX_TRUNCATED_TURNS) {
        return {
          reply: buildTruncatedReply(toolCalls) + bestaetigungsHinweis(confirmations, sprache),
          stopReason: 'output_limit',
          toolCalls,
          iterations: i + 1,
          ...(usage ? { usage } : {}),
          ...(verwendetesModell ? { model: verwendetesModell } : {}),
          ...(selfRepair ? { unresolvedIssues, repairRounds, budget: maxIterations } : {}),
          ...(neueApps.length > 0 ? { createdApps: [...neueApps] } : {}),
        };
      }
      convo.push({ role: 'user', text: ABGESCHNITTEN_HINWEIS });
      continue;
    }
    abgeschnittenInFolge = 0;
    convo.push({ role: 'assistant', raw: turn.raw });

    if (turn.toolCalls.length === 0) {
      // Self-repair: after a build mutation check the whole app and feed defects back.
      if (selfRepair && mutated) {
        const issues = ctx.appId != null ? await validateBuiltApp(ctx.appId, standVorher) : [];
        for (const appId of neueApps) {
          // Checked in full (no state before) and named with the app — the run is in another one.
          for (const issue of await validateBuiltApp(appId)) {
            issues.push({ ...issue, message: `App ${appId}: ${issue.message}` });
          }
        }
        if (issues.length > 0 && repairRounds < MAX_REPAIR_ROUNDS) {
          convo.push({ role: 'user', text: repairInstruction(issues, gespeichert(toolCalls)) });
          repairRounds += 1;
          continue;
        }
        unresolvedIssues = issues; // final state (empty if fixed; otherwise remaining defects)
      }
      const angesehen = await abnahme();
      if (angesehen && abnahmeRunden === 0 && behebbar(angesehen) > 0) {
        abnahmeRunden += 1;
        ersteAbnahme = angesehen;
        standVorRunde = ctx.appId != null ? await snapshotApp(ctx.appId) : null;
        // The round takes no step from the build (ADR 0496): it has at least ABNAHME_SCHRITTE,
        // even if the agent was done only shortly before the limit.
        maxIterations = Math.max(maxIterations, i + 1 + ABNAHME_SCHRITTE);
        // The findings carry labels and console messages of the page — encapsulated as with the
        // tool (`untrustedOutput`, ADR 0169).
        convo.push({ role: 'user', text: kapsleFremddaten(abnahmeAuftrag(angesehen)) });
        continue;
      }
      return {
        reply:
          turn.text +
          (angesehen ? abnahmeHinweis(angesehen, ersteAbnahme, sprache) : '') +
          aenderungsHinweis(turn.text, toolCalls, sprache) +
          bestaetigungsBehauptung(turn.text, confirmations, sprache) +
          bestaetigungsHinweis(confirmations, sprache),
        toolCalls,
        iterations: i + 1,
        ...(usage ? { usage } : {}),
        ...(verwendetesModell ? { model: verwendetesModell } : {}),
        ...(selfRepair ? { unresolvedIssues, repairRounds, budget: maxIterations } : {}),
        ...(neueApps.length > 0 ? { createdApps: [...neueApps] } : {}),
      };
    }

    const toolResults: LlmToolResult[] = [];
    for (const call of turn.toolCalls) {
      // The log entry is created **before** the call and completed afterwards: that way it is kept
      // even if the handler leaves the loop (ADR 0127).
      const protokoll: AiRunToolCall = { name: call.name, input: call.input };
      toolCalls.push(protokoll);
      if (MUTATING_TOOLS.has(call.name)) mutated = true;
      onEvent?.({ type: 'tool', name: call.name });
      const tool = TOOL_BY_NAME.get(call.name);
      try {
        if (!tool) throw new Error(`Unknown tool '${call.name}'`);
        // Built-in parts of Morfira (ADR 0450): tools call services directly, past the lock of the
        // admin router — the answer tells the agent why it cannot go on here.
        await pruefeWerkzeugGegenBestandteil(
          call.name,
          call.input as Record<string, unknown>,
          toolCtx
        );
        const anfragenVorher = confirmations.length;
        const roh = await tool.handler(call.input as Record<string, unknown>, toolCtx);
        for (const a of confirmations.slice(anfragenVorher)) {
          merkeEingabe(ctx.username, a.code, call.name, call.input);
        }
        // Third-party data travels encapsulated (ADR 0169): what a record, a webhook or a foreign
        // service wrote should not look to the model like a statement of the platform.
        const out = tool.untrustedOutput ? kapsleFremddaten(roh) : roh;
        // Photos of this call (ADR 0490): on the result, with the platform's accompanying text behind the
        // capsule. The log gets the count, never the image.
        const bilder = bildKanal.abholen();
        toolResults.push({
          toolUseId: call.id,
          content: bilder.length > 0 ? out + bildBegleittext(bilder) : out,
          ...(bilder.length > 0
            ? { images: bilder.map((b) => ({ mediaType: b.mediaType, base64: b.base64 })) }
            : {}),
        });
        protokoll.ok = true;
        if (bilder.length > 0) protokoll.bilder = bilder.length;
        protokoll.result = kuerzen(out, MAX_RESULT_LOG);
        // The findings of check_app do not fit into 400 characters — as a count per rule (ADR 0500).
        if (call.name === 'check_app') {
          const befunde = checkAppZaehlung(roh);
          if (befunde) protokoll.befunde = befunde;
        }
        if (call.name === 'create_app') {
          const neu = neueAppId(roh);
          if (neu !== null && neu !== ctx.appId) neueApps.push(neu);
          // A run without an app works in the new one from here on (GL1): an `add_element` without `appId`
          // would otherwise fail with "appId is required" — four times in the demo, and the steps were gone.
          if (neu !== null && toolCtx.appId == null) toolCtx.appId = neu;
        }
        onEvent?.({ type: 'tool_result', name: call.name, ok: true });
      } catch (err) {
        bildKanal.abholen(); // A failed call carries no image.
        const meldung = err instanceof Error ? err.message : String(err);
        toolResults.push({ toolUseId: call.id, content: `Error: ${meldung}`, isError: true });
        protokoll.ok = false;
        // Errors more untruncated than successes: it is the text the agent orients itself by —
        // and the question "why does it repeat itself?" is answered only by it.
        protokoll.error = kuerzen(meldung, MAX_ERROR_LOG);
        onEvent?.({ type: 'tool_result', name: call.name, ok: false });
      }
    }
    convo.push({ role: 'user', toolResults });

    // The budget hint at runtime (finding B9, ADR 0122). The instruction in the system prompt alone
    // did not work: the agent used ten of eighteen calls on exploration and then built
    // in a rush. A prompt instruction is a request — this sentence arrives **where** the
    // decision is made: in the last text read before the next turn.
    const rest = maxIterations - (i + 1);
    if (rest === Math.floor(maxIterations / 2) || rest === 2) {
      convo.push({ role: 'user', text: budgetHinweis(rest, mutated) });
    }
  }

  // Budget used up. The message for it is built by **the UI** (`stopReason`) — it knows the
  // user's language; `reply` stays as a fallback for callers without a UI (MCP,
  // skill runtime). Both now say what happened, instead of just that it stopped (ADR 0119).
  //
  // Closing round (ADR 0389): six of ten Opus runs ended here, and the user got only
  // "budget used up" plus a change summary — not what is done, what stays open and
  // what she should check, not even when she had explicitly asked for a summary.
  // A last turn without further tools fetches exactly that; if it fails, the fallback remains.
  let zusammenfassung: string;
  try {
    convo.push({ role: 'user', text: SCHLUSS_HINWEIS });
    const schluss = await createMessage(
      {
        system,
        tools: TOOL_DEFS,
        messages: convo,
        ...(opts?.model ? { model: opts.model } : {}),
      },
      'agent',
      ctx.appId != null ? { appId: ctx.appId, kind: 'builder' } : { kind: 'builder' }
    );
    usage = addUsage(usage, schluss.usage);
    // If the model calls a tool anyway, it is not executed — only the text is counted.
    zusammenfassung = schluss.truncated ? '' : schluss.text.trim();
  } catch {
    zusammenfassung = '';
  }
  // A run at the end of its budget has also changed pages: the platform looks at them and notes it —
  // without a round, because no steps are left.
  const angesehen = await abnahme();
  return {
    reply:
      (zusammenfassung || buildStoppedReply(toolCalls, maxIterations)) +
      (angesehen ? abnahmeHinweis(angesehen, ersteAbnahme, sprache) : '') +
      bestaetigungsHinweis(confirmations, sprache),
    stopReason: 'max_iterations',
    ...(zusammenfassung ? { stopSummary: true } : {}),
    toolCalls,
    iterations: maxIterations,
    ...(usage ? { usage } : {}),
    ...(verwendetesModell ? { model: verwendetesModell } : {}),
    ...(selfRepair ? { unresolvedIssues, repairRounds, budget: maxIterations } : {}),
    ...(neueApps.length > 0 ? { createdApps: [...neueApps] } : {}),
  };
}

/**
 * Pulls the images out of the **last** tool result of the history (ADR 0490) if the
 * provider rejected the step because of them. Only there: older images a model has already seen — they
 * are in a history to which thinking blocks are bound, and stay. `false` if the last
 * result carried no image (then the rejection was not due to the image).
 */
export function bilderZurueckziehen(convo: LlmAgentMessage[], grund: unknown): boolean {
  const letzte = convo[convo.length - 1];
  if (!letzte || !('toolResults' in letzte)) return false;
  if (!letzte.toolResults.some((r) => r.images && r.images.length > 0)) return false;
  const satz = grund instanceof Error ? grund.message.slice(0, 160) : 'rejected';
  convo[convo.length - 1] = {
    ...letzte,
    toolResults: letzte.toolResults.map((r) => {
      if (!r.images || r.images.length === 0) return r;
      return {
        toolUseId: r.toolUseId,
        ...(r.isError ? { isError: true } : {}),
        content:
          r.content +
          `\n\n[Platform: the screenshot(s) were removed — the AI provider did not accept them (${satz}). Judge by the report above.]`,
      };
    }),
  };
  return true;
}

/** The modifying tools that the run called successfully — in its order. */
export function gespeichert(toolCalls: readonly AiRunToolCall[]): string[] {
  return toolCalls.filter((c) => c.ok === true && MUTATING_TOOLS.has(c.name)).map((c) => c.name);
}

/** An answer that claims nothing was changed (de/en, as the models write). */
const BEHAUPTET_NICHTS =
  /\b(nichts|keine\s+änderungen?)\s+(geändert|verändert|gespeichert|angefasst)|\bkeine\s+werkzeuge\b|\bnothing\s+(was\s+|has\s+been\s+)?(changed|modified|saved)|\bno\s+tools?\s+(were\s+|was\s+)?(called|used)|\bdid(?:n't|\s+not)\s+(change|modify)\b/i;

/**
 * The server's correction if the final answer says "nothing changed" but the run
 * saved (finding D17). Like the confirmation request (ADR 0169) as the server's text, not
 * as a sentence of the model — the log is the truth, the answer only its narration.
 */
export function aenderungsHinweis(
  reply: string,
  toolCalls: readonly AiRunToolCall[],
  sprache: string
): string {
  const bisher = gespeichert(toolCalls);
  if (bisher.length === 0 || !BEHAUPTET_NICHTS.test(reply)) return '';
  const satz =
    bisher.length === 1
      ? text(sprache, 'bau.aenderungenGespeichertEine', { liste: zusammenfassen(bisher) })
      : text(sprache, 'bau.aenderungenGespeichertMehrere', {
          n: bisher.length,
          liste: zusammenfassen(bisher),
        });
  return `\n\n${text(sprache, 'bau.serverHinweis')}\n${satz}`;
}

/** The last turn after the budget is exhausted — text to the user only (ADR 0389). */
export const SCHLUSS_HINWEIS =
  '[Step budget used up — you cannot call any more tools.] Answer the user NOW, in their language, ' +
  'in a few short lines: what is DONE (built and saved in this run), what is still OPEN (the next ' +
  'stage), and what they should CHECK in the browser. Do not call tools; do not claim anything you ' +
  'did not save.';

/** The identifier of the app that `create_app` created — from its result, otherwise `null`. */
function neueAppId(ergebnis: unknown): number | null {
  try {
    const d = (typeof ergebnis === 'string' ? JSON.parse(ergebnis) : ergebnis) as {
      appId?: unknown;
    };
    return typeof d.appId === 'number' ? d.appId : null;
  } catch {
    return null;
  }
}

/**
 * What the agent is told when its budget is running low (ADR 0122).
 *
 * Two points in time, two messages: at the halfway mark "settle in", at two steps "bring it to
 * an end and say what is missing". The second is the more important — it turns an abort into a
 * handover.
 */
export function budgetHinweis(rest: number, mutated: boolean): string {
  if (rest > 2) {
    return (
      `[Budget: ${rest} of your steps left.] Decide NOW what you can finish. If the request is ` +
      'larger than that, build ONE part completely and name the rest as the next stage — a finished ' +
      'part is worth more than six half-built ones.'
    );
  }
  const stand = mutated
    ? 'Do not start anything new. '
    : 'You have changed nothing yet — if you cannot finish a part now, say so instead of starting. ';
  return (
    `[Budget: ${rest} steps left — this is your last chance to answer.] ${stand}` +
    'Close with: what you built, what is missing, and what the next stage should be.'
  );
}

/**
 * What the agent reads after its turn was cut off at the output limit (ADR 0271). Like the
 * budget hint (ADR 0122), it stands where the next decision is made — and it says what to
 * do, not only what happened.
 */
export const ABGESCHNITTEN_HINWEIS =
  '[Your previous turn hit the output limit and was discarded — none of its tool calls ran.] ' +
  'Work in smaller steps: at most one or two tool calls per turn, and keep each configuration ' +
  'short (only the fields that change). Think briefly, then act.';

/**
 * The text version of the abort at the output limit (ADR 0271) — like `buildStoppedReply` with the
 * state and the way forward: cut the task smaller.
 */
export function buildTruncatedReply(toolCalls: AiRunToolCall[]): string {
  const gebaut = toolCalls.filter((c) => MUTATING_TOOLS.has(c.name)).map((c) => c.name);
  const zusammen = [...new Set(gebaut)].join(', ');
  const stand = zusammen
    ? `Done so far: ${zusammen} (${gebaut.length} calls). `
    : 'Nothing was changed yet. ';
  return (
    `Stopped: my answers hit the output limit twice in a row. ${stand}` +
    'Give me a smaller part of the task (e.g. one page or one element) and I will continue. ' +
    'Everything changed in this run can be rolled back at the checkpoint.'
  );
}

/**
 * The text version of an abort by the AI quota (ADR 0181) — like `buildStoppedReply` with
 * what has already been built, and the reason from the lock (which scope, which state).
 */
export function buildBudgetStoppedReply(toolCalls: AiRunToolCall[], grund: string): string {
  const gebaut = toolCalls.filter((c) => MUTATING_TOOLS.has(c.name)).map((c) => c.name);
  const zusammen = [...new Set(gebaut)].join(', ');
  const stand = zusammen
    ? `Done so far: ${zusammen} (${gebaut.length} calls). `
    : 'Nothing was changed yet. ';
  return (
    `Stopped: the AI quota is used up. ${grund} ${stand}` +
    'Everything changed in this run can be rolled back at the checkpoint.'
  );
}

/** How often an invented placeholder is asked about again before the run ends (ADR 0409). */
const MAX_PII_NACHFRAGEN = 2;

function istErfundenerPlatzhalter(err: unknown): boolean {
  return err instanceof AppError && err.code === 'AI_PII_UNRESOLVED';
}

/**
 * The feedback after an answer with an invented placeholder (ADR 0409). It does not name the braces
 * itself — a quoted example would again be an unknown placeholder in the next answer.
 */
export const PLATZHALTER_ERFUNDEN_HINWEIS =
  '[Your last answer was discarded: it contained a TYPE_n token in double square brackets that ' +
  'stands for no protected value. Such tokens are created only by the privacy filter for real ' +
  'values hidden from you; you may copy an existing one verbatim, but never make one up. Write new ' +
  'example data (phone numbers, e-mail addresses, names) as plain values. Repeat your last step ' +
  'without the invented token.]';

/**
 * The text version of an abort in the middle of the run (ADR 0409) — for callers without a UI and as an
 * answer in the thread. As with the quota: the reason, what has been produced, the way back.
 */
export function buildErrorStoppedReply(toolCalls: AiRunToolCall[], grund: string): string {
  // All successful calls, not only those of the app structure: run 946 created with `create_app`,
  // `define_collection` and `write_record` — none of them is in MUTATING_TOOLS. What exactly
  // changed is shown by the diff and data balance next to it.
  const gelungen = toolCalls.filter((c) => c.ok === true).map((c) => c.name);
  const zusammen = [...new Set(gelungen)].join(', ');
  const stand = zusammen
    ? `Tool calls so far: ${zusammen} (${gelungen.length} successful). `
    : 'No tool call succeeded yet. ';
  return (
    `Interrupted: ${grund} ${stand}` +
    'Say "continue" in this thread to carry on. Everything changed in this run can be rolled back ' +
    'at the checkpoint.'
  );
}

/**
 * The text version of the abort — for callers without a UI. It names the budget and **what was
 * built**: an abort that conceals the state is more expensive than the abort itself
 * (the same lesson as ADR 0112).
 */
export function buildStoppedReply(toolCalls: AiRunToolCall[], budget: number): string {
  const gebaut = toolCalls.filter((c) => MUTATING_TOOLS.has(c.name)).map((c) => c.name);
  const zusammen = [...new Set(gebaut)].join(', ');
  const stand = zusammen
    ? `Done so far: ${zusammen} (${gebaut.length} calls). `
    : 'Nothing was changed yet. ';
  return (
    `Stopped after the step budget of ${budget} was used up. ${stand}` +
    'Say "continue" in this thread to carry on, or give me the next stage on its own. ' +
    'Everything changed in this run can be rolled back at the checkpoint.'
  );
}
