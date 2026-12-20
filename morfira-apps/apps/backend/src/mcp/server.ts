import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod4';

import { writeRecord } from '../services/records/record-store.js';
import { registerActionTools } from './action-tools.js';
import { bauAnleitung, registerBuildTools } from './build-tools.js';
import { auditMcpCall } from './audit.js';
import { hasScope, SCOPE_RECORDS_WRITE, type McpClient } from './client.js';
import { registerHelpTool } from './help-tool.js';
import { resolveOptInApp, optInError, mcpText } from './opt-in.js';
import { registerReadTools } from './read-tools.js';
import { registerReminderTool } from './reminder-tool.js';
import { registerRoutineTool } from './routine-tool.js';
import { registerChoiceTool } from './choice-tool.js';
import { registerViewTools } from './view-tools.js';

/**
 * Apps as a **tool for Core's agents** (interlocking P6, bidirectionality): Core = brain, Apps = hands.
 * One **writing** curated tool (`apps_create_record`) plus the **read-only** N2 bridge
 * (`registerReadTools`: query collections/SQL/HTTP connectors) and the building-block docs
 * (`registerHelpTool`, ADR 0060 — platform docs, hence without app opt-in). Core's agent discovers
 * all tools automatically via `tools/list`.
 *
 * Security boundaries, twofold: (1) the MCP endpoint is **token-gated** (route), (2) an app must release MCP tools
 * **per app** (`AGENT_TOOLS_ENABLED=true`, checked via `resolveOptInApp`) — without opt-in no access.
 */
export function buildAppsMcpServer(client: McpClient): McpServer {
  // An agent with build approval gets the build knowledge on connecting (ADR 0428, G7).
  const server = new McpServer(
    { name: 'morfira', version: '1.0.0' },
    client.bauen ? { instructions: bauAnleitung() } : undefined
  );

  // **The writing tool is registered only if the account may use it at all.**
  // Not merely rejected at runtime: what is in `tools/list` is a promise to the caller.
  // Offering a tool and then rejecting every call tempts the agent to try it
  // again and again — and incidentally reveals a capability that this account
  // does not have. Foreign accounts never carry `records:write`; the
  // suite-internal house key carries it, so that path P6 stays unchanged.
  if (hasScope(client, SCOPE_RECORDS_WRITE)) {
    server.registerTool(
      'apps_create_record',
      {
        description:
          'Creates a record in a Morfira app. The target app must have released MCP tools through the ' +
          'variable AGENT_TOOLS_ENABLED=true.',
        inputSchema: {
          app: z.string().describe('slug of the target app'),
          collection: z.string().describe('collection/table name'),
          data: z.record(z.string(), z.unknown()).describe('field values of the new record'),
        },
      },
      async ({ app, collection, data }) => {
        const r = await resolveOptInApp(app, client);
        if (!r.ok) return optInError(app, r.reason, r.apps);
        const started = Date.now();
        const rec = await writeRecord(
          r.id,
          collection,
          undefined,
          data as Record<string, unknown>,
          `mcp:${client.name}`
        );
        await auditMcpCall(client, {
          tool: 'apps_create_record',
          action: 'mcp_write',
          appId: r.id,
          object: `${collection}/${rec.recordKey}`,
          rows: 1,
          ms: Date.now() - started,
        });
        return mcpText(`Record ${rec.recordKey} created in ${app}/${collection}.`);
      }
    );
  }

  registerReadTools(server, client);
  // Released views with the person's context — only for personal accounts (ADR 0423).
  registerViewTools(server, client);
  // The pages' actions (ADR 0254) — registered only if the account carries `actions:invoke` and
  // names its apps explicitly; for the same reason as above.
  registerActionTools(server, client);
  // Reminders to the person themselves (ADR 0571) — only on behalf of their assistant.
  registerReminderTool(server, client);
  // Propose routines (ADR 0572) — only on behalf of someone; only the person can switch them on.
  registerRoutineTool(server, client);
  // Follow-up questions with fixed answers (ADR 0580) — only on behalf of someone.
  registerChoiceTool(server, client);
  // Building from outside (ADR 0427) — only for an admin's agent with build approval.
  registerBuildTools(server, client);
  registerHelpTool(server);

  return server;
}
