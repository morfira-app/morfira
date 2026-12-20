import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0467: **when the default connection does not apply.**
 *
 * The chain resolves the model first, then the connection. A default model with `@slug` therefore wins
 * against every default connection — administration still called it “Standard” (default). Secured:
 *
 *  - the pure rule: only defaults with a **different** `@slug` override, a model without a connection
 *    and `@slug` without a model on the same connection do not; unknown functions do not count;
 *  - the path itself: a call without a model in exactly this case really ends up at the other
 *    connection (`resolveLlmTarget` via the model default) — the warning describes the behavior;
 *  - the route reports the override for the instance's default connection (there has been none per app
 *    since ADR 0470 — there the app chooses a default model that names its connection).
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { standardUeberdeckungen } = await import('../services/ai/standard-ueberdeckung.js');
const { resolveLlmTarget } = await import('../services/ai/llm-connections.js');
const { getDefaultModel, effectiveModelRef } = await import('../services/ai/llm-client.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const zeile = (key: string, value: string) => ({ key, value });

describe('standardUeberdeckungen (rein)', () => {
  it('meldet Standards, die eine andere Verbindung nennen — allgemein zuerst, dann je Funktion', () => {
    expect(
      standardUeberdeckungen('anthropic-api', [
        zeile('ai.default_model.agent', '@openrouter/anthropic/claude-sonnet-5'),
        zeile('ai.default_model', '@openrouter/openai/gpt-4o-mini'),
      ])
    ).toEqual([
      { fn: null, model: '@openrouter/openai/gpt-4o-mini', slug: 'openrouter' },
      { fn: 'agent', model: '@openrouter/anthropic/claude-sonnet-5', slug: 'openrouter' },
    ]);
  });

  it('schweigt bei derselben Verbindung, bei Modellen ohne Verbindung und ohne Standardverbindung', () => {
    const standards = [
      zeile('ai.default_model', '@anthropic-api/claude-haiku-5-5'),
      zeile('ai.default_model.chat', '@anthropic-api'),
      zeile('ai.default_model.summarize', 'claude-haiku-5-5'),
      zeile('ai.default_model.extract', ''),
    ];
    expect(standardUeberdeckungen('anthropic-api', standards)).toEqual([]);
    expect(
      standardUeberdeckungen(null, [zeile('ai.default_model', '@openrouter/openai/gpt-4o-mini')])
    ).toEqual([]);
  });

  it('übergeht Einstellungen, die keine Funktion mehr liest', () => {
    expect(
      standardUeberdeckungen('anthropic-api', [
        zeile('ai.default_model.entfallen', '@openrouter/x'),
      ])
    ).toEqual([]);
  });
});

// ── Counter-check: the warning describes what the call actually does ──────────────────────────
const VERBINDUNGEN = [
  {
    id: 1,
    app_id: null,
    name: 'OpenRouter',
    slug: 'openrouter',
    provider: 'openai-compatible',
    config: { baseUrl: 'https://openrouter.ai/api/v1' },
    secret_ref: null,
    is_active: true,
  },
  {
    id: 2,
    app_id: null,
    name: 'Anthropic',
    slug: 'anthropic-api',
    provider: 'anthropic',
    config: { defaultModel: 'claude-haiku-5-5' },
    secret_ref: null,
    is_active: true,
  },
];

function einstellungen(werte: Record<string, string>) {
  queryMock.mockImplementation((roh: unknown, params?: unknown[]) => {
    // Some callers pass a query object (`{ text, values }`) instead of a string.
    const sql = typeof roh === 'string' ? roh : String((roh as { text?: string })?.text ?? '');
    if (sql.includes('FROM app.instance_setting WHERE key = $1 OR key LIKE $2')) {
      const genau = String(params?.[0]);
      const praefix = String(params?.[1]).replace(/%$/, '');
      const rows = Object.entries(werte)
        .filter(([k]) => k === genau || k.startsWith(praefix))
        .map(([key, value]) => ({ key, value }));
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (sql.includes('FROM app.instance_setting WHERE key = $1')) {
      const v = werte[String(params?.[0])];
      return Promise.resolve({ rows: v === undefined ? [] : [{ value: v }], rowCount: v ? 1 : 0 });
    }
    if (sql.includes('FROM app.llm_connection WHERE slug = $1')) {
      const rows = VERBINDUNGEN.filter((c) => c.slug === params?.[0]);
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (sql.includes('FROM app.llm_connection')) {
      return Promise.resolve({ rows: VERBINDUNGEN, rowCount: VERBINDUNGEN.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const L2_FALL = {
  'ai.default_connection': 'openrouter',
  'ai.default_model': '@openrouter/openai/gpt-4o-mini',
  'ai.default_connection.app.203': 'anthropic-api',
};

beforeEach(() => queryMock.mockReset());

describe('Gegenprobe am Weg selbst', () => {
  it('ein Aufruf der App ohne Modell geht an die Verbindung des Standardmodells, nicht an ihre eigene', async () => {
    einstellungen(L2_FALL);
    // Without a function and without a model of its own, the effective reference is the general default model
    // (`effectiveModelRef` in llm-client.ts) — after that `resolveLlmTarget` chooses the connection.
    const ziel = await resolveLlmTarget((await getDefaultModel()) ?? undefined, 203);
    expect(ziel.connection.slug).toBe('openrouter');
  });

  it('ein Rest der Standardverbindung je App wirkt nicht mehr (ADR 0470) — es gilt die der Instanz', async () => {
    einstellungen({ ...L2_FALL, 'ai.default_model': 'claude-haiku-5-5' });
    const ziel = await resolveLlmTarget((await getDefaultModel()) ?? undefined, 203);
    expect(ziel.connection.slug).toBe('openrouter');
  });

  it('das Standardmodell der App nennt seine Verbindung — L2 entfällt an der Wurzel (ADR 0470)', async () => {
    einstellungen({ ...L2_FALL, 'ai.app.203.default_model': '@anthropic-api/claude-haiku-5-5' });
    const ref = await effectiveModelRef({}, undefined, 203);
    expect(ref).toBe('@anthropic-api/claude-haiku-5-5');
    const ziel = await resolveLlmTarget(ref, 203);
    expect(ziel.connection.slug).toBe('anthropic-api');
    // Another app stays with the instance's default.
    expect(await effectiveModelRef({}, undefined, 204)).toBe('@openrouter/openai/gpt-4o-mini');
  });
});

describe('GET …/llm-connections meldet die Überdeckung', () => {
  const token = signToken({
    userId: 1,
    username: 'verwalterin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: true,
    isSuperAdmin: false,
  });

  it('für die Standardverbindung der Instanz — auf beiden Ebenen dieselbe Antwort', async () => {
    einstellungen({ ...L2_FALL, 'ai.default_connection': 'anthropic-api' });
    const res = await request(createApp())
      .get('/api/admin/apps/203/llm-connections')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.appDefaultSlug).toBeUndefined();
    expect(res.body.data.defaultOverriddenBy).toEqual([
      { fn: null, model: '@openrouter/openai/gpt-4o-mini', slug: 'openrouter' },
    ]);
  });

  it('auf der Instanz-Ebene schweigt sie, wenn Standardmodell und Standardverbindung übereinstimmen', async () => {
    einstellungen(L2_FALL);
    const res = await request(createApp())
      .get('/api/admin/global/llm-connections')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.defaultOverriddenBy).toEqual([]);
  });
});
