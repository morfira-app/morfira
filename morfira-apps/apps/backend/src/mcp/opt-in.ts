import { pool } from '../db/pool.js';
import { getUserAppRole } from '../middleware/rbac.js';
import type { McpClient } from './client.js';

/**
 * Shared security/result foundation of the Apps MCP tools. The MCP endpoint is gated twice:
 * (1) token (route `APPS_MCP_TOKEN`), (2) **per-app opt-in** — an app releases its tools only when
 * the app variable `AGENT_TOOLS_ENABLED=true` is set. Without opt-in no agent reads/writes in it.
 */

/**
 * Reason for a rejected resolution. `unknown`/`disabled` deliberately reveal nothing beyond the
 * existing data (ADR 0042); `forbidden` is the exception — whoever has a valid token is
 * authenticated and may learn that *this* app is not assigned to them. That is
 * the same difference that HTTP makes between 401 and 403, and without it a
 * misconfigured account in operation could not be told apart from a forgotten approval.
 */
export type OptInReason = 'unknown' | 'disabled' | 'forbidden';

/** Result of the opt-in resolution. */
/** An app as an agent can name it: short name and display name. */
export interface AppNennung {
  slug: string;
  name: string;
}

/**
 * On failure the result names, for a person's agent, the apps in which they have a
 * role and which release the tools (ADR 0563, H10) — otherwise an assistant that is not asked from
 * within an app does not know a single short name. The person learns nothing they
 * do not see anyway.
 */
export type OptInResult =
  | { ok: true; id: number }
  | { ok: false; reason: OptInReason; apps?: AppNennung[] };

/**
 * Uniform MCP tool result (text content, optionally an error). The index signature makes it structurally
 * compatible with the SDK `CallToolResult` (which carries `[x: string]: unknown` + `_meta?`) — so the tool
 * handlers stay type-safe with our slim type and the `registerTool` callback needs no cast.
 */
export interface McpResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
  [key: string]: unknown;
}

export function mcpText(text: string): McpResult {
  return { content: [{ type: 'text', text }] };
}
export function mcpError(text: string): McpResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** Serializes data compactly as JSON text content (the canonical return format of the read tools). */
export function mcpJson(data: unknown): McpResult {
  return mcpText(JSON.stringify(data));
}

/**
 * Resolves an app slug **and** checks the approvals. A single path for all tools
 * (writing and reading), so that none bypasses a gate.
 *
 * Two levels, both necessary:
 * 1. **The app releases MCP tools** (`AGENT_TOOLS_ENABLED=true`) — the decision of the
 *    app manager, unchanged since ADR 0042.
 * 2. **The account may use this app** — the operator's decision (positive list
 *    `mcp_client.app_ids`, mig. 106). An empty `client` skips level 2; with that, the
 *    tools that do not yet pass an account through keep running unchanged.
 */
export async function resolveOptInApp(slug: string, client?: McpClient): Promise<OptInResult> {
  // A former short name (ADR 0269) resolves to the renamed app — otherwise every
  // MCP caller that knows the old name would break.
  let appRow = (await pool.query('SELECT id FROM app.application WHERE slug = $1', [slug]))
    .rows[0] as { id: number } | undefined;
  if (!appRow) {
    appRow = (
      await pool.query(
        `SELECT r.app_id AS id FROM app.application_rename r
          WHERE r.kind = 'slug' AND r.old_name = $1 ORDER BY r.id DESC LIMIT 1`,
        [slug]
      )
    ).rows[0] as { id: number } | undefined;
  }
  if (!appRow) {
    // The display name as a human says it ("Dachdeckerei Lindner (Demo)"), if it is unambiguous
    // (ADR 0563, H10). All checks after it apply unchanged.
    const { rows } = await pool.query(
      'SELECT id FROM app.application WHERE lower(name) = lower($1) LIMIT 2',
      [slug.trim()]
    );
    if (rows.length === 1) appRow = rows[0] as { id: number };
  }
  // On behalf of someone, but nobody named (ADR 0546): no app, whichever. The route already does not let
  // such a call through; here the same boundary stands at the one entrance of every tool.
  if (client?.imAuftrag && !client.person) return { ok: false, reason: 'forbidden' };
  // An account with a positive list learns nothing about apps outside its list — neither whether
  // they exist nor whether they release tools (review MCP S-31). Hence the list before everything else.
  // Empty positive list = all released apps (the usual case, also for the house key).
  if (client && client.appIds.length > 0 && (!appRow || !client.appIds.includes(appRow.id))) {
    return { ok: false, reason: 'forbidden' };
  }
  // A person's agent gets only where the person gets (ADR 0423): without a role in the
  // app no app — and as with the positive list, without revealing whether it exists.
  if (client?.person && (!appRow || (await getUserAppRole(appRow.id, client.person)) === null)) {
    return { ok: false, reason: 'forbidden', apps: await appsDerPerson(client.person) };
  }
  if (!appRow) return { ok: false, reason: 'unknown' };
  const optIn = (
    await pool.query(
      "SELECT value FROM app.application_variable WHERE app_id = $1 AND key = 'AGENT_TOOLS_ENABLED'",
      [appRow.id]
    )
  ).rows[0] as { value?: string } | undefined;
  if (optIn?.value !== 'true') return { ok: false, reason: 'disabled' };
  return { ok: true, id: appRow.id };
}

/** The apps in which the person has a role and which release the tools — with short name and name. */
async function appsDerPerson(person: string): Promise<AppNennung[]> {
  const { rows } = await pool.query(
    `SELECT a.id, a.slug, a.name FROM app.application a
       JOIN app.application_user_role r ON r.app_id = a.id AND r.username = $1
       JOIN app.application_variable v ON v.app_id = a.id AND v.key = 'AGENT_TOOLS_ENABLED'
      WHERE v.value = 'true' ORDER BY a.name`,
    [person]
  );
  const apps: AppNennung[] = [];
  for (const r of rows as Array<{ id: number; slug: string; name: string }>) {
    // The same check as above (including the lock "only instance admins"), not just the row.
    if ((await getUserAppRole(r.id, person)) !== null) apps.push({ slug: r.slug, name: r.name });
  }
  return apps;
}

/** Builds the matching error message for a failed resolution. */
export function optInError(slug: string, reason: OptInReason, apps?: AppNennung[]): McpResult {
  if (reason === 'unknown') return mcpError(`Unknown app: ${slug}`);
  if (reason === 'forbidden' && apps) {
    // A person's agent (ADR 0563, H10): not "not released", but which apps exist.
    const liste = apps.map((a) => `${a.slug} ("${a.name}")`).join(', ');
    return mcpError(
      apps.length > 0
        ? `No app '${slug}' among your apps. Name one of them by its slug: ${liste}.`
        : `No app '${slug}' among your apps — you have a role in no app with tools.`
    );
  }
  if (reason === 'forbidden') {
    // Regardless of whether the app exists — see `resolveOptInApp`.
    return mcpError(`App '${slug}' is not released for this account.`);
  }
  return mcpError(`App '${slug}' does not release MCP tools (AGENT_TOOLS_ENABLED).`);
}
