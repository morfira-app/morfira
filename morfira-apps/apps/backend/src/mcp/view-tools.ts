import { merkeSpur } from '../services/heute/lauf-spur.js';
import { heutigerKalendertag, type ReadToolOptions } from './read-tools.js';
import {
  istRelativesDatum,
  loeseRelativesDatum,
  RELATIVE_DATEN_HINWEIS,
} from '../services/records/relative-daten.js';
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod4';

import { buildSystemContextTree } from '../services/context.js';
import {
  QUERY_VIEW_OPERATORS,
  queryView,
  type QueryViewArgs,
} from '../services/assistant/query-view.js';
import { listReleasedViews } from '../services/assistant/view-registry.js';
import { knowledgeConfig, searchKnowledge } from '../services/assistant/knowledge-search.js';
import { runWithEndUser } from '../services/ai/end-user-context.js';
import { applyAppVariables } from '../services/app-variables.js';
import { auditMcpCall } from './audit.js';
import type { McpClient } from './client.js';
import { mcpError, mcpJson, optInError, resolveOptInApp, type McpResult } from './opt-in.js';
import { sichtDerPerson } from './person.js';

/**
 * **Released views for a person's agent** (ADR 0423, E15): the same views,
 * the same query as for this person's user assistant (ADR 0099/0100) — one more caller,
 * not a second path. The data source runs with the person's context; a filter on `${user.*}`
 * thus returns only their rows. That is why this is the way to tables that `apps_query_records`
 * refuses the agent.
 *
 * Registered only for personal accounts: a project's account has no person with whose
 * context a view would run.
 */

async function personKontext(
  appSlug: string,
  client: McpClient
): Promise<{ ok: true; appId: number; person: string } | { ok: false; result: McpResult }> {
  const r = await resolveOptInApp(appSlug, client);
  if (!r.ok) return { ok: false, result: optInError(appSlug, r.reason, r.apps) };
  if (!client.person) return { ok: false, result: mcpError('Only for personal accounts.') };
  return { ok: true, appId: r.id, person: client.person };
}

export async function listViewsTool(input: { app: string }, client: McpClient): Promise<McpResult> {
  const k = await personKontext(input.app, client);
  if (!k.ok) return k.result;
  const started = Date.now();
  const views = await listReleasedViews(k.appId, await sichtDerPerson(k.appId, k.person));
  await auditMcpCall(client, {
    tool: 'apps_list_views',
    appId: k.appId,
    object: input.app,
    rows: views.length,
    ms: Date.now() - started,
  });
  return mcpJson({ views });
}

export async function queryViewTool(
  input: { app: string } & QueryViewArgs,
  client: McpClient,
  toolOptions: ReadToolOptions = {}
): Promise<McpResult> {
  const k = await personKontext(input.app, client);
  if (!k.ok) return k.result;
  const args: QueryViewArgs = { ...input };
  delete (args as Partial<typeof input>).app;
  // Relative date values (ADR 0572, W11) — resolved anew on every call. A view's fields
  // carry no type here; the expression itself is unambiguous enough.
  if (args.filters) {
    const heute = toolOptions.today ?? (await heutigerKalendertag());
    args.filters = args.filters.map((f) => ({
      ...f,
      ...(istRelativesDatum(f.value) ? { value: loeseRelativesDatum(f.value, heute) } : {}),
      ...(Array.isArray(f.values)
        ? {
            values: (f.values as unknown[]).map((v) =>
              istRelativesDatum(v) ? loeseRelativesDatum(v, heute) : v
            ),
          }
        : {}),
    }));
  }
  const started = Date.now();
  try {
    const context = buildSystemContextTree({ appId: k.appId, username: k.person, isAdmin: false });
    // App variables, app-defined roles (`${user.APP_ROLES}`) and the person record (`${user.RECORD}`)
    // as in their session (B8, ADR 0425) — without them a view that filters by them would deliver
    // the agent less than the person.
    await applyAppVariables(context, k.appId);
    const result = await queryView(k.appId, args, context, await sichtDerPerson(k.appId, k.person));
    await auditMcpCall(client, {
      tool: 'apps_query_view',
      appId: k.appId,
      object: result.view,
      rows: result.rows.length,
      ms: Date.now() - started,
      truncated: result.truncated,
    });
    // The run's trace (ADR 0572) — the arguments as the model wrote them.
    await merkeSpur(client, 'apps_query_view', input as unknown as Record<string, unknown>, {
      total: result.total,
      rows: result.rows,
    });
    return mcpJson(result);
  } catch (err) {
    // As with the assistant: a speaking error from which the agent can correct itself.
    return mcpError(err instanceof Error ? err.message : 'View not readable');
  }
}

/**
 * The company's knowledge for a person's agent (ADR 0425, finding B7): the same search as for the
 * user assistant (ADR 0159) — via the app's Knowledge connector, with the person's identity.
 * Core answers the permission question (fail closed, ADR-018); Apps only passes on who is asking.
 * E19 (a) had presupposed exactly this path — until here it did not exist over MCP.
 */
export async function searchKnowledgeTool(
  input: { app: string; query: string; limit?: number },
  client: McpClient
): Promise<McpResult> {
  const k = await personKontext(input.app, client);
  if (!k.ok) return k.result;
  const context = buildSystemContextTree({ appId: k.appId, username: k.person, isAdmin: false });
  await applyAppVariables(context, k.appId);
  if (!knowledgeConfig(context)) {
    return mcpError(`The app '${input.app}' has no knowledge search set up.`);
  }
  const started = Date.now();
  try {
    const person = k.person;
    const ergebnis = await runWithEndUser({ username: person, groups: [] }, () =>
      searchKnowledge(k.appId, context, input.query, input.limit)
    );
    // The question does not go into the log — it is the person's text (ADR 0102), only the metrics.
    await auditMcpCall(client, {
      tool: 'apps_search_knowledge',
      appId: k.appId,
      object: input.app,
      rows: ergebnis.hits.length,
      ms: Date.now() - started,
      truncated: ergebnis.truncated,
    });
    return mcpJson(ergebnis);
  } catch (err) {
    return mcpError(err instanceof Error ? err.message : 'Knowledge search failed');
  }
}

export function registerViewTools(server: McpServer, client: McpClient): void {
  // An account on behalf of someone shows the tools even while nobody is named (ADR 0546): Core
  // discovers them that way on connecting. The route lets them be called only with a person.
  if (!client.person && !client.imAuftrag) return;
  server.registerTool(
    'apps_list_views',
    {
      annotations: { readOnlyHint: true },
      // ADR 0567 / Core ADR-105: a catalog with texts from the managers, no data — its result
      // does not taint the run in Core. Core believes that only the server on behalf of someone (Morfira).
      _meta: { 'morfira/katalog': true },
      description:
        'Lists the released views of an app that your person may see — with purpose, queryable fields and required inputs.',
      inputSchema: { app: z.string().describe('slug of the target app') },
    },
    async ({ app }) => listViewsTool({ app }, client)
  );
  server.registerTool(
    'apps_query_view',
    {
      annotations: { readOnlyHint: true },
      description:
        "Reads a released view with your person's permissions. Filters, sorting and metrics only on the view's queryable fields. " +
        RELATIVE_DATEN_HINWEIS,
      inputSchema: {
        app: z.string().describe('slug of the target app'),
        view: z.string().describe('key of the view from apps_list_views'),
        filters: z
          .array(
            z.object({
              field: z.string(),
              op: z.enum(QUERY_VIEW_OPERATORS as [string, ...string[]]).optional(),
              value: z.string().optional(),
              values: z.array(z.string()).optional(),
            })
          )
          .optional()
          .describe('filters per field; all must match'),
        sort: z.object({ field: z.string(), dir: z.enum(['asc', 'desc']).optional() }).optional(),
        aggregates: z
          .array(
            z.object({
              field: z.string().optional(),
              kind: z.enum(['count', 'sum', 'avg', 'min', 'max']),
              formel: z
                .string()
                .optional()
                .describe(
                  'formula over fields instead of one field, e.g. betrag * (1 + ust / 100)'
                ),
              name: z.string().optional().describe('name of the formula metric (key name:kind)'),
            })
          )
          .optional()
          .describe(
            "metrics over the whole filtered set — over one field or a formula over the view's fields; " +
              '{ kind: "count" } without a field counts the rows (key *:count)'
          ),
        groupBy: z
          .object({ field: z.string(), bucket: z.enum(['month', 'quarter', 'year']).optional() })
          .optional()
          .describe(
            'group by a field: count and metrics per group, at most 50 groups (groups, groupCount)'
          ),
        params: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('required inputs of the view (see apps_list_views)'),
        limit: z.number().int().positive().optional(),
      },
    },
    async (args) => queryViewTool(args as { app: string } & QueryViewArgs, client)
  );
  server.registerTool(
    'apps_search_knowledge',
    {
      annotations: { readOnlyHint: true },
      description:
        "Searches the company's knowledge (notes in Morfira Core) assigned to an app — with your person's permissions. Returns titles and excerpts. Only in apps with a knowledge search set up.",
      inputSchema: {
        app: z.string().describe('slug of the target app'),
        query: z.string().describe('search terms or the question'),
        limit: z.number().int().positive().max(5).optional(),
      },
    },
    async ({ app, query, limit }) =>
      searchKnowledgeTool({ app, query, ...(limit !== undefined ? { limit } : {}) }, client)
  );
}
