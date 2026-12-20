import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { runSkillAgent } = await import('../services/ai/runtime-agent.js');
type LlmProvider = import('../services/ai/providers/types.js').LlmProvider;
type SkillAgentTool = import('../services/ai/skill-tools.js').SkillAgentTool;
type RuntimeAgentContext = import('../services/ai/skill-tools.js').RuntimeAgentContext;

/**
 * AL8: the skill-fed runtime agent calls skill tools through the provider-neutral facade.
 * A stub provider drives the loop deterministically; the tools are fakes (capability/audit
 * enforcement lives in runSkillMacro and is tested there).
 */
let turnQueue: Array<{
  text: string;
  toolCalls: { id: string; name: string; input: unknown }[];
  raw: unknown;
}> = [];
registerLlmProvider(
  'stub',
  () =>
    ({
      isConfigured: () => true,
      createAgentMessage: async () => turnQueue.shift() ?? { text: 'done', toolCalls: [], raw: [] },
      createChatMessage: async () => ({ text: '' }),
    }) satisfies LlmProvider,
  { needsBaseUrl: false, canListModels: false }
);

const originalProvider = process.env['AI_PROVIDER'];
beforeEach(() => {
  // Since migration 108 the facade chooses its backend via a connection from the database.
  delete process.env['AI_PROVIDER'];
  turnQueue = [];
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string) =>
    sql.includes('llm_connection')
      ? Promise.resolve({
          rows: [
            {
              id: 1,
              app_id: null,
              name: 'stub',
              slug: 'stub',
              provider: 'stub',
              config: {},
              secret_ref: null,
              is_active: true,
            },
          ],
          rowCount: 1,
        })
      : Promise.resolve({ rows: [], rowCount: 0 })
  );
});
afterAll(() => {
  if (originalProvider === undefined) delete process.env['AI_PROVIDER'];
  else process.env['AI_PROVIDER'] = originalProvider;
});

const ctx: RuntimeAgentContext = {
  appId: 1,
  username: 'editor',
  isAdmin: false,
  context: {} as ContextTree,
  dryRun: false,
};

function fakeTool(name: string, handler: SkillAgentTool['handler']): SkillAgentTool {
  return {
    definition: {
      name,
      description: `d ${name}`,
      input_schema: { type: 'object', properties: {} },
    },
    skillKey: 'k',
    macroType: name,
    handler,
  };
}

describe('runSkillAgent (AL8)', () => {
  it('calls a requested skill tool with the runtime context and feeds the result back', async () => {
    const calls: RuntimeAgentContext[] = [];
    const tool = fakeTool('geocode_address', async (input, c) => {
      calls.push(c);
      return JSON.stringify({ status: 'success', echo: input });
    });
    turnQueue = [
      {
        text: '',
        toolCalls: [{ id: 't1', name: 'geocode_address', input: { address: 'Berlin' } }],
        raw: [],
      },
      { text: 'Fertig.', toolCalls: [], raw: [] },
    ];

    const result = await runSkillAgent([{ role: 'user', content: 'geocode Berlin' }], [tool], ctx);

    expect(result.reply).toBe('Fertig.');
    expect(result.toolCalls.map((c) => c.name)).toEqual(['geocode_address']);
    expect(calls[0]).toBe(ctx); // the runtime context (incl. dryRun) reaches the tool handler
  });

  it('reports an unknown tool as an error result without crashing the loop', async () => {
    turnQueue = [
      { text: '', toolCalls: [{ id: 't1', name: 'does_not_exist', input: {} }], raw: [] },
      { text: 'Kein passendes Tool.', toolCalls: [], raw: [] },
    ];
    const result = await runSkillAgent([{ role: 'user', content: 'x' }], [], ctx);
    expect(result.reply).toBe('Kein passendes Tool.');
    expect(result.toolCalls).toHaveLength(1);
  });

  it('surfaces a tool handler failure (e.g. missing capability) as an error, not a throw', async () => {
    const tool = fakeTool('blocked', async () => {
      throw new Error("skill step lacks capability 'data:write:customers'");
    });
    turnQueue = [
      { text: '', toolCalls: [{ id: 't1', name: 'blocked', input: {} }], raw: [] },
      { text: 'Das ging nicht.', toolCalls: [], raw: [] },
    ];
    const result = await runSkillAgent([{ role: 'user', content: 'x' }], [tool], ctx);
    expect(result.reply).toBe('Das ging nicht.');
  });

  it('stops after the iteration cap if the model keeps calling tools', async () => {
    const tool = fakeTool('loop', async () => JSON.stringify({ status: 'success' }));
    turnQueue = Array.from({ length: 20 }, () => ({
      text: '',
      toolCalls: [{ id: 't', name: 'loop', input: {} }],
      raw: [],
    }));
    const result = await runSkillAgent([{ role: 'user', content: 'x' }], [tool], ctx);
    expect(result.iterations).toBe(8);
    expect(result.reply).toMatch(/maximum number of steps/);
  });
});
