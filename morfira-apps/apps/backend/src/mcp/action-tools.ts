import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod4';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { fuerNichtAdmin } from '../services/http-connectors/oauth2-error.js';
import { finishAiRun, startAiRun } from '../services/ai/ai-runs.js';
import { runInAiRun } from '../services/ai/cost-bearer.js';
import { fuehreAktionGestuftAus, grundText } from '../services/ai/tools-daten.js';
import { applyAppVariables } from '../services/app-variables.js';
import {
  aktionsListe,
  angeboteneAktionen,
  type AnwenderAktionen,
} from '../services/assistant/aktionen.js';
import { audit } from '../services/audit-service.js';
import { buildSystemContextTree } from '../services/context.js';
import { runInDatenLauf } from '../services/records/daten-lauf.js';
import {
  pruefeVorschlag,
  vorlageAnlegen,
  vorlegbar,
  vorlageDesZugangs,
  vorlagenDesZugangs,
  VORLAGE_GUELTIG_STUNDEN,
  VORLAGEN_LISTE_MAX,
} from '../services/vorlagen.js';
import { laufAenderungen, laufRuecknehmen } from '../services/records/lauf-ruecknahme.js';
import { auditMcpCall } from './audit.js';
import { hasScope, mcpTraeger, SCOPE_ACTIONS_INVOKE, type McpClient } from './client.js';
import { ROLE_RANK, type AppRole } from '@morfira/zod-schemas';
import { sichtFuerFachrolle, type Seitensicht } from '../services/seitenrecht/sichtbar.js';
import { mcpError, mcpJson, optInError, resolveOptInApp, type McpResult } from './opt-in.js';
import { darfAlsPerson, sichtDerPerson, stufeDerPerson } from './person.js';

/**
 * **Foreign agents trigger the pages' actions** (ADR 0254 — narrowly revises
 * "write direction stays closed").
 *
 * The same catalog as for the user assistant (ADR 0253), with a sharper boundary:
 *
 *  - **Which actions:** only what a page of the app offers, what an editor may trigger
 *    (`minRole` not `admin`) and what reads no values of the page.
 *  - **Only the level "immediate" ("sofort"):** pure data actions, each reversible via the run. What deletes
 *    or acts outwards requires a human's consent — and over MCP there is none:
 *    the caller supplies every input itself, a code that the server shows it would be a
 *    consent it grants itself. `apps_list_actions` lists such actions under
 *    `onlyInUi`; they are executed only through the UI.
 *  - **Every call is an AI run** (`ai_run`, kind `mcp`) that bundles the data changes. The
 *    account rolls back its own run with `apps_rollback_run`, the operator any.
 *
 * The three tools are registered only if the account carries `actions:invoke` **and** names its
 * apps explicitly; the suite-internal house key never gets them (it has no row to which
 * a run could be bound).
 */

// An account's name in the record is now set at login (`client.ts`) — one spelling
// for reading and action (ADR 0420, E9).
export { mcpTraeger } from './client.js';

/**
 * The account on behalf of the personal assistant **only proposes** (ADR 0562, decision E18):
 * it gets the proposing tools, never `apps_run_action` or `apps_rollback_run` — every action,
 * even one that would otherwise run immediately, goes through the proposal, and the person approves it (E21).
 */
export function legtNurVor(client: McpClient): boolean {
  return client.imAuftrag === true && client.id !== null;
}

/** Whether the account gets the action tools (scope, own row, explicit apps). */
export function darfAktionen(client: McpClient): boolean {
  if (legtNurVor(client)) return true;
  // A person's agent does not name its apps explicitly (ADR 0423): its boundary is the person's
  // roles, checked per call — a positive list would be only a narrowing there.
  return (
    hasScope(client, SCOPE_ACTIONS_INVOKE) &&
    client.id !== null &&
    (client.appIds.length > 0 || client.person !== null)
  );
}

/** An account acts like an editor of the app — never like its admin. */
const WIE_BEARBEITER = (minRole: string): boolean => minRole !== 'admin';

/**
 * Without a contract an action would accept any key, and a parameter covers scope-less
 * placeholders (`${TODAY}`, run variables — `params` takes precedence, review MCP S-33). Over MCP only
 * what has a contract or reads no parameters at all therefore runs — and then without parameters.
 * The same rule decides what can be proposed (`vorlegbar`, shared with the user assistant).
 */
const mitVertragOderOhneParameter = vorlegbar;

/**
 * What the account may trigger in this app (ADR 0331, E10b). Unbound: like an editor of
 * all pages (the default). Bound to an app-defined role: only the pages it sees, and only
 * up to its level — at least `editor`, as at the route; if the role does not exist here, nothing.
 */
async function zugangsGrenze(
  appId: number,
  client: McpClient
): Promise<{ sicht: Seitensicht; darf: (minRole: string) => boolean }> {
  // A person's agent (ADR 0423): their pages, their level, never as manager (E16).
  if (client.person) {
    const [sicht, stufe] = await Promise.all([
      sichtDerPerson(appId, client.person),
      stufeDerPerson(appId, client.person),
    ]);
    return { sicht, darf: darfAlsPerson(stufe) };
  }
  if (!client.fachrolle) return { sicht: 'alle', darf: WIE_BEARBEITER };
  const { sicht, stufe } = await sichtFuerFachrolle(appId, client.fachrolle);
  const rang = (r: string) => ROLE_RANK[r as AppRole] ?? 0;
  return {
    sicht,
    darf: (minRole) =>
      WIE_BEARBEITER(minRole) &&
      stufe !== null &&
      rang(stufe) >= Math.max(rang('editor'), rang(minRole)),
  };
}

/** The catalog as MCP sees it: everything that does not run "sofort" (immediate) and checked goes to `onlyInUi`. */
export async function mcpAktionen(
  appId: number,
  client: McpClient
): Promise<{
  katalog: AnwenderAktionen;
  nurMitZustimmung: AnwenderAktionen['ausfuehrbar'];
  ohneVertrag: AnwenderAktionen['ausfuehrbar'];
}> {
  const { sicht, darf } = await zugangsGrenze(appId, client);
  // The level up front, as with the assistant: `darf` asks `angeboteneAktionen` only for actions with
  // their own `minRole` — a bound role of level `viewer` would otherwise trigger all the others.
  const alle = darf('editor')
    ? await angeboteneAktionen(appId, darf, sicht)
    : { ausfuehrbar: [], nurUeberDieSeite: [] };
  if (legtNurVor(client)) {
    // On behalf of someone nothing runs immediately (ADR 0562): everything the pages offer must be proposed.
    return {
      katalog: { ausfuehrbar: [], nurUeberDieSeite: alle.nurUeberDieSeite },
      nurMitZustimmung: alle.ausfuehrbar,
      ohneVertrag: [],
    };
  }
  const sofort = alle.ausfuehrbar.filter((a) => a.risk.level === 'autonomous');
  return {
    katalog: {
      ausfuehrbar: sofort.filter(mitVertragOderOhneParameter),
      nurUeberDieSeite: alle.nurUeberDieSeite,
    },
    nurMitZustimmung: alle.ausfuehrbar.filter((a) => a.risk.level !== 'autonomous'),
    ohneVertrag: sofort.filter((a) => !mitVertragOderOhneParameter(a)),
  };
}

/** Maximum number of concurrent action runs per account and across all accounts (review MCP S-28). */
export const MAX_PARALLEL_JE_ZUGANG = 2;
export const MAX_PARALLEL_GESAMT = 4;

/**
 * Running MCP action runs — counted in the database, not in process memory (guardrail: no
 * process-local state). A run that stays open longer than an action's maximum timeout
 * has crashed and no longer counts.
 */
async function offeneLaeufe(traeger: string): Promise<{ eigene: number; alle: number }> {
  const { rows } = await pool.query<{ eigene: string; alle: string }>(
    `SELECT count(*) FILTER (WHERE username = $1)::text AS eigene, count(*)::text AS alle
       FROM app.ai_run
      WHERE kind = 'mcp' AND finished_at IS NULL AND started_at > now() - interval '3 minutes'`,
    [traeger]
  );
  return { eigene: Number(rows[0]?.eigene ?? 0), alle: Number(rows[0]?.alle ?? 0) };
}

async function guarded(fn: () => Promise<McpResult>): Promise<McpResult> {
  try {
    return await fn();
  } catch (errRoh) {
    // A foreign agent is not an admin: a failed OAuth2 token fetch travels only as a kind,
    // not with host and message of the authorization server (ADR 0435).
    const err = fuerNichtAdmin(errRoh);
    if (err instanceof AppError) return mcpError(err.message);
    return mcpError(err instanceof Error ? err.message : 'Tool failed');
  }
}

// ── Tool handlers (testable on their own) ────────────────────────────────────

export async function listActionsTool(
  input: { app: string },
  client: McpClient
): Promise<McpResult> {
  return guarded(async () => {
    if (!darfAktionen(client)) return mcpError(`Account '${client.name}' may not use actions.`);
    const r = await resolveOptInApp(input.app, client);
    if (!r.ok) return optInError(input.app, r.reason, r.apps);
    const started = Date.now();
    const { katalog, nurMitZustimmung, ohneVertrag } = await mcpAktionen(r.id, client);
    const liste = aktionsListe(katalog) as {
      actions: Array<Record<string, unknown>>;
      onlyOnPage?: Array<Record<string, unknown>>;
    };
    const onlyInUi = [
      ...(liste.onlyOnPage ?? []),
      ...nurMitZustimmung.map((a) => ({
        name: a.name,
        // Since ADR 0422 no longer a dead end: the agent can propose it, a human approves.
        ...(mitVertragOderOhneParameter(a)
          ? {
              actionId: a.id,
              ...(a.params?.length ? { params: a.params } : {}),
              grund:
                `needs a human's consent (${a.risk.reasons.map(grundText).join(', ')}) — ` +
                'propose it with apps_propose_action; a human approves it in Oversight',
            }
          : {
              grund:
                `needs a human's consent (${a.risk.reasons.map(grundText).join(', ')}) ` +
                'and reads parameters without a contract — only through the user interface',
            }),
      })),
      ...ohneVertrag.map((a) => ({
        name: a.name,
        grund: 'reads parameters without a contract — only through the user interface',
      })),
    ];
    await auditMcpCall(client, {
      tool: 'apps_list_actions',
      appId: r.id,
      rows: liste.actions.length,
      ms: Date.now() - started,
    });
    return mcpJson({
      app: input.app,
      // Over MCP the level is always "sofort" (immediate) — the field would carry nothing.
      actions: liste.actions.map(({ stufe: _stufe, ...rest }) => rest),
      ...(onlyInUi.length ? { onlyInUi } : {}),
    });
  });
}

export async function runActionTool(
  input: { app: string; actionId: number; params?: Record<string, unknown> | undefined },
  client: McpClient
): Promise<McpResult> {
  return guarded(async () => {
    if (legtNurVor(client))
      return mcpError(
        'On behalf of a person nothing is executed — propose the action for approval with apps_propose_action.'
      );
    if (!darfAktionen(client)) return mcpError(`Account '${client.name}' may not use actions.`);
    const r = await resolveOptInApp(input.app, client);
    if (!r.ok) return optInError(input.app, r.reason, r.apps);
    const { katalog } = await mcpAktionen(r.id, client);
    const aktion = katalog.ausfuehrbar.find((a) => a.id === input.actionId);
    if (!aktion) {
      // The rejected attempt is in the log too (review MCP S-34): whoever probes which
      // IDs exist should stand out.
      await auditMcpCall(client, {
        tool: 'apps_run_action',
        action: 'mcp_write',
        appId: r.id,
        object: `Aktion ${input.actionId}`,
        abgewiesen: 'not offered',
      });
      return mcpError(
        'This action cannot be triggered over MCP: no page offers it, or it requires ' +
          'consent or values of the page. Use an id from apps_list_actions → actions.'
      );
    }

    if (!aktion.params?.length && Object.keys(input.params ?? {}).length > 0) {
      return mcpError('This action has no parameter contract and accepts no parameters over MCP.');
    }

    const traeger = mcpTraeger(client);
    // Only the keys, not the values: the log says what was asked without copying the data
    // (ADR 0063).
    const aufruf = { action: aktion.name, params: Object.keys(input.params ?? {}).sort() };
    const runId = await startAiRun({
      appId: r.id,
      username: traeger,
      kind: 'mcp',
      prompt: '',
      budget: 1,
    });
    // Without a run no rollback — and without a rollback no writing (ADR 0252).
    if (runId === null) {
      return mcpError('The run could not be created; without it nothing could be rolled back.');
    }
    // Limit concurrent runs (review MCP S-28): each holds a connection of the shared pool until the
    // timeout; twenty parallel calls silently took the backend down for everyone. Create
    // first, then count (including your own) — so two checks do not overtake each other.
    const offen = await offeneLaeufe(traeger);
    if (offen.eigene > MAX_PARALLEL_JE_ZUGANG || offen.alle > MAX_PARALLEL_GESAMT) {
      await finishAiRun(runId, {
        iterations: 0,
        stopReason: 'rejected',
        toolCalls: [{ name: 'apps_run_action', input: aufruf, ok: false, error: 'parallel' }],
        durationMs: 0,
      });
      return mcpError(
        'Too many concurrent action runs — wait until the previous one has finished.'
      );
    }

    const started = Date.now();
    const kontext = buildSystemContextTree({ appId: r.id, username: traeger });
    await applyAppVariables(kontext, r.id);
    let ergebnis: string;
    try {
      ergebnis = await runInAiRun(
        runId,
        () =>
          runInDatenLauf(runId, () =>
            fuehreAktionGestuftAus({
              appId: r.id,
              actionId: aktion.id,
              aktion,
              rohParams: input.params,
              // No human, no consent: the level "nach Zustimmung" (after consent) is already sorted out above.
              ctx: { username: traeger, runId, humanMessage: undefined, confirmations: [] },
              context: kontext,
              isAdmin: false,
            })
          ),
        'mcp'
      );
    } catch (err) {
      const meldung = err instanceof Error ? err.message : String(err);
      await finishAiRun(runId, {
        iterations: 1,
        stopReason: 'error',
        toolCalls: [{ name: 'apps_run_action', input: aufruf, ok: false, error: meldung }],
        durationMs: Date.now() - started,
      });
      await auditMcpCall(client, {
        tool: 'apps_run_action',
        action: 'mcp_write',
        appId: r.id,
        object: `${aktion.name} (Lauf ${runId})`,
        ms: Date.now() - started,
      });
      throw err;
    }
    const dataChanges = await laufAenderungen(runId, undefined, r.id);
    // Without `vars` and `steps` (review MCP S-30): they contain what the action read — via
    // `actions:invoke` that would give data without a read scope and without a read entry in the log.
    const ausgang = JSON.parse(ergebnis) as Record<string, unknown>;
    delete ausgang['vars'];
    delete ausgang['steps'];
    await finishAiRun(runId, {
      iterations: 1,
      stopReason: 'end_turn',
      toolCalls: [
        {
          name: 'apps_run_action',
          input: aufruf,
          ok: ausgang['status'] === 'success',
          ...(ausgang['status'] === 'success' ? {} : { error: String(ausgang['error'] ?? '') }),
        },
      ],
      durationMs: Date.now() - started,
    });
    await auditMcpCall(client, {
      tool: 'apps_run_action',
      action: 'mcp_write',
      appId: r.id,
      object: `${aktion.name} (Lauf ${runId})`,
      rows: dataChanges?.datensaetze ?? 0,
      ms: Date.now() - started,
    });
    return mcpJson({
      action: aktion.name,
      ...ausgang,
      runId,
      ...(dataChanges ? { dataChanges } : {}),
      ...(dataChanges ? { rollback: `apps_rollback_run with runId ${runId}` } : {}),
    });
  });
}

export async function rollbackRunTool(
  input: { app: string; runId: number; preview?: boolean | undefined },
  client: McpClient
): Promise<McpResult> {
  return guarded(async () => {
    if (legtNurVor(client)) return mcpError('On behalf of a person nothing is rolled back.');
    if (!darfAktionen(client)) return mcpError(`Account '${client.name}' may not use actions.`);
    const r = await resolveOptInApp(input.app, client);
    if (!r.ok) return optInError(input.app, r.reason, r.apps);
    const traeger = mcpTraeger(client);
    // Only this account's own run in this app; a foreign one answers like a missing one.
    const { rows } = await pool.query(
      `SELECT 1 FROM app.ai_run WHERE id = $1 AND app_id = $2 AND username = $3 AND kind = 'mcp'`,
      [input.runId, r.id, traeger]
    );
    if (rows.length === 0) return mcpError(`Run ${input.runId} not found.`);

    const started = Date.now();
    const ausfuehren = input.preview !== true;
    const posten = await laufRuecknehmen(input.runId, {
      ausfuehren,
      username: traeger,
      appId: r.id,
    });
    const zurueck = posten.filter(
      (p) => p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen'
    ).length;
    const offen = posten.filter(
      (p) => !['loeschen', 'wiederherstellen', 'bereits'].includes(p.ergebnis)
    );
    if (ausfuehren) {
      await audit({
        appId: r.id,
        username: traeger,
        runId: input.runId,
        action: 'restore',
        objectType: 'ai_run_data',
        objectId: input.runId,
        after: { zurueckgenommen: zurueck, offen: offen.length },
      });
    }
    await auditMcpCall(client, {
      tool: 'apps_rollback_run',
      action: ausfuehren ? 'mcp_write' : 'mcp_read',
      appId: r.id,
      object: `Lauf ${input.runId}`,
      rows: zurueck,
      ms: Date.now() - started,
    });
    return mcpJson({
      runId: input.runId,
      preview: !ausfuehren,
      [ausfuehren ? 'rolledBack' : 'wouldRollBack']: zurueck,
      // Conflicts name table, key and reason — no field values.
      ...(offen.length
        ? {
            notRolledBack: offen.map((p) => ({
              collection: p.collection,
              recordKey: p.recordKey,
              ergebnis: p.ergebnis,
              ...(p.grund ? { grund: p.grund } : {}),
            })),
          }
        : {}),
    });
  });
}

/**
 * Proposes an action "nach Zustimmung" (after consent) for approval (ADR 0422, E10–E14). Only what a
 * page offers and has a contract (or reads no parameters); the parameters are checked **now**
 * and frozen — exactly what the human sees is approved.
 */
export async function proposeActionTool(
  input: {
    app: string;
    actionId: number;
    params?: Record<string, unknown> | undefined;
    reason?: string | undefined;
  },
  client: McpClient
): Promise<McpResult> {
  return guarded(async () => {
    if (!darfAktionen(client)) return mcpError(`Account '${client.name}' may not use actions.`);
    const r = await resolveOptInApp(input.app, client);
    if (!r.ok) return optInError(input.app, r.reason, r.apps);
    const { katalog, nurMitZustimmung } = await mcpAktionen(r.id, client);
    if (katalog.ausfuehrbar.some((a) => a.id === input.actionId)) {
      return mcpError('This action needs no approval — run it with apps_run_action.');
    }
    const geprueft = pruefeVorschlag(nurMitZustimmung, input.actionId, input.params);
    if (!geprueft.ok && geprueft.code === 'not-proposable') {
      await auditMcpCall(client, {
        tool: 'apps_propose_action',
        action: 'mcp_write',
        appId: r.id,
        object: `Aktion ${input.actionId}`,
        abgewiesen: 'not proposable',
      });
      return mcpError(
        'This action cannot be proposed: no page offers it, or it reads values of the ' +
          'page. What apps_list_actions lists under onlyInUi with an actionId can be proposed.'
      );
    }
    if (!geprueft.ok) return mcpError(geprueft.message ?? geprueft.code);
    const { aktion, params } = geprueft;
    const begruendung = input.reason?.trim().slice(0, 1000) || null;
    const vorlage = await vorlageAnlegen({
      appId: r.id,
      appSlug: input.app,
      actionId: aktion.id,
      aktion: aktion.name,
      params,
      begruendung,
      zugangId: client.id,
      // On behalf of someone the assistant proposes to the person, not the account (ADR 0562, gap H3).
      vorgelegtVon:
        legtNurVor(client) && client.person ? `assistent:${client.person}` : mcpTraeger(client),
      zugangVerantwortlich: client.verantwortlich,
      ...(legtNurVor(client) && client.person
        ? {
            fuerPerson: client.person,
            auftrag: client.lauf?.auftrag ?? null,
            befleckt: client.lauf?.befleckt ?? [],
            coreLauf: client.lauf?.runId ?? null,
          }
        : {}),
    });
    await auditMcpCall(client, {
      tool: 'apps_propose_action',
      action: 'mcp_write',
      appId: r.id,
      object: `${aktion.name} (Vorlage ${vorlage.id})`,
    });
    return mcpJson({
      proposalId: vorlage.id,
      action: aktion.name,
      params,
      status: vorlage.stand,
      expiresAt: vorlage.laeuftAbAm,
      // Where the card appears (ADR 0563, H8): in Oversight, across all apps — "Meine Aufgaben" (My
      // tasks) exists only in apps with a task list. The agent passes the text on to the human, so it
      // names the UI label in both languages.
      hinweis: legtNurVor(client)
        ? `Proposed. The person approves or rejects it in Oversight (the entry "Oversight" — ` +
          `"Aufsicht" in the German interface — at the top of the header, or the message in the ` +
          `notification bell); without a decision it expires after ${VORLAGE_GUELTIG_STUNDEN} hours. ` +
          `Nothing has been executed yet. State and result: apps_get_proposal.`
        : `Proposed. A human who may trigger the action in the user interface approves or rejects ` +
          `it in Oversight ("Aufsicht" in the German interface); without a decision it expires ` +
          `after ${VORLAGE_GUELTIG_STUNDEN} hours. State and result: apps_get_proposal.`,
    });
  });
}

/** State and result of an own proposal (ADR 0422). There are no foreign proposals for the account. */
export async function getProposalTool(
  input: { app: string; proposalId: number },
  client: McpClient
): Promise<McpResult> {
  return guarded(async () => {
    if (!darfAktionen(client)) return mcpError(`Account '${client.name}' may not use actions.`);
    const r = await resolveOptInApp(input.app, client);
    if (!r.ok) return optInError(input.app, r.reason, r.apps);
    const v = await vorlageDesZugangs(r.id, input.proposalId, mcpTraeger(client));
    await auditMcpCall(client, {
      tool: 'apps_get_proposal',
      appId: r.id,
      object: `Vorlage ${input.proposalId}`,
      rows: v ? 1 : 0,
    });
    if (!v) return mcpError(`Proposal ${input.proposalId} does not exist for this account.`);
    // Without `vars`/`steps` (like apps_run_action, review MCP S-30) — the service has already removed that.
    return mcpJson({
      proposalId: v.id,
      action: v.aktion,
      params: v.params,
      status: v.stand,
      expiresAt: v.laeuftAbAm,
      ...(v.entschiedenVon ? { decidedBy: v.entschiedenVon, decidedAt: v.entschiedenAm } : {}),
      ...(v.kommentar ? { comment: v.kommentar } : {}),
      ...(v.laufId ? { runId: v.laufId } : {}),
      ...(v.ergebnis ? { result: v.ergebnis } : {}),
    });
  });
}

/** The states of a proposal that `apps_list_proposals` can filter by. */
const VORLAGEN_STAENDE = [
  'wartet',
  'in_ausfuehrung',
  'freigegeben',
  'gescheitert',
  'abgelehnt',
  'verfallen',
] as const;

export async function listProposalsTool(
  input: { app: string; status?: (typeof VORLAGEN_STAENDE)[number]; limit?: number },
  client: McpClient
): Promise<McpResult> {
  return guarded(async () => {
    if (!darfAktionen(client)) return mcpError(`Account '${client.name}' may not use actions.`);
    const r = await resolveOptInApp(input.app, client);
    if (!r.ok) return optInError(input.app, r.reason, r.apps);
    const { vorlagen, truncated } = await vorlagenDesZugangs(r.id, mcpTraeger(client), {
      ...(input.status ? { stand: input.status } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });
    await auditMcpCall(client, {
      tool: 'apps_list_proposals',
      appId: r.id,
      rows: vorlagen.length,
      truncated,
    });
    // Short form per proposal; result and run are named by apps_get_proposal (one place for the result).
    return mcpJson({
      app: input.app,
      proposals: vorlagen.map((v) => ({
        proposalId: v.id,
        action: v.aktion,
        params: v.params,
        status: v.stand,
        createdAt: v.erstelltAm,
        expiresAt: v.laeuftAbAm,
        ...(v.entschiedenAm ? { decidedAt: v.entschiedenAm } : {}),
        ...(v.kommentar ? { comment: v.kommentar } : {}),
      })),
      truncated,
    });
  });
}

/** Registers the action tools — only for an account that may have them (`darfAktionen`). */
export function registerActionTools(server: McpServer, client: McpClient): void {
  if (!darfAktionen(client)) return;

  const nurVorlegen = legtNurVor(client);
  server.registerTool(
    'apps_list_actions',
    {
      annotations: { readOnlyHint: true },
      // ADR 0567 / Core ADR-105: a catalog with texts from the managers, no data — its result
      // does not taint the run in Core. Core believes that only the server on behalf of someone (Morfira).
      _meta: { 'morfira/katalog': true },
      description: nurVorlegen
        ? 'Lists the actions of an app that you can propose to the person for approval ' +
          '(apps_propose_action): under "onlyInUi" with actionId and parameters (contract). Without ' +
          'an actionId an action works only through the user interface. You cannot execute anything yourself.'
        : 'Lists the actions of an app that this account may trigger: what a page of the app ' +
          'offers and what runs immediately and reversibly as a pure data change — with parameters ' +
          '(contract) and the button at which the action sits on the page. "onlyInUi" names what ' +
          "works only through the user interface (a human's consent or values of the page).",
      inputSchema: { app: z.string().describe('slug of the target app') },
    },
    async ({ app }) => listActionsTool({ app }, client)
  );

  if (!nurVorlegen) {
    server.registerTool(
      'apps_run_action',
      {
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
        description:
          'Runs an action from apps_list_actions — as if an editor had clicked the button. ' +
          'Parameters exactly as in the contract ("params"). Every call is a run of its own; ' +
          'the answer names the runId and the changed records, apps_rollback_run reverts them.',
        inputSchema: {
          app: z.string().describe('slug of the target app'),
          actionId: z.number().int().describe('id from apps_list_actions'),
          params: z
            .record(z.string(), z.unknown())
            .optional()
            .describe("parameters according to the action's contract"),
        },
      },
      async ({ app, actionId, params }) => runActionTool({ app, actionId, params }, client)
    );
  }

  if (!nurVorlegen) {
    server.registerTool(
      'apps_rollback_run',
      {
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
        description:
          'Rolls back the data changes of an own run from apps_run_action. With ' +
          'preview=true only the preview. Records that someone else has changed since ' +
          'stay as they are and are named as conflicts.',
        inputSchema: {
          app: z.string().describe('slug of the target app'),
          runId: z.number().int().describe('runId from apps_run_action'),
          preview: z.boolean().optional().describe('only show what would be rolled back'),
        },
      },
      async ({ app, runId, preview }) => rollbackRunTool({ app, runId, preview }, client)
    );
  }

  server.registerTool(
    'apps_propose_action',
    {
      // ADR 0562, Core ADR-104: only creates a proposal — Core needs no approval of its own for that.
      // It believes the marker only from the server on behalf of someone (Morfira), never from a foreign one.
      _meta: { 'morfira/vorlage': true },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      description:
        "Proposes an action that needs a human's consent (apps_list_actions → onlyInUi with " +
        'actionId) for approval. Executes nothing: a human who may trigger the action in the user ' +
        'interface approves or rejects it; then it runs with exactly these parameters. ' +
        '"reason" explains to the human why. State and result via apps_get_proposal; your own ' +
        'proposals (even without their id) via apps_list_proposals.',
      inputSchema: {
        app: z.string().describe('slug of the target app'),
        actionId: z.number().int().describe('id from apps_list_actions → onlyInUi'),
        params: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("parameters according to the action's contract"),
        reason: z.string().max(1000).optional().describe('why — for the human who decides'),
      },
    },
    async ({ app, actionId, params, reason }) =>
      proposeActionTool({ app, actionId, params, reason }, client)
  );

  server.registerTool(
    'apps_get_proposal',
    {
      annotations: { readOnlyHint: true },
      description:
        'State of an own proposal from apps_propose_action: wartet (waiting), freigegeben (approved, ' +
        'with result and runId), gescheitert (failed), abgelehnt (rejected, with comment) or ' +
        'verfallen (expired).',
      inputSchema: {
        app: z.string().describe('slug of the target app'),
        proposalId: z.number().int().describe('proposalId from apps_propose_action'),
      },
    },
    async ({ app, proposalId }) => getProposalTool({ app, proposalId }, client)
  );

  server.registerTool(
    'apps_list_proposals',
    {
      annotations: { readOnlyHint: true },
      description:
        "Lists this account's own proposals in an app, newest first: id, action, " +
        'parameters, state (wartet, freigegeben, gescheitert, abgelehnt, verfallen — waiting, approved, ' +
        "failed, rejected, expired), deadlines and the human's comment. For when the proposalId is no " +
        'longer known; result and runId of a proposal via apps_get_proposal.',
      inputSchema: {
        app: z.string().describe('slug of the target app'),
        status: z.enum(VORLAGEN_STAENDE).optional().describe('only proposals in this state'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(VORLAGEN_LISTE_MAX)
          .optional()
          .describe(`maximum number (default 20, at most ${VORLAGEN_LISTE_MAX})`),
      },
    },
    async ({ app, status, limit }) =>
      listProposalsTool(
        { app, ...(status ? { status } : {}), ...(limit !== undefined ? { limit } : {}) },
        client
      )
  );
}
