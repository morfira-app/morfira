import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The status query to Morfira Core. What relies on it:
 *
 * - **Only** the connection that forwards the identity is queried (`forwardEndUser`) — the
 *   own setup. A foreign provider gets no request.
 * - The query uses the connection's **real** key: whether it carries `act_as` is the very question.
 * - Every failure becomes `unreachable` with a reason — never an exception that drags the whole
 *   commissioning status down with it.
 */

const listLlmConnections = vi.fn();
const buildProviderConfig = vi.fn();
vi.mock('../services/ai/llm-connections.js', () => ({ listLlmConnections, buildProviderConfig }));

const {
  bewerteCoreSetups,
  fetchCorePrivacy,
  fetchCoreSetupStatus,
  findCoreConnection,
  parseCorePrivacy,
  parseCoreStatus,
} = await import('../services/ai/core-status.js');

const CORE = {
  id: 0,
  appId: null,
  name: 'Umgebung (.env)',
  slug: 'env',
  provider: 'openai-compatible',
  config: { baseUrl: 'http://core-backend:8000/v1/', forwardEndUser: true },
  secretRef: 'env:AI_OPENAI_API_KEY',
  isActive: true,
};
const OPENAI = {
  ...CORE,
  name: 'OpenAI',
  slug: 'openai',
  config: { baseUrl: 'https://api.openai.com/v1' },
};

const ANSWER = {
  identity: { subject: 'morfira-apps', scopes: ['api', 'act_as'], act_as: true },
  knowledge: {
    collections: [
      {
        name: 'wissen',
        embedder_plugin: 'litellm_embeddings',
        embedding_dim: 1024,
        semantic: true,
        chunks: 12,
        migration_running: false,
      },
      {
        name: 'demo',
        embedder_plugin: 'hash_embedder',
        embedding_dim: 64,
        semantic: false,
        chunks: 0,
        migration_running: false,
      },
      {
        name: 'weg',
        embedder_plugin: 'entfernt',
        embedding_dim: 8,
        semantic: null,
        chunks: 3,
        migration_running: true,
      },
    ],
  },
};

const jsonResponse = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

beforeEach(() => {
  vi.clearAllMocks();
  listLlmConnections.mockResolvedValue([OPENAI, CORE]);
  buildProviderConfig.mockResolvedValue({
    baseUrl: 'http://core-backend:8000/v1/',
    apiKey: 'kih_geheim',
  });
});

describe('findCoreConnection', () => {
  it('picks the connection that forwards the identity, not the first one', () => {
    expect(findCoreConnection([OPENAI, CORE])?.slug).toBe('env');
    expect(findCoreConnection([OPENAI])).toBeUndefined();
  });
});

describe('parseCoreStatus', () => {
  it('maps the answer and keeps an unloaded embedder as null', () => {
    const parsed = parseCoreStatus(ANSWER)!;
    expect(parsed.identity).toEqual({
      subject: 'morfira-apps',
      scopes: ['api', 'act_as'],
      actAs: true,
    });
    expect(parsed.collections.map((c) => c.semantic)).toEqual([true, false, null]);
    expect(parsed.collections[2]!.migrationRunning).toBe(true);
  });

  it('rejects an answer from something that is not Morfira Core', () => {
    expect(parseCoreStatus({ object: 'list', data: [] })).toBeNull();
    expect(parseCoreStatus(null)).toBeNull();
  });
});

describe('fetchCoreSetupStatus', () => {
  it('asks nothing when the AI does not run through Morfira Core', async () => {
    listLlmConnections.mockResolvedValue([OPENAI]);
    const fetchImpl = vi.fn();
    expect(await fetchCoreSetupStatus(fetchImpl)).toEqual({ kind: 'no-core' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('asks the extension endpoint with the connection’s own key', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(ANSWER));
    const result = await fetchCoreSetupStatus(fetchImpl);
    expect(result.kind).toBe('ok');
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://core-backend:8000/v1/morfira/setup-status');
    expect((init as RequestInit).headers).toEqual({ Authorization: 'Bearer kih_geheim' });
  });

  it('turns an HTTP error, a foreign answer and a network failure into unreachable', async () => {
    expect(await fetchCoreSetupStatus(vi.fn().mockResolvedValue(jsonResponse({}, 404)))).toEqual({
      kind: 'unreachable',
      connection: 'Umgebung (.env)',
      reason: 'HTTP 404',
    });
    expect(
      await fetchCoreSetupStatus(vi.fn().mockResolvedValue(jsonResponse({ foo: 1 })))
    ).toMatchObject({
      kind: 'unreachable',
      reason: 'unexpected answer',
    });
    expect(
      await fetchCoreSetupStatus(vi.fn().mockRejectedValue(new Error('ECONNREFUSED')))
    ).toMatchObject({ kind: 'unreachable', reason: 'ECONNREFUSED' });
  });

  it('reports a connection without base URL instead of guessing one', async () => {
    buildProviderConfig.mockResolvedValue({ apiKey: 'x' });
    expect(await fetchCoreSetupStatus(vi.fn())).toMatchObject({
      kind: 'unreachable',
      reason: 'no base URL',
    });
  });
});

// ── Datenschutz-Lage (Core ADR-052) ─────────────────────────────────────────────────────────────
const PRIVACY = {
  models: [
    {
      name: 'cloud',
      data_location: 'external',
      data_location_source: 'derived',
      pii_action: 'pseudonymize',
      file_action: 'block',
    },
    {
      name: 'offen',
      data_location: 'external',
      data_location_source: 'derived',
      pii_action: 'measure',
      file_action: 'allow',
    },
    {
      name: 'haus',
      data_location: 'local',
      data_location_source: 'set',
      pii_action: 'off',
      file_action: 'allow',
    },
  ],
  setups: [
    { slug: 'wissen-fragen', mode: 'rag', models: ['cloud'], partial: false, guardrail: false },
    { slug: 'rat', mode: 'council', models: ['cloud', 'offen'], partial: false, guardrail: true },
    { slug: 'lokal', mode: 'passthrough', models: ['haus'], partial: false, guardrail: false },
    { slug: 'agent', mode: 'agent', models: ['weg'], partial: true, guardrail: false },
  ],
};

describe('Datenschutz-Lage von Core', () => {
  it('bewertet je Setup: im Haus, geschützt, ungeschützt, unbekannt — und erlaubte Dateien', () => {
    const lage = bewerteCoreSetups(parseCorePrivacy(PRIVACY)!);
    expect(lage.map((s) => [s.slug, s.lage, s.filesAllowed])).toEqual([
      ['wissen-fragen', 'protected', false],
      ['rat', 'unprotected', true],
      ['lokal', 'local', false],
      ['agent', 'unknown', false],
    ]);
    expect(lage[1]!.external).toEqual(['cloud', 'offen']);
  });

  it('schönt keinen unbekannten Wert: Aktion ⇒ off, Dateien ⇒ allow, Einstufung ⇒ extern', () => {
    const p = parseCorePrivacy({
      models: [{ name: 'x', data_location: 'irgendwo', pii_action: 'zauber', file_action: '?' }],
      setups: [{ slug: 's', mode: 'rag', models: ['x'] }],
    })!;
    expect(p.models[0]).toMatchObject({
      dataLocation: 'external',
      piiAction: 'off',
      fileAction: 'allow',
    });
    expect(bewerteCoreSetups(p)[0]).toMatchObject({ lage: 'unprotected', filesAllowed: true });
    expect(parseCorePrivacy(undefined)).toBeNull();
  });

  it('ein älterer Core ohne `privacy` heißt `outdated`, nicht „alles gut“', async () => {
    const alt = vi.fn().mockResolvedValue(jsonResponse(ANSWER));
    expect(await fetchCorePrivacy(alt)).toEqual({
      kind: 'outdated',
      connection: 'Umgebung (.env)',
    });
    const neu = vi.fn().mockResolvedValue(jsonResponse({ ...ANSWER, privacy: PRIVACY }));
    const r = await fetchCorePrivacy(neu);
    expect(r.kind).toBe('ok');
    expect(r.kind === 'ok' && r.setups.map((s) => s.lage)).toEqual([
      'protected',
      'unprotected',
      'local',
      'unknown',
    ]);
  });

  it('ohne Core: keine Anfrage', async () => {
    listLlmConnections.mockResolvedValue([OPENAI]);
    const fetchImpl = vi.fn();
    expect(await fetchCorePrivacy(fetchImpl)).toEqual({ kind: 'no-core' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
