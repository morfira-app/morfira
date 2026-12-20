import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

const queryMock = vi.fn();
const queryReadOnlyMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: queryReadOnlyMock,
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createChatMessage, createChatStream, createMessage, isAiConfigured } =
  await import('../services/ai/llm-client.js');
const { runAgent } = await import('../services/ai/agent.js');
type LlmScope = import('../services/ai/llm-client.js').LlmScope;
/** The kind is mandatory (ADR 0180); irrelevant for these tests. */
const SCOPE: LlmScope = { kind: 'chat' };
type LlmAgentParams = import('../services/ai/providers/types.js').LlmAgentParams;
type LlmConnectionConfig = import('../services/ai/providers/types.js').LlmConnectionConfig;
type LlmProvider = import('../services/ai/providers/types.js').LlmProvider;

/**
 * G2 acceptance proof: a second LLM provider comes into being solely via `registerLlmProvider(...)`
 * plus a **connection** (migration 108), with no change to the agent/chat core. Since the
 * configuration comes per connection instead of from `process.env`, the test additionally checks that
 * the connection carries its configuration all the way into the driver.
 */
const agentCalls: LlmAgentParams[] = [];
const providerConfigs: LlmConnectionConfig[] = [];
let agentTurnQueue: Array<{
  text: string;
  toolCalls: { id: string; name: string; input: unknown }[];
  raw: unknown;
}> = [];

registerLlmProvider(
  'stub',
  (cfg) => {
    providerConfigs.push(cfg);
    return {
      isConfigured: () => true,
      createAgentMessage: async (params) => {
        agentCalls.push(params);
        return agentTurnQueue.shift() ?? { text: 'done', toolCalls: [], raw: [] };
      },
      createChatMessage: async (params) => ({ text: `stub:${params.messages[0]?.content ?? ''}` }),
    } satisfies LlmProvider;
  },
  { needsBaseUrl: false, canListModels: false }
);

registerLlmProvider(
  'unconfigured',
  () => ({
    isConfigured: () => false,
    createAgentMessage: async () => ({ text: '', toolCalls: [], raw: [] }),
    createChatMessage: async () => ({ text: '' }),
  }),
  { needsBaseUrl: false, canListModels: false }
);

// Provider WITH native streaming — emits the text in chunks via onDelta (token-streaming).
registerLlmProvider(
  'streaming',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async () => ({ text: '', toolCalls: [], raw: [] }),
    createChatMessage: async () => ({ text: 'Hello' }),
    createChatStream: async (_params, onDelta) => {
      onDelta('Hel');
      onDelta('lo');
      return { text: 'Hello' };
    },
  }),
  { needsBaseUrl: false, canListModels: false }
);

const originalProvider = process.env['AI_PROVIDER'];
const originalAnthropicKey = process.env['ANTHROPIC_API_KEY'];

/** What is in `instance_setting` (default model/connection); overridable per test. */
let settings: Record<string, string> = {};
/** The connections of the `llm_connection` table. */
let connections: Array<Record<string, unknown>> = [];
/** Answer to all other queries (e.g., the page list of the agent tool). */
let otherRows: Array<Record<string, unknown>> = [];

function connectionRow(provider: string, extra: Record<string, unknown> = {}) {
  return {
    id: 1,
    app_id: null,
    name: provider,
    slug: provider,
    provider,
    config: {},
    secret_ref: null,
    is_active: true,
    ...extra,
  };
}

beforeEach(() => {
  // Without env configuration there is no implicit `env` connection; the tests choose deliberately.
  delete process.env['AI_PROVIDER'];
  delete process.env['ANTHROPIC_API_KEY'];
  agentCalls.length = 0;
  providerConfigs.length = 0;
  agentTurnQueue = [];
  settings = {};
  connections = [connectionRow('stub')];
  otherRows = [];
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params?: unknown[]) => {
    if (sql.includes('instance_setting')) {
      const value = settings[String(params?.[0] ?? '')];
      return Promise.resolve(
        value ? { rows: [{ value }], rowCount: 1 } : { rows: [], rowCount: 0 }
      );
    }
    if (sql.includes('llm_connection')) {
      const slug = params?.[0];
      const rows =
        typeof slug === 'string' ? connections.filter((c) => c['slug'] === slug) : connections;
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    return Promise.resolve({ rows: otherRows, rowCount: otherRows.length });
  });
  queryReadOnlyMock.mockReset();
});

afterAll(() => {
  if (originalProvider === undefined) delete process.env['AI_PROVIDER'];
  else process.env['AI_PROVIDER'] = originalProvider;
  if (originalAnthropicKey === undefined) delete process.env['ANTHROPIC_API_KEY'];
  else process.env['ANTHROPIC_API_KEY'] = originalAnthropicKey;
});

describe('LLM provider registry (G2)', () => {
  it('dispatches the chat facade to the connection’s provider', async () => {
    expect(await isAiConfigured()).toBe(true);
    const result = await createChatMessage(
      { system: 's', messages: [{ role: 'user', content: 'hallo' }] },
      undefined,
      SCOPE
    );
    expect(result.text).toBe('stub:hallo');
  });

  it('uses the provider createChatStream when present (token-streaming)', async () => {
    connections = [connectionRow('streaming')];
    const deltas: string[] = [];
    const result = await createChatStream(
      { system: 's', messages: [{ role: 'user', content: 'x' }] },
      (d) => deltas.push(d),
      undefined,
      SCOPE
    );
    expect(deltas).toEqual(['Hel', 'lo']); // streamed in chunks, not one block
    expect(result.text).toBe('Hello');
  });

  it('falls back to one delta when the provider has no createChatStream', async () => {
    const deltas: string[] = [];
    const result = await createChatStream(
      { system: 's', messages: [{ role: 'user', content: 'hi' }] },
      (d) => deltas.push(d),
      undefined,
      SCOPE
    );
    expect(deltas).toEqual(['stub:hi']); // whole text in a single delta (fallback)
    expect(result.text).toBe('stub:hi');
  });

  it('injects the instance default model when the caller gives none', async () => {
    settings['ai.default_model'] = 'mistral-local';
    await createMessage(
      { system: 's', tools: [], messages: [{ role: 'user', text: 'x' }] },
      'agent',
      SCOPE
    );
    expect(agentCalls.at(-1)?.model).toBe('mistral-local');
  });

  it('lets an explicit model override the instance default', async () => {
    settings['ai.default_model'] = 'mistral-local';
    await createMessage(
      {
        system: 's',
        tools: [],
        messages: [{ role: 'user', text: 'x' }],
        model: 'gpt-4o',
      },
      'agent',
      SCOPE
    );
    expect(agentCalls.at(-1)?.model).toBe('gpt-4o');
  });

  it('resolves the per-function default model (function key wins over the global default)', async () => {
    // createMessage defaults fnKey='agent' → ai.default_model.agent must win over ai.default_model.
    settings['ai.default_model.agent'] = 'agent-model';
    settings['ai.default_model'] = 'global-model';
    await createMessage(
      { system: 's', tools: [], messages: [{ role: 'user', text: 'x' }] },
      'agent',
      SCOPE
    );
    expect(agentCalls.at(-1)?.model).toBe('agent-model');
  });

  it('lets `meaning` inherit the assistant model before the global default (ADR 0247)', async () => {
    // Spike V2: the global default (often a small model) invented meanings for abbreviations.
    settings['ai.default_model.agent'] = 'agent-model';
    settings['ai.default_model'] = 'global-model';
    await createMessage(
      { system: 's', tools: [], messages: [{ role: 'user', text: 'x' }] },
      'meaning',
      SCOPE
    );
    expect(agentCalls.at(-1)?.model).toBe('agent-model');

    settings['ai.default_model.meaning'] = 'meaning-model';
    await createMessage(
      { system: 's', tools: [], messages: [{ role: 'user', text: 'x' }] },
      'meaning',
      SCOPE
    );
    expect(agentCalls.at(-1)?.model).toBe('meaning-model');
  });

  it('routes a prefixed model reference to that connection and strips the prefix', async () => {
    // `@<slug>/<model>` selects backend AND model in one string (migration 108). The driver sees only
    // the model part, because the prefix is an address of this instance, not a name at the provider.
    connections = [connectionRow('stub', { slug: 'router' })];
    await createMessage(
      {
        system: 's',
        tools: [],
        messages: [{ role: 'user', text: 'x' }],
        model: '@router/anthropic/claude-sonnet-4',
      },
      'agent',
      SCOPE
    );
    expect(agentCalls.at(-1)?.model).toBe('anthropic/claude-sonnet-4');
  });

  it('passes the connection config into the driver factory', async () => {
    connections = [
      connectionRow('stub', {
        config: { baseUrl: 'https://gw.test/v1', defaultModel: 'm', forwardEndUser: true },
      }),
    ];
    await createChatMessage(
      { system: 's', messages: [{ role: 'user', content: 'x' }] },
      undefined,
      SCOPE
    );
    expect(providerConfigs.at(-1)).toMatchObject({
      baseUrl: 'https://gw.test/v1',
      defaultModel: 'm',
      forwardEndUser: true,
    });
  });

  it('runs the full agent tool loop through a stub provider without touching the agent core', async () => {
    otherRows = [{ id: 1, slug: 'home', title: 'Home' }];
    agentTurnQueue = [
      {
        text: '',
        toolCalls: [{ id: 't1', name: 'list_pages', input: {} }],
        raw: [{ providerSpecific: 'opaque-turn' }],
      },
      { text: 'Eine Seite gefunden.', toolCalls: [], raw: [] },
    ];

    const result = await runAgent([{ role: 'user', content: 'list pages' }], {
      appId: 1,
      username: 'admin',
    });

    expect(result.reply).toBe('Eine Seite gefunden.');
    expect(result.toolCalls.map((c) => c.name)).toEqual(['list_pages']);
    // Second call carries the opaque raw turn + the tool result back to the provider.
    const second = agentCalls[1]!;
    expect(second.messages).toContainEqual({
      role: 'assistant',
      raw: [{ providerSpecific: 'opaque-turn' }],
    });
    const toolResultMsg = second.messages.find((m) => 'toolResults' in m);
    expect(
      toolResultMsg && 'toolResults' in toolResultMsg
        ? toolResultMsg.toolResults[0]?.toolUseId
        : undefined
    ).toBe('t1');
  });

  it('returns 503 when no connection is configured at all', async () => {
    connections = [];
    expect(await isAiConfigured()).toBe(false);
    await expect(
      createChatMessage(
        { system: 's', messages: [{ role: 'user', content: 'x' }] },
        undefined,
        SCOPE
      )
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_NOT_CONFIGURED' });
  });

  it('returns 503 when the connection names a driver that is not registered', async () => {
    connections = [connectionRow('does-not-exist')];
    await expect(
      createChatMessage(
        { system: 's', messages: [{ role: 'user', content: 'x' }] },
        undefined,
        SCOPE
      )
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_NOT_CONFIGURED' });
  });

  it('returns 503 when the provider reports itself unconfigured', async () => {
    connections = [connectionRow('unconfigured')];
    await expect(
      createMessage(
        { system: 's', tools: [], messages: [{ role: 'user', text: 'x' }] },
        'agent',
        SCOPE
      )
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_NOT_CONFIGURED' });
  });

  it('rejects a prefixed reference to a connection that does not exist', async () => {
    await expect(
      createChatMessage(
        { system: 's', messages: [{ role: 'user', content: 'x' }], model: '@ghost/m' },
        'chat',
        SCOPE
      )
    ).rejects.toMatchObject({ statusCode: 503, code: 'AI_NOT_CONFIGURED' });
  });
});
