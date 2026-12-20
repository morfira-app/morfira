import { currentCostBearer } from '../ai/cost-bearer.js';

/**
 * **Origin of an automation** (ADR 0448 § 3): who last created or changed it as an agent
 * (`agent_stand`) and who switched it on (`eingeschaltet`) — on workflow and action (migration 266).
 * A run that such an automation starts without a human carries both into the call log and thus onto
 * the "Oversight" page.
 *
 * Why separate fields and not the audit: the audit may be shortened under the operator's retention
 * rule, has no per-object index, and saving in the editor wrote nothing there. The values themselves
 * come from what the project already keeps — the kind of the executor and the principal from the
 * proof (ADR 0420) and from the build run (ADR 0424/0427).
 */

/** What is on workflow and action when an agent last created or changed them. */
export interface AgentStand {
  /** `bau-assistent` · `mcp` — the kind of the executor (ADR 0420). */
  ausfuehrend: string;
  /** Who exactly: `mcp:<access>#<id>` or the login name whose build assistant built it. */
  agent: string;
  werkzeug: string;
  /** The build run (`ai_run`) — build assistant or build session via MCP (ADR 0424/0427). */
  aiRunId: number | null;
  verantwortlich: string | null;
  am: string;
}

/** Who switched it on: a human in Administration, an agent (without external effect) or a human via code. */
export interface Eingeschaltet {
  von: string;
  am: string;
  art: 'mensch' | 'agent' | 'bestaetigt';
}

/** An agent's state from the tool's context — never stated by the agent itself. */
export function agentStand(
  werkzeug: string,
  aiRunId: number | null | undefined,
  username: string
): AgentStand {
  const t = currentCostBearer();
  const ausfuehrend = t?.ausfuehrend ?? 'bau-assistent';
  return {
    ausfuehrend,
    agent: ausfuehrend === 'mcp' ? (t?.bearer ?? 'mcp') : username,
    werkzeug,
    aiRunId: aiRunId ?? null,
    verantwortlich: t?.verantwortlich ?? username,
    am: new Date().toISOString(),
  };
}

export function eingeschaltet(von: string, art: Eingeschaltet['art']): Eingeschaltet {
  return { von, art, am: new Date().toISOString() };
}
