import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0180: **Every entry point sets a cost bearer**
 * — and no call is counted twice.
 *
 * One pass per entry point with a mirrored provider: the real route or the
 * real engine runs, the database is mocked, and what is counted is which consumption rows are
 * created. In each case **exactly** as many rows are expected as the entry point makes model
 * calls, with the right cost bearer, the right app and the right kind.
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
const { startWorkflow, resumeWorkflowRun } = await import('../services/workflows/engine.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
type LlmAgentTurn = import('../services/ai/providers/types.js').LlmAgentTurn;
type LlmChatResult = import('../services/ai/providers/types.js').LlmChatResult;

// ── The mirrored provider ────────────────────────────────────────────────────────────────
let agentTurns: LlmAgentTurn[] = [];
let chatAntwort: LlmChatResult = { text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } };
registerLlmProvider(
  'spiegel',
  () => ({
    isConfigured: () => true,
    createAgentMessage: async () =>
      agentTurns.shift() ?? {
        text: 'fertig',
        toolCalls: [],
        raw: { role: 'assistant', content: 'fertig' },
        usage: { inputTokens: 5, outputTokens: 1 },
      },
    createChatMessage: async () => chatAntwort,
    // A stream without reported consumption — the counting point estimates.
    createChatStream: async (_p, onDelta) => {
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
  // Without an address, external: files explicitly allowed, otherwise ADR 0256 would block the extraction.
  config: { defaultModel: 'modell-x', fileAction: 'allow' },
  secret_ref: null,
  is_active: true,
};

// ── The mocked database ─────────────────────────────────────────────────────────────────────
const APP = 5;
let elementTyp = 'ai-chat';
let aktionsSchritte: unknown[] = [];
let workflowKonfig: unknown = { steps: [] };
let wartenderLauf: Record<string, unknown> | null = null;

function antwort(rows: unknown[] = [], rowCount = rows.length) {
  return Promise.resolve({ rows, rowCount });
}

function datenbank(sql: string, params?: unknown[]) {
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
  if (
    /SELECT workflow_id, status, resume_state, started_by(, verantwortlich)? FROM app\.workflow_run/.test(
      sql
    )
  ) {
    return antwort(wartenderLauf ? [wartenderLauf] : []);
  }
  if (/SELECT config FROM app\.workflow\b/.test(sql)) return antwort([{ config: workflowKonfig }]);
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return antwort([{ id: 201 }]);
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return antwort([{ id: 31 }]);
  if (/UPDATE app\.workflow_run SET status = 'running'/.test(sql)) return antwort([], 1);
  if (sql.includes("(after->>'iterations')")) return antwort([{ turns: '0' }]);
  if (sql.includes('INSERT INTO app.ai_conversation')) return antwort([{ id: 5 }]);
  return antwort([], 0);
}

interface Zeile {
  bearer: string;
  appId: number | null;
  kind: string;
  runId: number | null;
  actionId: number | null;
  workflowId: number | null;
  estimated: boolean;
}

function zeilen(): Zeile[] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO app.ai_usage'))
    .map(([, p]) => {
      const v = p as unknown[];
      return {
        bearer: v[0] as string,
        appId: v[1] as number | null,
        kind: v[2] as string,
        runId: v[3] as number | null,
        actionId: v[4] as number | null,
        workflowId: v[5] as number | null,
        estimated: v[10] as boolean,
      };
    });
}

/** The `ai_run` brackets that were created, with their kind. */
function laeufe(): string[] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && /INSERT INTO app\.ai_run\b/.test(sql))
    .map(([, p]) => (p as unknown[])[2] as string);
}

beforeEach(() => {
  agentTurns = [];
  chatAntwort = { text: 'ok', usage: { inputTokens: 11, outputTokens: 3 } };
  elementTyp = 'ai-chat';
  aktionsSchritte = [];
  workflowKonfig = { steps: [] };
  wartenderLauf = null;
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

// ── Entry point 1: routes behind `requireAuth` ─────────────────────────────────────────────────────
describe('Routen: der angemeldete Nutzer trägt die Kosten', () => {
  it('/ai/chat — eine Zeile, eine Klammer, verknüpft (keine Doppelzählung)', async () => {
    const res = await request(app)
      .post(`/api/apps/${APP}/ai/chat`)
      .set('Authorization', `Bearer ${token('nutzerin')}`)
      .send({ messages: FRAGE });
    expect(res.status).toBe(200);
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'nutzerin', appId: APP, kind: 'chat', runId: 77 }),
    ]);
    expect(laeufe()).toEqual(['chat']);
  });

  it('/ai/chat aus einer Tabelle ist eine KI-Füllung (`fill`) — in Nachweis und Klammer', async () => {
    elementTyp = 'spreadsheet';
    const res = await request(app)
      .post(`/api/apps/${APP}/ai/chat`)
      .set('Authorization', `Bearer ${token('nutzerin')}`)
      .send({ messages: FRAGE, pageId: 3, elementId: 8 });
    expect(res.status).toBe(200);
    expect(zeilen()).toEqual([expect.objectContaining({ kind: 'fill', bearer: 'nutzerin' })]);
    expect(laeufe()).toEqual(['fill']);
  });

  it('/ai/chat/stream — ein Strom ohne Angabe wird geschätzt gezählt', async () => {
    const res = await request(app)
      .post(`/api/apps/${APP}/ai/chat/stream`)
      .set('Authorization', `Bearer ${token('nutzerin')}`)
      .send({ messages: FRAGE });
    expect(res.status).toBe(200);
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'nutzerin', kind: 'chat', runId: 77, estimated: true }),
    ]);
  });

  it('/ai/council — Art `council`', async () => {
    chatAntwort = {
      text: 'Einig.',
      council: { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] },
    };
    const res = await request(app)
      .post(`/api/apps/${APP}/ai/council`)
      .set('Authorization', `Bearer ${token('verwalterin', true)}`)
      .send({ question: 'Was tun?', model: '@spiegel/rat' });
    expect(res.status).toBe(200);
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'verwalterin', kind: 'council', runId: 77 }),
    ]);
  });

  it('/ai/agent — jeder Turn des Skill-Agenten eine Zeile unter einer Klammer', async () => {
    agentTurns = [
      { text: '', toolCalls: [{ id: 'a', name: 'fehlt', input: {} }], raw: {} },
      { text: 'erledigt', toolCalls: [], raw: {} },
    ];
    const res = await request(app)
      .post(`/api/apps/${APP}/ai/agent`)
      .set('Authorization', `Bearer ${token('bearbeiter')}`)
      .send({ messages: FRAGE });
    expect(res.status).toBe(200);
    const z = zeilen();
    expect(z).toHaveLength(2);
    expect(z.every((r) => r.kind === 'skill' && r.bearer === 'bearbeiter' && r.runId === 77)).toBe(
      true
    );
    expect(laeufe()).toEqual(['skill']);
  });

  // Since ADR 0253 every question is an AI run: it bundles the data changes of the actions that
  // the assistant triggers — and with them the consumption.
  it('Anwender-Assistent — je Modell-Turn eine Zeile, eine Klammer, das Audit-Protokoll zählt nicht mit', async () => {
    agentTurns = [
      { text: '', toolCalls: [{ id: 'q', name: 'gibt_es_nicht', input: {} }], raw: {} },
      { text: 'Drei.', toolCalls: [], raw: {} },
    ];
    const res = await request(app)
      .post(`/api/apps/${APP}/assistant/chat`)
      .set('Authorization', `Bearer ${token('nutzerin')}`)
      .send({ messages: FRAGE });
    expect(res.status).toBe(200);
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'nutzerin', appId: APP, kind: 'assistant', runId: 77 }),
      expect.objectContaining({ bearer: 'nutzerin', appId: APP, kind: 'assistant', runId: 77 }),
    ]);
    expect(laeufe()).toEqual(['assistant']);
  });

  it('Bau-Agent — n Turns, n Zeilen, eine Klammer', async () => {
    agentTurns = [
      { text: '', toolCalls: [{ id: 'b', name: 'gibt_es_nicht', input: {} }], raw: {} },
      { text: 'Fertig gebaut.', toolCalls: [], raw: {} },
    ];
    const res = await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${token('verwalterin', true)}`)
      .send({ messages: [{ role: 'user', content: 'Bau mir eine Seite.' }] });
    expect(res.status).toBe(200);
    const z = zeilen();
    expect(z).toHaveLength(2);
    expect(
      z.every((r) => r.kind === 'builder' && r.bearer === 'verwalterin' && r.runId === 77)
    ).toBe(true);
    expect(laeufe()).toEqual(['builder']);
  });

  it('Verbindungstest der Verwaltung — Art `probe`', async () => {
    const res = await request(app)
      .post('/api/admin/llm-connections/spiegel/test')
      .set('Authorization', `Bearer ${token('verwalterin', true)}`)
      .send({});
    expect(res.status).toBe(200);
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'verwalterin', kind: 'probe', runId: null }),
    ]);
  });
});

// ── Entry point 2: action engine ───────────────────────────────────────────────────────────────────
describe('Aktionen: der Auslöser trägt die Kosten, zugeordnet zu App und Aktion', () => {
  it('ein Webhook zahlt als `webhook` — ohne angemeldeten Nutzer, aber nicht ohne Träger', async () => {
    aktionsSchritte = [{ type: 'ai_generate', prompt: 'Fasse zusammen', resultKey: 'text' }];
    const res = await request(app).post('/api/hooks/geheim').send({ betrag: 3 });
    expect(res.status).toBe(200);
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'webhook', appId: APP, actionId: 12, kind: 'step' }),
    ]);
  });

  it('Datenanreicherung zählt als `enrich`', async () => {
    aktionsSchritte = [
      {
        type: 'ai_classify',
        sourceKey: 'zeilen',
        resultKey: 'zeilen',
        textColumn: 'text',
        categories: ['A', 'B'],
        resultColumn: 'kategorie',
      },
    ];
    chatAntwort = { text: '[{"index":0,"category":"A"}]' };
    await runAction(APP, 12, {
      context: kontext(),
      isAdmin: false,
      username: 'bearbeiter',
      input: { vars: { zeilen: [{ text: 'x' }] } },
    });
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'bearbeiter', appId: APP, actionId: 12, kind: 'enrich' }),
    ]);
  });

  it('Dokument-Extraktion zählt als `extract`', async () => {
    aktionsSchritte = [
      {
        type: 'ai_vision_extract',
        sourceKey: 'scan',
        resultKey: 'felder',
        schema: { betrag: 'number' },
      },
    ];
    chatAntwort = { text: '{"betrag": 12}' };
    const result = await runAction(APP, 12, {
      context: kontext(),
      isAdmin: false,
      username: 'bearbeiter',
      input: { vars: { scan: { base64: 'iVBORw0KGgo=', mimeType: 'image/png' } } },
    });
    expect(result.status).toBe('success');
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'bearbeiter', actionId: 12, kind: 'extract' }),
    ]);
  });

  it('eine Aktion öffnet ihre eigene Klammer — auch wenn der Bau-Agent sie aufruft', async () => {
    aktionsSchritte = [{ type: 'ai_generate', prompt: 'p', resultKey: 'text' }];
    await runWithCostBearer({ bearer: 'verwalterin', runId: 77 }, () =>
      runAction(APP, 12, {
        context: kontext(),
        isAdmin: true,
        username: 'verwalterin',
        input: {},
      })
    );
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'verwalterin', runId: null, actionId: 12 }),
    ]);
  });
});

// ── Entry point 3: workflow engine (schedule, event, resume) ────────────────────────────────
describe('Workflows: `started_by` und die Workflow-Kennung tragen die Kosten', () => {
  it('ein Zeitplan-Lauf zahlt als `system:cron`', async () => {
    workflowKonfig = {
      steps: [
        { type: 'ai_completion', prompt: 'p', resultKey: 'r' },
        {
          type: 'ai_classify',
          sourceKey: 'zeilen',
          resultKey: 'k',
          textColumn: 'text',
          categories: ['A'],
          resultColumn: 'c',
        },
      ],
    };
    const r = await startWorkflow(3, {
      startedBy: 'system:cron',
      initialVars: { zeilen: [{ text: 'x' }] },
    });
    expect(r.status).toBe('success');
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'system:cron', workflowId: 3, appId: null, kind: 'step' }),
      expect.objectContaining({ bearer: 'system:cron', workflowId: 3, kind: 'enrich' }),
    ]);
  });

  it('ein fortgesetzter Lauf zahlt weiter, wer ihn gestartet hat — nicht, wer freigibt', async () => {
    const pos = { x: 0, y: 0 };
    workflowKonfig = {
      nodes: [
        { id: 'start', type: 'start', position: pos },
        { id: 'n0', type: 'approval', message: 'Freigeben?', position: pos },
        { id: 'n1', type: 'ai_completion', prompt: 'p', resultKey: 'r', position: pos },
      ],
      edges: [
        { id: 'e0', source: 'start', target: 'n0', sourceHandle: 'out' },
        { id: 'e1', source: 'n0', target: 'n1', sourceHandle: 'approved' },
      ],
    };
    wartenderLauf = {
      workflow_id: 3,
      status: 'waiting',
      started_by: 'system:event:rechnung',
      resume_state: {
        stack: [],
        visited: ['start', 'n0'],
        index: 1,
        pausedNodeId: 'n0',
        pausedNodeType: 'approval',
        vars: {},
      },
    };
    const r = await resumeWorkflowRun(31, 'approved', 'chefin');
    expect(r.status).toBe('success');
    expect(zeilen()).toEqual([
      expect.objectContaining({ bearer: 'system:event:rechnung', workflowId: 3, kind: 'step' }),
    ]);
  });
});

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
