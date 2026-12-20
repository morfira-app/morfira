import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0181: **An exhausted enforcing rule blocks every caller** — at the one check point,
 * not at each entry point individually — “A quota that a second entrance bypasses is no quota.”
 *
 * One pass per caller through the real entry point (route, action or workflow
 * engine) with a mirrored provider and a mocked database. The rule query returns an exhausted
 * instance rule; for each entry point the visible block is expected — 429 on the routes, a failed
 * run with the message for action and workflow — and **no** provider call.
 *
 * Counter-check in the same test: with `enforce = false` the same entry points go through.
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
const connectMock = vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() }));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { registerLlmProvider } = await import('../services/ai/providers/registry.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { runAction } = await import('../services/actions/engine.js');
const { startWorkflow } = await import('../services/workflows/engine.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');

// ── The mirrored provider counts every call that reaches it ──────────────────────────────
let anbieterAufrufe = 0;
registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async () => {
      anbieterAufrufe += 1;
      return { text: 'fertig', toolCalls: [], raw: { role: 'assistant', content: 'fertig' } };
    },
    createChatMessage: async () => {
      anbieterAufrufe += 1;
      return {
        text: '[{"index":0,"category":"A"}]',
        council: { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] },
      };
    },
    createChatStream: async (_p, onDelta) => {
      anbieterAufrufe += 1;
      onDelta('Hallo');
      return { text: 'Hallo' };
    },
  }),
  { needsBaseUrl: false, canListModels: false }
);

const VERBINDUNG = {
  id: 1,
  app_id: null,
  name: 'Spiegel',
  slug: 'spiegel',
  provider: 'spiegel',
  config: { defaultModel: 'modell-x' },
  secret_ref: null,
  is_active: true,
};

// ── The mocked database ─────────────────────────────────────────────────────────────────────
const APP = 5;
let erzwingen = true;
let elementTyp = 'ai-chat';
let aktionsSchritte: unknown[] = [];
let workflowKonfig: unknown = { steps: [] };

function antwort(rows: unknown[] = [], rowCount = rows.length) {
  return Promise.resolve({ rows, rowCount });
}

function datenbank(sql: string, params?: unknown[]) {
  // The one rule: the whole instance, exhausted today.
  if (sql.includes('FROM app.ai_budget b')) {
    return antwort([
      {
        id: 1,
        scope: 'instance',
        scope_ref: null,
        limit_tokens: 1000,
        limit_cost: null,
        currency: null,
        warn_percent: 80,
        enforce: erzwingen,
        active: true,
        note: null,
        last_alert_state: 'exhausted',
        last_alert_day: '2026-09-25',
        today: '2026-09-25',
        used_tokens: 1000,
        used_cost: 0,
      },
    ]);
  }
  if (sql.includes('INSERT INTO app.ai_usage')) return antwort([], 1);
  if (/INSERT INTO app\.ai_run\b/.test(sql)) return antwort([{ id: 77 }]);
  // The council setup `@spiegel/rat` is not a default model — the app has released it (ADR 0223).
  if (sql.includes('application_llm_grant')) {
    return antwort([{ connection_slug: 'spiegel', model: 'rat' }]);
  }
  if (sql.includes('llm_connection')) {
    const slug = params?.[0];
    return antwort(typeof slug === 'string' && slug !== 'spiegel' ? [] : [VERBINDUNG]);
  }
  if (sql.includes('application_user_role')) {
    return /COUNT\(\*\)/.test(sql)
      ? antwort([{ total: '1', role: 'editor' }])
      : antwort([{ role: 'editor' }]);
  }
  if (sql.includes('FROM app.application_page_element e')) {
    return antwort([
      { id: 8, element_type: elementTyp, ref_name: null, data_source: null, config: {} },
    ]);
  }
  if (sql.includes('webhook_token_hash')) return antwort([{ id: 12, app_id: APP }]);
  if (/SELECT config FROM app\.application_action/.test(sql)) {
    return antwort([{ config: { steps: aktionsSchritte } }]);
  }
  if (/INSERT INTO app\.application_action_run_step/.test(sql)) return antwort([{ id: 101 }]);
  if (/INSERT INTO app\.application_action_run\b/.test(sql)) return antwort([{ id: 41 }]);
  if (/SELECT config FROM app\.workflow\b/.test(sql)) return antwort([{ config: workflowKonfig }]);
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return antwort([{ id: 201 }]);
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return antwort([{ id: 31 }]);
  if (sql.includes("(after->>'iterations')")) return antwort([{ turns: '0' }]);
  if (sql.includes('INSERT INTO app.ai_conversation')) return antwort([{ id: 5 }]);
  return antwort([], 0);
}

function verbrauchsZeilen(): number {
  return queryMock.mock.calls.filter(
    ([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage')
  ).length;
}

beforeEach(() => {
  erzwingen = true;
  anbieterAufrufe = 0;
  elementTyp = 'ai-chat';
  aktionsSchritte = [];
  workflowKonfig = { steps: [] };
  queryMock.mockReset().mockImplementation(datenbank);
  clientQueryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

const app = createApp();
const token = (username: string, isAdmin = false) =>
  signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });
const FRAGE = [{ role: 'user', content: 'Wie viele Posten sind offen?' }];

/** The block on a route: 429 with code and scope, no model call, no row. */
function erwarteSperre(res: request.Response) {
  expect(res.status).toBe(429);
  expect(res.body.code).toBe('AI_BUDGET_EXHAUSTED');
  expect(res.body.message).toContain('AI quota for the whole instance is used up');
  expect(res.body.details?.budget).toMatchObject({ scope: 'instance', usedTokens: 1000 });
  expect(anbieterAufrufe).toBe(0);
  expect(verbrauchsZeilen()).toBe(0);
}

// ── The routes ──────────────────────────────────────────────────────────────────────────────────
const ROUTEN: Array<{
  name: string;
  senden: () => request.Test;
  vorher?: () => void;
}> = [
  {
    name: 'Laufzeit-Chat /ai/chat',
    senden: () =>
      request(app)
        .post(`/api/apps/${APP}/ai/chat`)
        .set('Authorization', `Bearer ${token('nutzerin')}`)
        .send({ messages: FRAGE }),
  },
  {
    name: 'KI-Spaltenfüllung (/ai/chat aus einer Tabelle)',
    vorher: () => {
      elementTyp = 'spreadsheet';
    },
    senden: () =>
      request(app)
        .post(`/api/apps/${APP}/ai/chat`)
        .set('Authorization', `Bearer ${token('nutzerin')}`)
        .send({ messages: FRAGE, pageId: 3, elementId: 8 }),
  },
  {
    name: 'Laufzeit-Strom /ai/chat/stream (429 vor den SSE-Kopfzeilen)',
    senden: () =>
      request(app)
        .post(`/api/apps/${APP}/ai/chat/stream`)
        .set('Authorization', `Bearer ${token('nutzerin')}`)
        .send({ messages: FRAGE }),
  },
  {
    name: 'Council /ai/council',
    senden: () =>
      request(app)
        .post(`/api/apps/${APP}/ai/council`)
        .set('Authorization', `Bearer ${token('verwalterin', true)}`)
        .send({ question: 'Was tun?', model: '@spiegel/rat' }),
  },
  {
    name: 'Laufzeit-Agent /ai/agent',
    senden: () =>
      request(app)
        .post(`/api/apps/${APP}/ai/agent`)
        .set('Authorization', `Bearer ${token('bearbeiter')}`)
        .send({ messages: FRAGE }),
  },
  {
    name: 'Anwender-Assistent',
    senden: () =>
      request(app)
        .post(`/api/apps/${APP}/assistant/chat`)
        .set('Authorization', `Bearer ${token('nutzerin')}`)
        .send({ messages: FRAGE }),
  },
  {
    name: 'Bau-Agent (vor dem ersten Schritt)',
    senden: () =>
      request(app)
        .post('/api/admin/ai-agent/chat')
        .set('Authorization', `Bearer ${token('verwalterin', true)}`)
        .send({ messages: [{ role: 'user', content: 'Bau mir eine Seite.' }] }),
  },
];

describe('Routen: eine erschöpfte erzwingende Regel antwortet mit 429', () => {
  for (const r of ROUTEN) {
    it(r.name, async () => {
      r.vorher?.();
      erwarteSperre(await r.senden());
    });
  }

  it('Gegenprobe: mit `enforce = false` läuft jede Route durch und hängt den Hinweis an', async () => {
    erzwingen = false;
    for (const r of ROUTEN) {
      elementTyp = 'ai-chat';
      r.vorher?.();
      const res = await r.senden();
      expect(res.status, r.name).toBe(200);
    }
    const chat = await request(app)
      .post(`/api/apps/${APP}/ai/chat`)
      .set('Authorization', `Bearer ${token('nutzerin')}`)
      .send({ messages: FRAGE });
    expect(chat.body.data.budgetNotice).toEqual({
      state: 'exhausted',
      percent: 100,
      scope: 'instance',
    });
    const strom = await request(app)
      .post(`/api/apps/${APP}/ai/chat/stream`)
      .set('Authorization', `Bearer ${token('nutzerin')}`)
      .send({ messages: FRAGE });
    expect(strom.text).toContain('"budgetNotice":{"state":"exhausted","percent":100');
  });

  it('der Verbindungstest wird nicht gesperrt (gezählt schon)', async () => {
    const res = await request(app)
      .post('/api/admin/llm-connections/spiegel/test')
      .set('Authorization', `Bearer ${token('verwalterin', true)}`)
      .send({});
    expect(res.status).toBe(200);
    expect(anbieterAufrufe).toBe(1);
    expect(verbrauchsZeilen()).toBe(1);
  });
});

// ── Actions and workflows: the step fails visibly, never silently empty ──────────────────────
function kontext() {
  return {
    sys: {},
    user: { USERNAME: 'bearbeiter', IS_ADMIN: false },
    app: { APP_ID: APP, APP_NAME: 'Demo' },
    page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  } as unknown as import('@morfira/types').ContextTree;
}

const aktion = () =>
  runAction(APP, 12, {
    context: kontext(),
    isAdmin: false,
    username: 'bearbeiter',
    input: {
      vars: { zeilen: [{ text: 'x' }], scan: { base64: 'iVBORw0KGgo=', mimeType: 'image/png' } },
    },
  });

describe('Aktionen: ein gesperrter KI-Schritt lässt den Lauf mit der Meldung scheitern', () => {
  it('Webhook-Aktion mit `ai_generate` — 502 mit der Meldung im Lauf', async () => {
    aktionsSchritte = [{ type: 'ai_generate', prompt: 'Fasse zusammen', resultKey: 'text' }];
    const res = await request(app).post('/api/hooks/geheim').send({ betrag: 3 });
    expect(res.status).toBe(502);
    expect(res.body.data.status).toBe('error');
    expect(res.body.data.error).toContain('AI quota');
    expect(anbieterAufrufe).toBe(0);
  });

  const SCHRITTE: Array<[string, unknown]> = [
    [
      'Datenanreicherung (`ai_classify`)',
      {
        type: 'ai_classify',
        sourceKey: 'zeilen',
        resultKey: 'zeilen',
        textColumn: 'text',
        categories: ['A', 'B'],
        resultColumn: 'kategorie',
      },
    ],
    [
      'Dokument-Extraktion (`ai_vision_extract`)',
      {
        type: 'ai_vision_extract',
        sourceKey: 'scan',
        resultKey: 'felder',
        schema: { betrag: 'number' },
      },
    ],
  ];
  for (const [name, schritt] of SCHRITTE) {
    it(name, async () => {
      aktionsSchritte = [schritt];
      const r = await aktion();
      expect(r.status).toBe('error');
      expect(r.error).toContain('AI quota');
      expect(anbieterAufrufe).toBe(0);
    });
  }

  it('Gegenprobe: mit `enforce = false` läuft derselbe Schritt', async () => {
    erzwingen = false;
    aktionsSchritte = [SCHRITTE[0]![1]];
    const r = await aktion();
    expect(r.status).toBe('success');
    expect(anbieterAufrufe).toBe(1);
  });
});

describe('Workflows: der gesperrte KI-Schritt scheitert mit der Meldung im Lauf', () => {
  const FAELLE: Array<[string, unknown]> = [
    ['`ai_completion`', { type: 'ai_completion', prompt: 'p', resultKey: 'r' }],
    ['`ai_condition`', { type: 'ai_condition', question: 'Ja?', resultKey: 'r' }],
    ['`council`', { type: 'council', question: 'Was tun?', model: '@spiegel/rat', resultKey: 'r' }],
  ];
  for (const [name, schritt] of FAELLE) {
    it(name, async () => {
      workflowKonfig = { steps: [schritt] };
      const r = await runWithCostBearer({ bearer: 'system:cron' }, () =>
        startWorkflow(3, { startedBy: 'system:cron' })
      );
      expect(r.status).toBe('error');
      expect(r.error).toContain('AI quota');
      expect(anbieterAufrufe).toBe(0);
    });
  }
});
