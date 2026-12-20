import { createMessage } from './llm-client.js';
import { isAiBudgetExhausted } from './ai-budget.js';
import { addUsage } from './providers/usage.js';
import type { LlmAgentMessage, LlmToolDef, LlmToolResult, LlmUsage } from './providers/types.js';
import type { RuntimeAgentContext, SkillAgentTool } from './skill-tools.js';

/**
 * Skill-fed runtime agent (agentic low code, stage D / AL8). A tool-calling loop over the
 * provider-neutral LLM facade whose tool set comes **at runtime** from the installed skills
 * (`buildSkillTools`). Unlike the builder agent (`agent.ts`, admin-only, builds pages/skills), this
 * agent orchestrates **installed capabilities** on behalf of the calling user:
 *
 *  - **RBAC pass-through:** the route gates on `editor` (skill macros have side effects); the agent
 *    never extends the user's permissions.
 *  - **Capability pass-through (AL3):** every tool call runs via `runSkillMacro` → the macro handler,
 *    which makes skill-own steps without `skill_grant` fail deterministically.
 *  - **Audit & dry run (R4):** `runSkillMacro` audits every call and can discard the transaction.
 *
 * There is **no** raw write/raw SQL path — the agent can only call the tools of the provided skills.
 */

/** Step budget of a run — also the `budget` statement of its `ai_run` evidence. */
export const RUNTIME_AGENT_MAX_ITERATIONS = 8;
const MAX_ITERATIONS = RUNTIME_AGENT_MAX_ITERATIONS;

export const RUNTIME_AGENT_SYSTEM_PROMPT = `You are the Morfira Skill Agent. You help a user accomplish a task by calling the SKILL TOOLS provided to you — each tool is a capability an administrator installed as a skill.

Rules:
- Act ONLY through the provided tools. You have no other way to read or change anything; there is no raw database or SQL access.
- If no tool fits the request, say so plainly instead of guessing or fabricating a result.
- A tool may return { "status": "error", ... } (e.g. a missing capability or invalid input). Report the failure honestly; do not pretend it succeeded.
- Pass tool arguments as strings. Ask a brief clarifying question if a required argument is ambiguous before calling a tool.
- Keep replies concise and answer in the user's language (German or English).`;

export interface RuntimeAgentResult {
  reply: string;
  toolCalls: Array<{ name: string; input: unknown }>;
  iterations: number;
  /** Accumulated token consumption over all loop turns (absent if the driver reports nothing). */
  usage?: LlmUsage;
  /**
   * `budget_exhausted`: the AI quota blocked in the middle of the run (ADR 0181) — the response names
   * what already ran. `output_limit` (ADR 0496): the last response ended at the output limit.
   */
  stopReason?: 'budget_exhausted' | 'output_limit';
}

export async function runSkillAgent(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  tools: SkillAgentTool[],
  ctx: RuntimeAgentContext
): Promise<RuntimeAgentResult> {
  const toolDefs: LlmToolDef[] = tools.map((t) => t.definition);
  const toolByName = new Map(tools.map((t) => [t.definition.name, t]));
  const convo: LlmAgentMessage[] = messages.map((m) => ({ role: m.role, text: m.content }));
  const toolCalls: Array<{ name: string; input: unknown }> = [];
  let usage: LlmUsage | undefined;

  for (let i = 0; i < MAX_ITERATIONS; i++) {
    let turn: Awaited<ReturnType<typeof createMessage>>;
    try {
      turn = await createMessage(
        { system: RUNTIME_AGENT_SYSTEM_PROMPT, tools: toolDefs, messages: convo },
        'agent',
        ctx.appId != null ? { appId: ctx.appId, kind: 'skill' } : { kind: 'skill' }
      );
    } catch (err) {
      // As with the build agent (ADR 0181): if the quota blocks after the first step, skill macros
      // may already have taken effect — the run ends with them instead of a 429 that would conceal
      // them. Before the first step the block itself is the answer.
      if (i > 0 && isAiBudgetExhausted(err)) {
        const gelaufen = toolCalls.map((c) => c.name).join(', ');
        return {
          reply: `${err.message}${gelaufen ? ` (Tools already run: ${gelaufen}.)` : ''}`,
          toolCalls,
          iterations: i,
          stopReason: 'budget_exhausted',
          ...(usage ? { usage } : {}),
        };
      }
      throw err;
    }
    convo.push({ role: 'assistant', raw: turn.raw });
    usage = addUsage(usage, turn.usage);

    if (turn.toolCalls.length === 0) {
      return {
        // Cut off never silently (ADR 0496) — the server's sentence says so under the response.
        reply: turn.truncated
          ? `${turn.text}\n\n(The answer reached the model's output limit and is incomplete.)`
          : turn.text,
        toolCalls,
        iterations: i + 1,
        ...(turn.truncated ? { stopReason: 'output_limit' as const } : {}),
        ...(usage ? { usage } : {}),
      };
    }

    const toolResults: LlmToolResult[] = [];
    for (const call of turn.toolCalls) {
      toolCalls.push({ name: call.name, input: call.input });
      const tool = toolByName.get(call.name);
      try {
        if (!tool) throw new Error(`Unknown tool '${call.name}'`);
        const out = await tool.handler(call.input as Record<string, unknown>, ctx);
        toolResults.push({ toolUseId: call.id, content: out });
      } catch (err) {
        toolResults.push({
          toolUseId: call.id,
          content: `Error: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        });
      }
    }
    convo.push({ role: 'user', toolResults });
  }

  return {
    reply: 'Reached the maximum number of steps without finishing.',
    toolCalls,
    iterations: MAX_ITERATIONS,
    ...(usage ? { usage } : {}),
  };
}
