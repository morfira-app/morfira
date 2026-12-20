import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0471: **Where an app uses AI.**
 *
 *  - the pure search finds model fields of the AI elements and `model` of the AI steps, even deep in
 *    an action's graph; a spot without its own model counts as the “app default” („Standard der App“);
 *  - it keeps pace with the SQL search from mig. 177 (`app.globale_llm_freigeben`) — every kind there
 *    is also here; `knowledge_check` is only here (missing there, finding in the ADR);
 *  - the route judges each spot like the runtime (allowed · not released · chosen at runtime ·
 *    default), substitutes app variables, names unused grants and only the quota that applies to the
 *    app.
 */

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/ai/ai-budget.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/ai-budget.js')>()),
  listAiBudgets: vi.fn(async () => ({
    timezone: 'Europe/Berlin',
    currency: 'EUR',
    legacy: [],
    rules: [
      { id: 1, scope: 'instance', scopeRef: null, limitTokens: 1000, usedTokens: 10 },
      { id: 2, scope: 'app', scopeRef: '5', limitTokens: 500, usedTokens: 50 },
      { id: 3, scope: 'app', scopeRef: '6', limitTokens: 500, usedTokens: 0 },
      { id: 4, scope: 'user', scopeRef: 'anna', limitTokens: 100, usedTokens: 0 },
    ].map((r) => ({
      perBearer: false,
      bearer: null,
      limitCost: null,
      currency: null,
      warnPercent: 80,
      enforce: true,
      active: true,
      note: null,
      usedCost: 0,
      unconvertedCurrencies: [],
      ratio: r.usedTokens / r.limitTokens,
      state: 'ok',
      ...r,
    })),
  })),
}));

const { modellBezuege, KI_SCHRITTE } = await import('../services/ai/ki-nutzung.js');
const { MODELL_FELD } = await import('../services/ai/element-model.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

describe('die reine Suche', () => {
  it('findet Element-Modelle, Schritt-Modelle tief im Graphen und Stellen ohne eigenes Modell', () => {
    expect(modellBezuege({ element_type: 'ai-chat', config: { model: '@a/m' } })).toEqual([
      { typ: 'ai-chat', modell: '@a/m' },
    ]);
    expect(
      modellBezuege({ element_type: 'knowledge', config: { knowledgeBase: '@env/wissen' } })
    ).toEqual([{ typ: 'knowledge', modell: '@env/wissen' }]);
    expect(modellBezuege({ element_type: 'ai-summary', config: {} })).toEqual([
      { typ: 'ai-summary', modell: null },
    ]);
    expect(
      modellBezuege({
        nodes: [
          { id: 'n1', data: { type: 'ai_generate', model: '@b/x' } },
          { id: 'n2', data: { type: 'for_each', body: [{ type: 'ai_classify' }] } },
          { id: 'n3', data: { type: 'query' } },
        ],
      })
    ).toEqual([
      { typ: 'ai_generate', modell: '@b/x' },
      { typ: 'ai_classify', modell: null },
    ]);
    // An element without a model field (table) is not an AI spot.
    expect(modellBezuege({ element_type: 'table', config: { model: 'x' } })).toEqual([]);
  });

  it('hält Schritt mit der SQL-Suche aus Mig. 177', () => {
    const sql = readFileSync(
      resolve(import.meta.dirname, '../../../../db/migrations/177_globale_llm_freigabe.sql'),
      'utf8'
    );
    for (const typ of Object.keys(MODELL_FELD)) expect(sql, typ).toContain(`'${typ}'`);
    const schritteSql = /o->>'type' IN \(([^)]*)\)/.exec(sql)?.[1] ?? '';
    const dort = [...schritteSql.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(dort.length).toBeGreaterThan(0);
    for (const typ of dort) expect(KI_SCHRITTE.has(typ), typ).toBe(true);
    expect([...KI_SCHRITTE].filter((t) => !dort.includes(t))).toEqual(['knowledge_check']);
  });
});

// ── The route ───────────────────────────────────────────────────────────────────────────────────
const VERBINDUNGEN = [
  {
    id: 1,
    app_id: null,
    name: 'Anthropic',
    slug: 'anthropic-api',
    provider: 'anthropic',
    config: { defaultModel: 'claude-haiku-5-5' },
    secret_ref: null,
    is_active: true,
  },
  {
    id: 2,
    app_id: null,
    name: 'OpenRouter',
    slug: 'openrouter',
    provider: 'openai-compatible',
    config: { baseUrl: 'https://openrouter.ai/api/v1' },
    secret_ref: null,
    is_active: true,
  },
];
const WERTE: Record<string, string> = {
  'ai.default_connection': 'anthropic-api',
  'ai.default_model': '@anthropic-api/claude-haiku-5-5',
  'ai.app.5.default_model.summarize': '@openrouter/openai/gpt-5',
};

beforeEach(() => {
  poolQuery.mockReset();
  poolQuery.mockImplementation((roh: unknown, params: unknown[] = []) => {
    const sql = typeof roh === 'string' ? roh : String((roh as { text?: string })?.text ?? '');
    const r = (rows: unknown[]) => Promise.resolve({ rows, rowCount: rows.length });
    if (/SELECT 1 FROM app\.application WHERE id = \$1/.test(sql)) return r([{}]);
    if (/FROM app\.instance_setting WHERE key = \$1 OR key LIKE \$2/.test(sql)) {
      const genau = String(params[0]);
      const praefix = String(params[1]).replace(/%$/, '');
      return r(
        Object.entries(WERTE)
          .filter(([k]) => k === genau || k.startsWith(praefix))
          .map(([key, value]) => ({ key, value }))
      );
    }
    if (/FROM app\.instance_setting WHERE key = \$1/.test(sql)) {
      const v = WERTE[String(params[0])];
      return r(v === undefined ? [] : [{ value: v }]);
    }
    if (/FROM app\.llm_connection WHERE slug = \$1/.test(sql))
      return r(VERBINDUNGEN.filter((c) => c.slug === params[0]));
    if (/FROM app\.llm_connection/.test(sql)) return r(VERBINDUNGEN);
    if (/FROM app\.application_llm_grant/.test(sql))
      return r([
        { connection_slug: 'openrouter', model: 'openai/gpt-5' },
        { connection_slug: 'openrouter', model: 'openai/gpt-4o' },
      ]);
    if (/FROM app\.application_variable/.test(sql))
      return r([{ key: 'STARK', value: '@openrouter/anthropic/claude-opus-5' }]);
    if (/FROM app\.application_page_element/.test(sql))
      return r([
        {
          element_type: 'ai-chat',
          config: { model: '${app.STARK}' },
          page_id: 7,
          slug: 'start',
          title: 'Start',
        },
        { element_type: 'ai-summary', config: {}, page_id: 7, slug: 'start', title: 'Start' },
        {
          element_type: 'ai-chat',
          config: { model: '@env/${page.elements.wahl.value}' },
          page_id: 8,
          slug: 'frei',
          title: 'Frei',
        },
      ]);
    if (/FROM app\.application_action/.test(sql))
      return r([
        {
          id: 3,
          name: 'Angebot',
          config: {
            nodes: [{ data: { type: 'ai_generate', model: '@anthropic-api/claude-haiku-5-5' } }],
          },
        },
      ]);
    return r([]);
  });
});

describe('GET /api/admin/apps/:appId/ki-nutzung', () => {
  it('urteilt je Stelle wie die Laufzeit, nennt ungenutzte Freigaben und das Kontingent der App', async () => {
    const token = signToken({
      userId: 1,
      username: 'admin',
      displayName: 'A',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: true,
      isSuperAdmin: false,
    });
    const res = await request(createApp())
      .get('/api/admin/apps/5/ki-nutzung')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const { stellen, freigaben, kontingent } = res.body.data;
    const kurz = stellen.map((s: Record<string, unknown>) => [s.ort, s.typ, s.wirksam, s.status]);
    expect(kurz).toEqual([
      // App variable substituted — this model is not released.
      ['seite', 'ai-chat', '@openrouter/anthropic/claude-opus-5', 'nicht-freigegeben'],
      ['seite', 'ai-summary', null, 'standard'],
      ['seite', 'ai-chat', '@env/${page.elements.wahl.value}', 'laufzeit'],
      ['aktion', 'ai_generate', '@anthropic-api/claude-haiku-5-5', 'erlaubt'],
      ['app-standard', 'summarize', '@openrouter/openai/gpt-5', 'erlaubt'],
    ]);
    expect(freigaben).toEqual([
      { connectionSlug: 'openrouter', model: 'openai/gpt-5', genutzt: true },
      { connectionSlug: 'openrouter', model: 'openai/gpt-4o', genutzt: false },
    ]);
    expect(kontingent.map((k: { id: number }) => k.id)).toEqual([1, 2]);
  });
});
