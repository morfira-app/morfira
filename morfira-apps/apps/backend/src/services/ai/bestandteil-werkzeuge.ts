import { variablenAenderungFuerBestandteil } from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { bestandteilGeschuetzt, bestandteilVon, gibtEsBestandteile } from '../bestandteile.js';
import { reqAppId } from './tools-helfer.js';
import type { AgentToolContext } from './tools.js';

/**
 * **Agent tools against built-in parts of Morfira** (ADR 0450). The admin assistant and the MCP
 * build tools (`mcp/build-tools.ts`, the same handlers) call the services directly — bypassing the
 * lock in the admin router. This check therefore sits at both call sites before the handler and
 * gives the agent a response that says why.
 *
 * Every tool is listed in {@link WERKZEUG_GEGEN_BESTANDTEIL} — the guard
 * `bestandteil-werkzeuge.test.ts` fails on a new one that is missing, and calls every building tool once
 * against a built-in part.
 *
 * - `baut`: changes structure, appearance or connections of an app — locked on a built-in part.
 * - `betreiber`: data, permissions and people, variable values — stays open (variables by the same
 *   rule as the route, `variablenAenderungFuerBestandteil`).
 * - `liest`: changes nothing.
 * - `instanz`: without app reference (workflows, skills) or creates a **new** app.
 */
export type WerkzeugArt = 'baut' | 'betreiber' | 'liest' | 'instanz';

export const WERKZEUG_GEGEN_BESTANDTEIL: Readonly<Record<string, WerkzeugArt>> = {
  // ── read and check ──
  list_apps: 'liest',
  list_pages: 'liest',
  list_element_types: 'liest',
  get_config_help: 'liest',
  query_database: 'liest',
  get_app_overview: 'liest',
  list_collections: 'liest',
  describe_collection: 'liest',
  infer_collection_schema: 'liest',
  list_page_elements: 'liest',
  list_actions: 'liest',
  list_workflows: 'liest',
  list_saved_queries: 'liest',
  get_action: 'liest',
  get_workflow: 'liest',
  list_skill_seams: 'liest',
  validate_skill_manifest: 'liest',
  describe_problem: 'liest',
  list_app_templates: 'liest',
  suggest_ai_replacements: 'liest',
  list_runs: 'liest',
  get_run_detail: 'liest',
  find_usages: 'liest',
  search_help: 'liest',
  dry_run_action: 'liest',
  debug_resolve_page: 'liest',
  check_app: 'liest',
  get_audit: 'liest',
  list_events: 'liest',
  get_ops_status: 'liest',
  get_app_template: 'liest',
  get_request_trace: 'liest',
  list_diagnostic_errors: 'liest',
  test_data_source: 'liest',
  list_ai_runs: 'liest',
  get_ai_run: 'liest',
  read_connector_operation: 'liest',
  list_reports: 'liest',
  get_report: 'liest',
  list_access: 'liest',
  look_at_page: 'liest',
  list_connector_operations: 'liest',
  propose_connector_operation: 'liest',
  list_connector_templates: 'liest',
  // ── structure of an app: with a built-in part it belongs to the bundle ──
  create_page: 'baut',
  add_element: 'baut',
  layout_page: 'baut',
  create_action: 'baut',
  define_collection: 'baut',
  update_element: 'baut',
  update_page: 'baut',
  set_app_theme: 'baut',
  create_solver_model: 'baut',
  scaffold_http_connector: 'baut',
  set_http_connector_active: 'baut',
  update_http_connector: 'baut',
  update_action: 'baut',
  delete_action: 'baut',
  delete_element: 'baut',
  delete_page: 'baut',
  set_ui_rules: 'baut',
  generate_crud_page: 'baut',
  create_report: 'baut',
  update_report: 'baut',
  set_navigation: 'baut',
  set_app_persons: 'baut',
  set_connector_operations: 'baut',
  create_connector_from_template: 'baut',
  // ── what stays with the operator ──
  write_record: 'betreiber',
  shift_demo_dates: 'betreiber',
  remove_demo_data: 'betreiber',
  run_action: 'betreiber',
  set_element_roles: 'betreiber',
  set_page_roles: 'betreiber',
  save_role: 'betreiber',
  set_variable: 'betreiber',
  delete_variable: 'betreiber',
  // ── without app reference or a new app ──
  create_workflow: 'instanz',
  update_workflow: 'instanz',
  save_skill_draft: 'instanz',
  scaffold_from_template: 'instanz',
  create_app: 'instanz',
  search_api_description: 'instanz',
};

/** IDs in the input whose row knows its app — an agent does not always name `appId`. */
const OBJEKT_TABELLEN: ReadonlyArray<readonly [string, string]> = [
  ['pageId', 'app.application_page'],
  ['elementId', 'app.application_page_element'],
  ['actionId', 'app.application_action'],
  ['reportId', 'app.application_report'],
  ['connectorId', 'app.application_http_connector'],
];

function zahl(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
}

/** All apps a call could touch: the named or bound one and those of the objects. */
async function beruehrteApps(
  input: Record<string, unknown>,
  ctx: AgentToolContext
): Promise<number[]> {
  const apps = new Set<number>();
  try {
    apps.add(reqAppId(input, ctx));
  } catch {
    // No app or an invalid one — the handler reports that itself.
  }
  for (const [feld, tabelle] of OBJEKT_TABELLEN) {
    const id = zahl(input[feld]);
    if (id === null) continue;
    const res = await pool.query<{ app_id: number | null }>(
      `SELECT app_id FROM ${tabelle} WHERE id = $1`,
      [id]
    );
    const appId = res.rows[0]?.app_id;
    if (appId != null) apps.add(appId);
  }
  return [...apps];
}

/** Variable tools: the same rule as `PUT /apps/:appId/variables`. */
async function variablenGrund(
  name: string,
  appId: number,
  input: Record<string, unknown>
): Promise<string | null> {
  const res = await pool.query<{ key: string; value: string; description: string | null }>(
    'SELECT key, value, description FROM app.application_variable WHERE app_id = $1',
    [appId]
  );
  const vorher = res.rows;
  const key = String(input['key'] ?? '');
  let nachher: Array<{ key: string; value?: string; description?: string | null }>;
  if (name === 'delete_variable') {
    nachher = vorher.filter((v) => v.key !== key);
  } else {
    const da = vorher.some((v) => v.key === key);
    const neu = {
      key,
      value: String(input['value'] ?? ''),
      ...(typeof input['description'] === 'string' ? { description: input['description'] } : {}),
    };
    nachher = da ? vorher.map((v) => (v.key === key ? { ...v, ...neu } : v)) : [...vorher, neu];
  }
  return variablenAenderungFuerBestandteil(vorher, nachher);
}

/**
 * Throws `409 SYSTEM_APP_PROTECTED` if the tool would rebuild a built-in part. Without
 * built-in parts on the instance (or with protection switched off) it checks nothing.
 */
export async function pruefeWerkzeugGegenBestandteil(
  name: string,
  input: Record<string, unknown>,
  ctx: AgentToolContext
): Promise<void> {
  // A tool missing here counts as building — locked by default.
  const art = WERKZEUG_GEGEN_BESTANDTEIL[name] ?? 'baut';
  if (art === 'liest' || art === 'instanz') return;
  if (art === 'betreiber' && name !== 'set_variable' && name !== 'delete_variable') return;
  if (!(await gibtEsBestandteile())) return;
  for (const appId of await beruehrteApps(input, ctx)) {
    const schluessel = await bestandteilVon(appId);
    if (schluessel === null) continue;
    if (art === 'betreiber') {
      const grund = await variablenGrund(name, appId, input);
      if (grund !== null) throw bestandteilGeschuetzt(appId, schluessel, grund);
      continue;
    }
    throw bestandteilGeschuetzt(appId, schluessel, `the tool ${name} changes its structure`);
  }
}
