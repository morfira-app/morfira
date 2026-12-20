import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const {
  ENV_CONNECTION_SLUG,
  buildProviderConfig,
  envConnection,
  formatModelRef,
  listLlmConnections,
  parseModelRef,
  resolveLlm,
} = await import('../services/ai/llm-connections.js');
const { runWithEndUser } = await import('../services/ai/end-user-context.js');

/**
 * LLM-Verbindungen (Mig. 108, ADR 0065): mehrere Sprachmodell-Backends nebeneinander, konfiguriert
 * as data instead of through the process environment. The proof follows the questions on which a
 * setup tends to fail in practice: which connection does this model name mean? Does the key arrive?
 * And does anything go out that should not go out?
 */

const ENV_KEYS = [
  'AI_PROVIDER',
  'AI_OPENAI_BASE_URL',
  'AI_OPENAI_API_KEY',
  'AI_MODEL',
  'ANTHROPIC_API_KEY',
] as const;
const savedEnv: Record<string, string | undefined> = {};

/** One row from `app.llm_connection`. */
function row(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    app_id: null,
    name: 'OpenRouter',
    slug: 'openrouter',
    provider: 'openai-compatible',
    config: { baseUrl: 'https://openrouter.ai/api/v1' },
    secret_ref: null,
    is_active: true,
    ...over,
  };
}

let connections: Array<Record<string, unknown>> = [];
let settings: Record<string, string> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  connections = [];
  settings = {};
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params?: unknown[]) => {
    if (sql.includes('instance_setting')) {
      const v = settings[String(params?.[0] ?? '')];
      return Promise.resolve(v ? { rows: [{ value: v }], rowCount: 1 } : { rows: [], rowCount: 0 });
    }
    if (sql.includes('llm_connection')) {
      const slug = params?.[0];
      const rows =
        typeof slug === 'string' ? connections.filter((c) => c['slug'] === slug) : connections;
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  fetchMock.mockReset();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('parseModelRef', () => {
  it('splits a prefixed reference into connection and model', () => {
    // The model name may itself contain slashes (OpenRouter); only the first segment after the `@` is
    // the connection.
    expect(parseModelRef('@openrouter/anthropic/claude-sonnet-4')).toEqual({
      slug: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
    });
  });

  it('treats a reference without @ as a plain model name', () => {
    expect(parseModelRef('claude-opus-4-8')).toEqual({ model: 'claude-opus-4-8' });
  });

  it('does not mistake a model name containing a colon for a connection', () => {
    // Ollama names such as `llama3:8b` contain a colon; without the leading `@` that is clearly a model
    // and not a connection reference.
    expect(parseModelRef('llama3:8b')).toEqual({ model: 'llama3:8b' });
  });

  it('round-trips through formatModelRef', () => {
    const ref = formatModelRef('openrouter', 'anthropic/claude-sonnet-4');
    expect(parseModelRef(ref)).toEqual({
      slug: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
    });
  });
});

describe('envConnection (Bestandsschutz)', () => {
  it('derives an implicit connection from the environment so existing deployments keep working', () => {
    process.env['AI_PROVIDER'] = 'openai-compatible';
    process.env['AI_OPENAI_BASE_URL'] = 'http://core:8000/v1';
    process.env['AI_MODEL'] = 'local-mistral';
    const conn = envConnection();
    expect(conn).toMatchObject({
      slug: ENV_CONNECTION_SLUG,
      provider: 'openai-compatible',
      config: { baseUrl: 'http://core:8000/v1', defaultModel: 'local-mistral' },
    });
    // The env connection historically pointed at Core, where the identity is needed (ADR-018).
    expect(conn?.config['forwardEndUser']).toBe(true);
  });

  it('is absent when the environment carries no AI configuration', () => {
    expect(envConnection()).toBeNull();
  });
});

describe('resolveLlm (Verbindungswahl)', () => {
  it('follows an explicit @slug prefix even when another connection is the default', async () => {
    connections = [row(), row({ id: 2, slug: 'core', name: 'Core' })];
    settings['ai.default_connection'] = 'core';
    const { connection, model } = await resolveLlm('@openrouter/openai/gpt-4o');
    expect(connection.slug).toBe('openrouter');
    expect(model).toBe('openai/gpt-4o');
  });

  it('übergeht den Rest einer Standardverbindung je App — die gibt es seit ADR 0470 nicht mehr', async () => {
    connections = [row(), row({ id: 2, slug: 'core', name: 'Core' })];
    settings['ai.default_connection'] = 'openrouter';
    settings['ai.default_connection.app.7'] = 'core';
    const { connection } = await resolveLlm(undefined, 7);
    expect(connection.slug).toBe('openrouter');
  });

  it('rejects an inactive connection instead of silently using another one', async () => {
    connections = [row({ is_active: false })];
    await expect(resolveLlm('@openrouter/x')).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_NOT_CONFIGURED',
    });
  });

  it('reports 503 when nothing is configured at all', async () => {
    await expect(resolveLlm(undefined)).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_NOT_CONFIGURED',
    });
  });

  it('shows an app both its own and the global connections', async () => {
    connections = [row(), row({ id: 2, slug: 'team', name: 'Team', app_id: 7 })];
    const visible = await listLlmConnections(7);
    expect(visible.map((c) => c.slug).sort()).toEqual(['openrouter', 'team']);
  });
});

describe('OpenRouter über den openai-compatible-Treiber', () => {
  /** An OpenRouter connection, as the UI template creates it. */
  const openRouter = row({
    config: {
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'anthropic/claude-sonnet-4',
      headers: { 'HTTP-Referer': 'https://morfira.local', 'X-Title': 'Morfira' },
    },
    secret_ref: 'env:APP_SECRET_OPENROUTER_TEST_KEY',
  });

  beforeEach(() => {
    process.env['APP_SECRET_OPENROUTER_TEST_KEY'] = 'sk-or-test';
    connections = [openRouter];
  });
  afterEach(() => delete process.env['APP_SECRET_OPENROUTER_TEST_KEY']);

  it('resolves the API key from the secrets seam into the driver config', async () => {
    // Only the reference is stored; the plain text comes into existence at call time (coding rule 15e).
    const cfg = await buildProviderConfig({
      id: 1,
      appId: null,
      name: 'OpenRouter',
      slug: 'openrouter',
      provider: 'openai-compatible',
      config: openRouter.config as Record<string, unknown>,
      secretRef: 'env:APP_SECRET_OPENROUTER_TEST_KEY',
      isActive: true,
    });
    expect(cfg.apiKey).toBe('sk-or-test');
    expect(cfg.baseUrl).toBe('https://openrouter.ai/api/v1');
  });

  it('turns the configured timeout in seconds into the milliseconds the driver expects', async () => {
    // Two names for the same thing: `timeoutSeconds` is the configuration (the unit an operator thinks
    // in), `timeoutMs` is what the driver expects. Without this conversion a configured timeout would
    // have no effect, and that is exactly what anyone running a slow local model or a multi-voice
    // procedure (AI council) relies on.
    const cfg = await buildProviderConfig({
      id: 1,
      appId: null,
      name: 'Lokal',
      slug: 'lokal',
      provider: 'openai-compatible',
      config: { baseUrl: 'http://localhost:11434/v1', timeoutSeconds: 600 },
      secretRef: null,
      isActive: true,
    });
    expect(cfg.timeoutMs).toBe(600_000);
  });

  it('leaves the timeout unset when none is configured, so the driver keeps its default', async () => {
    const cfg = await buildProviderConfig({
      id: 1,
      appId: null,
      name: 'Lokal',
      slug: 'lokal',
      provider: 'openai-compatible',
      config: { baseUrl: 'http://localhost:11434/v1' },
      secretRef: null,
      isActive: true,
    });
    expect(cfg.timeoutMs).toBeUndefined();
  });

  it('sends the bearer key and the recommended headers to OpenRouter', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { role: 'assistant', content: 'pong' } }] }),
      text: async () => '',
    });
    const { provider, model } = await resolveLlm('@openrouter/anthropic/claude-sonnet-4');
    const out = await provider.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'ping' }],
      ...(model ? { model } : {}),
    });

    expect(out.text).toBe('pong');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer sk-or-test');
    expect(headers['HTTP-Referer']).toBe('https://morfira.local');
    // The prefix is an address of this instance; at the provider the model has no `@slug/`.
    expect(JSON.parse((init as RequestInit).body as string).model).toBe(
      'anthropic/claude-sonnet-4'
    );
  });

  it('does NOT leak the signed-in user to a third-party provider', async () => {
    // `forwardEndUser` is meant for Core (its knowledge ACL needs the identity, ADR-018). With a third-
    // party provider the login name would be a gratuitous disclosure, so it stays here.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }),
      text: async () => '',
    });
    const { provider } = await resolveLlm('@openrouter/x');
    await runWithEndUser({ username: 'anna', groups: ['finance'] }, () =>
      provider.createChatMessage({ system: 's', messages: [{ role: 'user', content: 'x' }] })
    );
    const headers = (fetchMock.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
    expect(headers['X-End-User']).toBeUndefined();
    expect(headers['X-End-User-Groups']).toBeUndefined();
  });

  it('does forward the user when the connection opts in (Morfira Core)', async () => {
    connections = [
      row({
        slug: 'core',
        config: { baseUrl: 'http://core:8000/v1', forwardEndUser: true },
        secret_ref: null,
      }),
    ];
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }),
      text: async () => '',
    });
    const { provider } = await resolveLlm('@core/x');
    await runWithEndUser({ username: 'anna', groups: ['finance'], language: 'de' }, () =>
      provider.createChatMessage({ system: 's', messages: [{ role: 'user', content: 'x' }] })
    );
    const headers = (fetchMock.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
    expect(headers['X-End-User']).toBe('anna');
    expect(headers['X-End-User-Groups']).toBe('finance');
    // The LLM gateway of Core answers in the person's language (AP9, Core ADR-112).
    expect(headers['X-End-User-Language']).toBe('de');
  });

  it('lists OpenRouter models even though its /models has no owned_by field', async () => {
    // Core's gateway distinguishes models and setups by `owned_by`; OpenRouter does not know the field.
    // Without the tolerance the model list there would be empty or sorted wrongly.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        data: [{ id: 'anthropic/claude-sonnet-4' }, { id: 'openai/gpt-4o' }],
      }),
      text: async () => '',
    });
    const { provider } = await resolveLlm('@openrouter/x');
    const models = await provider.listModels!();
    expect(models).toEqual([
      { id: 'anthropic/claude-sonnet-4', kind: 'model' },
      { id: 'openai/gpt-4o', kind: 'model' },
    ]);
  });
});
