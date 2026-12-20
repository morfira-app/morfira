import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0470: **Model defaults per app.**
 *
 *  - the order: app function → inherited app function → app in general → the instance's chain;
 *  - set only what the instance allows the app (default AI or grant) and what its connection
 *    names — setting creates **no** grant;
 *  - an empty model deletes, an invalid function and foreign models are rejected, nothing written;
 *  - the read route names which of the settings can no longer be chosen (grant withdrawn).
 */

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { appDefaultModelFor } = await import('../services/ai/app-standards.js');
const { effectiveModelRef } = await import('../services/ai/llm-client.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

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

let werte: Record<string, string> = {};
let freigaben: Array<{ connection_slug: string; model: string | null }> = [];
const calls = () => poolQuery.mock.calls.map((c) => [String(c[0]), c[1] as unknown[]] as const);
const schreibt = () =>
  calls().filter(([sql]) =>
    /INSERT INTO app\.instance_setting|DELETE FROM app\.instance_setting/.test(sql)
  );

beforeEach(() => {
  werte = {
    'ai.default_connection': 'anthropic-api',
    'ai.default_model': '@anthropic-api/claude-haiku-5-5',
    'ai.default_model.agent': '@anthropic-api/claude-sonnet-5-5',
  };
  freigaben = [{ connection_slug: 'openrouter', model: 'openai/gpt-5' }];
  poolQuery.mockReset();
  poolQuery.mockImplementation((roh: unknown, params: unknown[] = []) => {
    const sql = typeof roh === 'string' ? roh : String((roh as { text?: string })?.text ?? '');
    if (/SELECT 1 FROM app\.application WHERE id = \$1/.test(sql))
      return Promise.resolve({ rows: [{}], rowCount: 1 });
    if (/FROM app\.instance_setting WHERE key = \$1 OR key LIKE \$2/.test(sql)) {
      const genau = String(params[0]);
      const praefix = String(params[1]).replace(/%$/, '');
      const rows = Object.entries(werte)
        .filter(([k]) => k === genau || k.startsWith(praefix))
        .map(([key, value]) => ({ key, value }));
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (/FROM app\.instance_setting WHERE key = \$1/.test(sql)) {
      const v = werte[String(params[0])];
      return Promise.resolve({ rows: v === undefined ? [] : [{ value: v }] });
    }
    if (/FROM app\.llm_connection WHERE slug = \$1/.test(sql))
      return Promise.resolve({ rows: VERBINDUNGEN.filter((c) => c.slug === params[0]) });
    if (/FROM app\.llm_connection/.test(sql)) return Promise.resolve({ rows: VERBINDUNGEN });
    if (/FROM app\.application_llm_grant/.test(sql)) return Promise.resolve({ rows: freigaben });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('Reihenfolge (ADR 0470)', () => {
  it('App-Funktion → geerbte App-Funktion → App allgemein → nichts', () => {
    const std = {
      model: '@a/allgemein',
      functions: { agent: '@a/agent', summarize: '@a/zusammen' },
    };
    expect(appDefaultModelFor(std, 'summarize')).toBe('@a/zusammen');
    expect(appDefaultModelFor(std, 'meaning')).toBe('@a/agent');
    expect(appDefaultModelFor(std, 'chat')).toBe('@a/allgemein');
    expect(appDefaultModelFor({ model: null, functions: {} }, 'chat')).toBeNull();
  });

  it('am Weg selbst: App vor Instanz, eigenes Modell vor beidem, andere App unberührt', async () => {
    werte['ai.app.5.default_model.summarize'] = '@openrouter/openai/gpt-5';
    expect(await effectiveModelRef({}, 'summarize', 5)).toBe('@openrouter/openai/gpt-5');
    // No app setting for `agent` ⇒ the instance function.
    expect(await effectiveModelRef({}, 'agent', 5)).toBe('@anthropic-api/claude-sonnet-5-5');
    expect(await effectiveModelRef({ model: '@x/y' }, 'summarize', 5)).toBe('@x/y');
    expect(await effectiveModelRef({}, 'summarize', 6)).toBe('@anthropic-api/claude-haiku-5-5');
  });
});

describe('PUT /api/admin/apps/:appId/ki-standards', () => {
  const put = (body: unknown) =>
    request(createApp())
      .put('/api/admin/apps/5/ki-standards')
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);

  it('setzt ein freigegebenes Modell — ohne eine Freigabe anzulegen', async () => {
    const res = await put({ fnKey: 'summarize', model: '@openrouter/openai/gpt-5' });
    expect(res.status).toBe(200);
    const insert = schreibt().find(([sql]) => /INSERT/.test(sql))!;
    expect(insert[1]).toEqual([
      'ai.app.5.default_model.summarize',
      '@openrouter/openai/gpt-5',
      'admin',
    ]);
    expect(calls().some(([sql]) => /INSERT INTO app\.application_llm_grant/.test(sql))).toBe(false);
    expect(calls().some(([sql]) => /app\.globale_llm_freigeben/.test(sql))).toBe(false);
  });

  it('die Standard-KI ist ohne Freigabe wählbar (allgemein, fnKey: null)', async () => {
    const res = await put({ fnKey: null, model: '@anthropic-api/claude-sonnet-5-5' });
    expect(res.status).toBe(200);
    expect(schreibt().find(([sql]) => /INSERT/.test(sql))![1]![0]).toBe('ai.app.5.default_model');
  });

  it('weist ab, was nicht freigegeben ist oder keine Verbindung nennt — und schreibt nichts', async () => {
    for (const model of [
      '@openrouter/anthropic/claude-opus-5',
      'claude-haiku-5-5',
      '@gibtsnicht/x',
    ]) {
      const res = await put({ fnKey: 'chat', model });
      expect(res.status, model).toBe(400);
    }
    const nicht = await put({ fnKey: 'chat', model: '@openrouter/anthropic/claude-opus-5' });
    expect(nicht.body.message).toContain('AI models › Grants');
    expect(nicht.body.messageKey).toBe('serverErrors.appKiStandards.notGranted');
    expect(schreibt()).toHaveLength(0);
  });

  it('weist eine unbekannte Funktion ab', async () => {
    const res = await put({ fnKey: 'zaubern', model: '@anthropic-api/claude-haiku-5-5' });
    expect(res.status).toBe(400);
    expect(schreibt()).toHaveLength(0);
  });

  it('leeres Modell löscht — dann gilt die Instanz', async () => {
    const res = await put({ fnKey: 'chat', model: '' });
    expect(res.status).toBe(200);
    const del = schreibt().find(([sql]) => /DELETE/.test(sql))!;
    expect(del[1]).toEqual(['ai.app.5.default_model.chat']);
  });
});

describe('GET /api/admin/apps/:appId/ki-standards', () => {
  it('nennt App, Instanz und, was nach entzogener Freigabe nicht mehr wählbar ist', async () => {
    werte['ai.app.5.default_model'] = '@anthropic-api/claude-sonnet-5-5';
    werte['ai.app.5.default_model.summarize'] = '@openrouter/openai/gpt-5';
    freigaben = [];
    const res = await request(createApp())
      .get('/api/admin/apps/5/ki-standards')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.app).toEqual({
      model: '@anthropic-api/claude-sonnet-5-5',
      functions: { summarize: '@openrouter/openai/gpt-5' },
    });
    expect(d.instanz.model).toBe('@anthropic-api/claude-haiku-5-5');
    expect(d.ungueltig).toEqual([
      { fn: 'summarize', model: '@openrouter/openai/gpt-5', grund: 'nicht-freigegeben' },
    ]);
  });
});
