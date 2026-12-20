import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Guard for ADR 0463: **AI costs without double counting**.
 *
 *  - The Core reports `usage.cost` with `currency` (Core ADR-071) — the counting point books it as
 *    `provider` in **its** currency; OpenRouter without `currency` stays US dollars.
 *  - Every own deployment (Core connection or in-house) gets `X-Morfira-Usage: apps` — the Core then
 *    counts the call as Morfira's and does not hand it out on pickup. A third-party provider never
 *    gets the header.
 *  - The pickup: without a Core nothing (no retrieval, no error), unreachable / older → a status
 *    instead of an exception, picked-up rows with `ON CONFLICT DO NOTHING`, kind `core`, costs as
 *    `provider` (without a price `none`), bookings with origin `apps` are discarded.
 *
 * The queries themselves (marker, idempotence, sum, quota) are checked by `ki-kosten-core-pg.test.ts`
 * against a real database.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const listLlmConnections = vi.fn();
const buildProviderConfig = vi.fn();
vi.mock('../services/ai/llm-connections.js', () => ({ listLlmConnections, buildProviderConfig }));

const { createOpenAiCompatibleProvider, MORFIRA_USAGE_HEADER } =
  await import('../services/ai/providers/openai-compatible.js');
const { kostenErmitteln } = await import('../services/ai/ai-cost.js');
const {
  coreTraeger,
  holeCoreKosten,
  letzterCoreKostenStand,
  parseCoreBuchung,
  resetCoreKostenStand,
} = await import('../services/ai/core-kosten.js');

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

function antwort(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const CHAT = {
  choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
};

describe('der Core meldet seine Kosten (ADR 0463, Core ADR-071)', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('übernimmt `cost` in der gemeldeten Währung — der Core rechnet in Euro', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        antwort({
          ...CHAT,
          usage: {
            prompt_tokens: 7,
            completion_tokens: 5,
            total_tokens: 12,
            cost: 0.017,
            currency: 'EUR',
          },
        })
      )
    );
    const p = createOpenAiCompatibleProvider({ baseUrl: 'http://core/v1', forwardEndUser: true });
    const r = await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
    });
    expect(r.usage).toMatchObject({
      inputTokens: 7,
      outputTokens: 5,
      cost: 0.017,
      currency: 'EUR',
    });
    // … and the counting point books them as reported by the provider, without looking in the price list.
    queryMock.mockClear();
    expect(await kostenErmitteln(r.usage, 'env', 'gpt-4o-mini', 'openai-compatible')).toEqual({
      cost: 0.017,
      currency: 'EUR',
      source: 'provider',
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('OpenRouter nennt keine Währung — es bleiben US-Dollar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        antwort({ ...CHAT, usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.5 } })
      )
    );
    const p = createOpenAiCompatibleProvider({ baseUrl: 'https://openrouter.ai/api/v1' });
    const r = await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
    });
    expect(r.usage).toMatchObject({ cost: 0.5, currency: 'USD' });
  });

  it('ein Core-Modell ohne Preis meldet kein Feld — dann gilt die Preisliste', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => antwort({ ...CHAT, usage: { prompt_tokens: 1, completion_tokens: 1 } }))
    );
    const p = createOpenAiCompatibleProvider({ baseUrl: 'http://core/v1', forwardEndUser: true });
    const r = await p.createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
    });
    expect(r.usage?.cost).toBeUndefined();
  });

  it('der Strom trägt die Kosten im letzten Frame', async () => {
    const frames = [
      { choices: [{ delta: { content: 'Hal' } }] },
      { choices: [{ delta: { content: 'lo' } }] },
      {
        choices: [],
        usage: { prompt_tokens: 7, completion_tokens: 5, cost: 0.017, currency: 'EUR' },
      },
    ];
    const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(text, { status: 200 }))
    );
    const p = createOpenAiCompatibleProvider({ baseUrl: 'http://core/v1', forwardEndUser: true });
    const r = await p.createChatStream!(
      { system: 's', messages: [{ role: 'user', content: 'x' }] },
      () => undefined
    );
    expect(r.text).toBe('Hallo');
    expect(r.usage).toMatchObject({ cost: 0.017, currency: 'EUR' });
  });
});

describe('„Morfira zählt selbst“ geht nur an eine eigene Anlage', () => {
  async function kopfzeilen(cfg: Parameters<typeof createOpenAiCompatibleProvider>[0]) {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => antwort({ ...CHAT }));
    vi.stubGlobal('fetch', f);
    await createOpenAiCompatibleProvider(cfg).createChatMessage({
      system: 's',
      messages: [{ role: 'user', content: 'x' }],
    });
    return (f.mock.calls[0]![1]!.headers ?? {}) as Record<string, string>;
  }

  it('die Core-Verbindung und eine Verbindung im Haus bekommen die Kopfzeile', async () => {
    expect(
      (await kopfzeilen({ baseUrl: 'http://core/v1', forwardEndUser: true }))[MORFIRA_USAGE_HEADER]
    ).toBe('apps');
    expect(
      (await kopfzeilen({ baseUrl: 'http://ollama:11434/v1', eigeneAnlage: true }))[
        MORFIRA_USAGE_HEADER
      ]
    ).toBe('apps');
  });

  it('ein fremder Anbieter bekommt sie nie', async () => {
    const h = await kopfzeilen({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k' });
    expect(h[MORFIRA_USAGE_HEADER]).toBeUndefined();
    expect(h['X-Request-Id']).toBeUndefined();
  });
});

describe('die Buchungen des Core in Morfiras Zählstelle', () => {
  beforeEach(() => {
    resetCoreKostenStand();
    queryMock.mockReset();
    listLlmConnections.mockReset();
    buildProviderConfig.mockReset();
  });

  it('Kostenträger: Herkunft, beim Heartbeat mit dem Agenten', () => {
    expect(coreTraeger({ source: 'heartbeat', type: 'agent', name: 'buchhalter' })).toBe(
      'core:heartbeat:buchhalter'
    );
    expect(coreTraeger({ source: 'mcp:claude', type: 'gateway', name: null })).toBe(
      'core:mcp:claude'
    );
    expect(coreTraeger({ source: 'internal:ace', type: 'gateway', name: null })).toBe(
      'core:internal:ace'
    );
  });

  it('eine Buchung aus Morfira wird verworfen — sie zählte sonst doppelt', () => {
    const b = { id: 'chat_history:1', created_at: '2026-11-15T10:00:00+00:00', source: 'apps' };
    expect(parseCoreBuchung(b)).toBeNull();
    expect(parseCoreBuchung({ ...b, source: 'heartbeat' })?.source).toBe('heartbeat');
    expect(parseCoreBuchung({ ...b, created_at: 'gestern', source: 'admin' })).toBeNull();
  });

  it('ohne Core: kein Abruf, kein Fehler', async () => {
    listLlmConnections.mockResolvedValue([{ ...CORE, config: { baseUrl: 'https://x/v1' } }]);
    const f = vi.fn();
    expect(await holeCoreKosten(f)).toEqual({ kind: 'no-core' });
    expect(f).not.toHaveBeenCalled();
    expect(letzterCoreKostenStand()).toEqual({ kind: 'no-core' });
  });

  it('Core nicht erreichbar oder älter: ein Stand statt einer Ausnahme, nichts angelegt', async () => {
    listLlmConnections.mockResolvedValue([CORE]);
    buildProviderConfig.mockResolvedValue({ baseUrl: 'http://core-backend:8000/v1', apiKey: 'k' });
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });

    const weg = await holeCoreKosten(vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    expect(weg).toMatchObject({ kind: 'unreachable', reason: 'ECONNREFUSED' });
    const alt = await holeCoreKosten(
      vi.fn().mockResolvedValue(antwort({ code: 'NOT_FOUND' }, 404))
    );
    expect(alt).toMatchObject({ kind: 'outdated', connection: 'Umgebung (.env)' });
    const insert = queryMock.mock.calls.filter(([sql]) => /INSERT INTO app\.ai_usage/.test(sql));
    expect(insert).toHaveLength(0);
  });

  it('holt über die Marke ab, mit dem Schlüssel der Verbindung, und legt idempotent an', async () => {
    listLlmConnections.mockResolvedValue([CORE]);
    buildProviderConfig.mockResolvedValue({ baseUrl: 'http://core-backend:8000/v1/', apiKey: 'k' });
    queryMock.mockImplementation(async (sql: string) =>
      /SELECT to_char/.test(sql)
        ? { rows: [{ at: '2026-11-15T09:00:00.123456+00:00', id: 'agent_runs:a' }], rowCount: 1 }
        : { rows: [], rowCount: 1 }
    );
    const f = vi.fn(async () =>
      antwort({
        currency: 'EUR',
        bookings: [
          {
            id: 'agent_runs:b',
            created_at: '2026-11-15T10:00:00.000001+00:00',
            source: 'heartbeat',
            type: 'agent',
            name: 'buchhalter',
            model: 'gpt-4o-mini',
            tokens_in: 30,
            tokens_out: 20,
            cost: 0.07,
            ok: true,
            request_id: 'hb-1',
          },
          {
            id: 'chat_history:c',
            created_at: '2026-11-15T10:00:01+00:00',
            source: 'internal:ace',
            type: 'gateway',
            name: null,
            model: 'ohne-preis',
            tokens_in: 7,
            tokens_out: 5,
            cost: null,
            ok: true,
            request_id: 'ace-1',
          },
        ],
        next: '2026-11-15T10:00:01+00:00|chat_history:c',
        more: false,
      })
    );
    const stand = await holeCoreKosten(f as unknown as typeof fetch);
    expect(stand).toMatchObject({ kind: 'ok', imported: 1 });

    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'http://core-backend:8000/v1/morfira/usage?limit=500&after=' +
        encodeURIComponent('2026-11-15T09:00:00.123456+00:00|agent_runs:a')
    );
    expect(init.headers).toEqual({ Authorization: 'Bearer k' });

    const [sql, params] = queryMock.mock.calls.find(([s]) => /INSERT INTO app\.ai_usage/.test(s))!;
    expect(sql).toContain(
      'ON CONFLICT (core_booking_id) WHERE core_booking_id IS NOT NULL DO NOTHING'
    );
    expect(sql).toContain("'core'");
    expect(params[1]).toBe('core');
    const zeilen = JSON.parse(params[0] as string) as Array<Record<string, unknown>>;
    expect(zeilen).toEqual([
      expect.objectContaining({
        bearer: 'core:heartbeat:buchhalter',
        cost: 0.07,
        currency: 'EUR',
        cost_source: 'provider',
        core_booking_id: 'agent_runs:b',
        request_id: 'hb-1',
      }),
      expect.objectContaining({
        bearer: 'core:internal:ace',
        cost: null,
        currency: null,
        cost_source: 'none',
      }),
    ]);
  });
});
