import type { McpServer } from '@modelcontextprotocol/server';
import { z as z4 } from 'zod4';

import { pool } from '../db/pool.js';
import { runInAiRun } from '../services/ai/cost-bearer.js';
import { SYSTEM_PROMPT } from '../services/ai/system-prompt.js';
import { AGENT_TOOLS, type AgentTool, type AgentToolContext } from '../services/ai/tools.js';
import { pruefeWerkzeugGegenBestandteil } from '../services/ai/bestandteil-werkzeuge.js';
import {
  aufrufMerken,
  diffText,
  sitzungBeenden,
  sitzungOeffnen,
  type BauSitzung,
} from '../services/mcp-bau.js';
import { runInDatenLauf } from '../services/records/daten-lauf.js';
import { auditMcpCall } from './audit.js';
import type { McpClient } from './client.js';
import { mcpError, mcpText } from './opt-in.js';

/**
 * **Build tools for foreign agents** (ADR 0427).
 *
 * The tools are those of the admin assistant (`AGENT_TOOLS`) — the same checks, the same
 * messages, no second build path. Only the **build assortment** is offered (E31): read structure,
 * create, change, check. What is not structure has its own paths with its own oversight and is listed
 * with a reason in {@link BAU_AUSGESCHLOSSEN}. A new assistant tool must go into one of the two lists
 * — otherwise the guard `bauen-von-aussen.test.ts` fails, so that it does not silently come along.
 *
 * Registered only for a personal account with build approval (`client.bauen`, E30). Every
 * changing call runs in the account's build session in this app (`services/mcp-bau.ts`, E32):
 * run, checkpoint, log. Nothing is deleted (E33).
 */

/** lesen (read): without a session · bauen (build): opens/uses the build session · pruefen (check): reads, bound to the app. */
export type BauArt = 'lesen' | 'bauen' | 'pruefen';

export const BAU_SORTIMENT: Readonly<Record<string, BauArt>> = {
  list_apps: 'lesen',
  get_app_overview: 'lesen',
  list_pages: 'lesen',
  list_page_elements: 'lesen',
  list_element_types: 'lesen',
  get_config_help: 'lesen',
  list_collections: 'lesen',
  describe_collection: 'lesen',
  list_actions: 'lesen',
  get_action: 'lesen',
  list_workflows: 'lesen',
  get_workflow: 'lesen',
  list_reports: 'lesen',
  get_report: 'lesen',
  list_app_templates: 'lesen',
  get_app_template: 'lesen',
  find_usages: 'lesen',
  list_connector_operations: 'lesen',
  list_connector_templates: 'lesen',
  search_help: 'lesen',
  create_app: 'bauen',
  define_collection: 'bauen',
  create_page: 'bauen',
  update_page: 'bauen',
  add_element: 'bauen',
  update_element: 'bauen',
  layout_page: 'bauen',
  set_ui_rules: 'bauen',
  create_action: 'bauen',
  update_action: 'bauen',
  create_workflow: 'bauen',
  update_workflow: 'bauen',
  create_report: 'bauen',
  update_report: 'bauen',
  set_navigation: 'bauen',
  set_app_theme: 'bauen',
  generate_crud_page: 'bauen',
  scaffold_from_template: 'bauen',
  check_app: 'pruefen',
  dry_run_action: 'pruefen',
  debug_resolve_page: 'pruefen',
};

/** What a foreign agent does not get — with a reason (E31, E33). */
export const BAU_AUSGESCHLOSSEN: Readonly<Record<string, string>> = {
  query_database: 'raw SQL against the platform database',
  list_saved_queries: 'saved SQL queries — part of the raw SQL path',
  infer_collection_schema: 'reads tables of the platform database and of connectors',
  write_record: 'data, not structure — data is changed by actions with their own oversight',
  run_action: 'data, not structure — that is what `apps_run_action` with a proposal is for',
  shift_demo_dates: 'data, not structure',
  remove_demo_data: 'data, not structure',
  save_role: 'permissions and people stay with the human',
  set_page_roles: 'permissions and people stay with the human',
  set_element_roles: 'permissions and people stay with the human',
  set_app_persons: 'permissions and people stay with the human',
  list_access: 'permissions and people stay with the human',
  scaffold_http_connector: 'network and secrets — a connector opens a path to the outside',
  update_http_connector: 'network and secrets',
  set_http_connector_active: 'network and secrets',
  set_connector_operations:
    'network — an operation decides what a connector does outside (ADR 0444); the admin is responsible for its effect',
  search_api_description: 'fetches foreign addresses (ADR 0444)',
  create_connector_from_template:
    'network and secrets — a connector opens a path to the outside (ADR 0447)',
  propose_connector_operation: 'belongs to the index that search_api_description creates',
  test_data_source: 'fetches foreign addresses',
  read_connector_operation:
    'calls a remote service — over MCP an account reads with `apps_call_http_connector` (own scope)',
  set_variable: 'app variables switch access (AGENT_TOOLS_ENABLED) and carry secret references',
  delete_variable: 'app variables switch access and carry secret references',
  get_audit: 'instance diagnostics',
  get_request_trace: 'instance diagnostics',
  list_diagnostic_errors: 'instance diagnostics',
  list_events: 'instance diagnostics',
  get_ops_status: 'instance diagnostics',
  list_ai_runs: "other people's run logs",
  get_ai_run: "other people's run logs",
  list_runs: 'run logs with data',
  get_run_detail: 'run logs with data',
  look_at_page: "needs a human's session (ADR 0396)",
  delete_action:
    'deleting stays with the human (E33) — retire by deactivating and via the checkpoint',
  delete_element: 'deleting stays with the human (E33)',
  delete_page: 'deleting stays with the human (E33)',
  create_solver_model: 'optimization models have their own approval (ADR 0152)',
  describe_problem: 'belongs to the optimization models',
  list_skill_seams: 'skills are code extensions with two-person approval',
  validate_skill_manifest: 'skills are code extensions with two-person approval',
  save_skill_draft: 'skills are code extensions with two-person approval',
  suggest_ai_replacements: "calls a language model at the instance's expense",
};

/**
 * The **build knowledge** for foreign agents (ADR 0428, G7) — as MCP `instructions` that a client
 * gets on connecting. No second prompt: the section "About Morfira" comes from the assistant's
 * build prompt (`SYSTEM_PROMPT`); a sentence that names a tool outside the assortment is
 * dropped — otherwise the agent would learn a path that does not exist for it. Plus the rules of
 * building from outside (session, end, no deleting, what stays with the human).
 */
export function bauAnleitung(): string {
  const von = SYSTEM_PROMPT.indexOf('About Morfira:');
  const bis = SYSTEM_PROMPT.indexOf('Know the app before you act:');
  const about = von >= 0 && bis > von ? SYSTEM_PROMPT.slice(von, bis).trim() : '';
  return [
    'You build in Morfira on behalf of the administrator who granted you build access. Tool names ' +
      'below omit the prefix: call them as build_<name> (e.g. build_get_app_overview).',
    '',
    ohneAusgeschlossene(about),
    '',
    'Building from outside — the rules:',
    '- Start with get_app_overview for the app you build in; pass appId to every tool. A new app ' +
      'comes from create_app (returns its appId).',
    '- Element and step shapes: get_config_help, list_element_types, search_help, and apps_help for ' +
      'the full documentation of a building block. Never invent types or fields.',
    '- Your first change in an app opens a build session with a checkpoint of the app as it was. ' +
      'When you are done, call build_finish with the appId: it checks the app (check_app), lists what ' +
      'changed and closes the session. The administrator can jump back to the checkpoint.',
    '- You cannot delete. To retire something, deactivate it (update_action isActive: false) or ' +
      'leave it and tell the administrator.',
    '- Data, permissions and people, connectors and secrets, app variables and raw SQL are not ' +
      'yours: say what is needed and let the administrator do it.',
    '- Change only what was asked; theme, navigation and other pages are not yours to adjust on the ' +
      'side. Before you finish, run check_app and fix what it reports.',
  ].join('\n');
}

/** Drops sentences that name a tool outside the build assortment. */
export function ohneAusgeschlossene(text: string): string {
  const verboten = Object.keys(BAU_AUSGESCHLOSSEN);
  return text
    .split('\n')
    .map((zeile) =>
      zeile
        .split(/(?<=\.)\s+/)
        .filter((satz) => !verboten.some((n) => new RegExp(`\\b${n}\\b`).test(satz)))
        .join(' ')
    )
    .filter((zeile) => zeile.trim() !== '' && zeile.trim() !== '-')
    .join('\n');
}

/** Under this name a build tool appears in `tools/list`. */
export const bauName = (name: string): string => `build_${name}`;

const HINWEIS_BAUEN =
  ' [Building from outside: the first changing call in an app opens a build session with a checkpoint, ' +
  'every further one joins it. When you are done, call build_finish with the appId — it checks the ' +
  'app and closes the session. Nothing is deleted through this account.]';

/** Tools without an app: they read platform knowledge or only create the app. */
export const OHNE_APP: ReadonlySet<string> = new Set([
  'list_apps',
  'list_element_types',
  'get_config_help',
  'search_help',
  'list_app_templates',
  'get_app_template',
  'create_app',
]);

const APP_ID_FELD = {
  type: 'number',
  description: 'The appId of the app you build or read in (from get_app_overview/list_apps).',
};

/**
 * The assistant's JSON schema in `tools/list` (Zod 4 carries it as metadata) — **with `appId`**
 * (finding B11, spike V10). The assistant gets the app from its context; many of its tools
 * (`add_element`, `create_action` …) therefore do not name it. A foreign client, however, sends only what is in the
 * schema — Claude Code left `appId` out, and every call failed on "appId is required". Building
 * and checking require it; reading accepts it where an app is concerned.
 */
export function schemaAus(tool: AgentTool, name: string, art: BauArt) {
  const { properties = {}, required = [] } = tool.definition.input_schema as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  if (OHNE_APP.has(name)) return z4.looseObject({}).meta({ properties, required });
  const mitApp = { appId: APP_ID_FELD, ...properties };
  const pflicht = art === 'lesen' ? required : [...new Set(['appId', ...required])];
  return z4.looseObject({}).meta({ properties: mitApp, required: pflicht });
}

function appIdAus(input: Record<string, unknown>): number | null {
  const v = input['appId'];
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/** May this account build in this app? Empty app list = any app (an admin's agent). */
async function appPruefen(client: McpClient, appId: number): Promise<string | null> {
  if (client.appIds.length > 0 && !client.appIds.includes(appId)) {
    return `App ${appId} is not released for this account.`;
  }
  const da = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [appId]);
  return da.rows.length > 0 ? null : `Unknown app: ${appId}`;
}

/** The new app from `create_app`'s response — `null` if it names none. */
function neueApp(text: string): number | null {
  try {
    const id = (JSON.parse(text) as { appId?: unknown }).appId;
    return typeof id === 'number' ? id : null;
  } catch {
    return null;
  }
}

const fehlerText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function registerBuildTools(server: McpServer, client: McpClient): void {
  if (!client.bauen || !client.person || client.id == null) return;
  const person = client.person;
  const zugangId = client.id;

  for (const [name, art] of Object.entries(BAU_SORTIMENT)) {
    const tool = AGENT_TOOLS.find((t) => t.definition.name === name);
    if (!tool) continue;
    server.registerTool(
      bauName(name),
      {
        description: (tool.definition.description ?? '') + (art === 'bauen' ? HINWEIS_BAUEN : ''),
        inputSchema: schemaAus(tool, name, art),
      },
      async (args: Record<string, unknown>) => {
        const input = { ...args };
        const begonnen = Date.now();
        const appId = appIdAus(input);
        if (appId != null) {
          const nein = await appPruefen(client, appId);
          if (nein) return mcpError(nein);
        } else if (art !== 'lesen' && name !== 'create_app') {
          return mcpError('appId is required — building and checking always happen inside an app.');
        }
        // Built-in parts of Morfira (ADR 0450): before the build session, otherwise a checkpoint would arise
        // for a rebuild that never takes place. The same check as for the admin assistant.
        try {
          await pruefeWerkzeugGegenBestandteil(name, input, {
            appId,
            username: person,
            ...(appId != null ? { lockedAppId: appId } : {}),
            kanal: 'mcp',
          });
        } catch (err) {
          return mcpError(fehlerText(err));
        }

        let sitzung: BauSitzung | null = null;
        if (art === 'bauen' && appId != null) sitzung = await sitzungOeffnen(client, appId);
        const ctx: AgentToolContext = {
          appId,
          username: person,
          runId: sitzung?.runId ?? null,
          // Bound to the named app: a tool that names another one is rejected.
          ...(appId != null ? { lockedAppId: appId } : {}),
          // No message from a human — so no consent to a delete tool (E33).
          confirmations: [],
          // And no follow-up question with a code: the message says "only a human in the editor" (ADR 0448).
          kanal: 'mcp',
        };

        let text = '';
        let fehler: string | null = null;
        try {
          text = await runInAiRun(sitzung?.runId ?? null, () =>
            runInDatenLauf(sitzung?.runId ?? null, () => tool.handler(input, ctx))
          );
        } catch (err) {
          fehler = fehlerText(err);
        }

        // A new app belongs to the account if it is limited to apps, and its build starts a
        // session immediately — with the empty state as checkpoint.
        if (name === 'create_app' && fehler == null) {
          const neu = neueApp(text);
          if (neu != null) {
            if (client.appIds.length > 0) {
              await pool.query(
                `UPDATE app.mcp_client SET app_ids = app_ids || to_jsonb($2::int) WHERE id = $1`,
                [zugangId, neu]
              );
            }
            sitzung = await sitzungOeffnen(client, neu);
          }
        }

        if (sitzung) {
          await aufrufMerken(sitzung.id, {
            name,
            input,
            ok: fehler == null,
            ...(fehler != null ? { error: fehler.slice(0, 500) } : {}),
            ...(fehler == null ? { result: text.slice(0, 300) } : {}),
          });
        }
        await auditMcpCall(client, {
          tool: bauName(name),
          appId,
          action: art === 'bauen' ? 'mcp_write' : 'mcp_read',
          ms: Date.now() - begonnen,
          ...(fehler != null ? { abgewiesen: fehler.slice(0, 200) } : {}),
        });
        return fehler == null ? mcpText(text) : mcpError(fehler);
      }
    );
  }

  server.registerTool(
    'build_finish',
    {
      description:
        'Finishes your build in an app: checks it (the same rules as the "Problems" panel), names ' +
        'what has changed since the checkpoint, and closes the build session. Call it when you are ' +
        'done — otherwise the session closes by itself after 30 minutes without activity. Going back to ' +
        "the state before works through the checkpoint in the app's version list.",
      inputSchema: {
        appId: z4.number().int().positive().describe('The app you built in'),
      },
    },
    async ({ appId }: { appId: number }) => {
      const nein = await appPruefen(client, appId);
      if (nein) return mcpError(nein);
      const pruefung = AGENT_TOOLS.find((t) => t.definition.name === 'check_app');
      const befund = pruefung
        ? await pruefung
            .handler({ appId }, { appId, username: person, lockedAppId: appId, confirmations: [] })
            .catch((err: unknown) => `Check not possible: ${fehlerText(err)}`)
        : '';
      const abschluss = await sitzungBeenden(zugangId, appId);
      await auditMcpCall(client, { tool: 'build_finish', appId, action: 'mcp_write' });
      if (!abschluss) {
        return mcpText(`No open build session in app ${appId}.\n\nCheck:\n${befund}`);
      }
      const zurueck =
        abschluss.checkpointVersion != null
          ? `Back to the state before: version ${abschluss.checkpointVersion} of the app (checkpoint).`
          : 'Nothing changed — no checkpoint needed.';
      return mcpText(
        [
          `Build session closed (run ${abschluss.runId ?? '–'}, ${abschluss.aufrufe} calls).`,
          `Changed: ${abschluss.diff ? diffText(abschluss.diff, 'en') : 'cannot be determined'}`,
          zurueck,
          '',
          'Check:',
          befund,
        ].join('\n')
      );
    }
  );
}
