import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { aiAgentRunSchema, aiRuntimeChatSchema } from '@morfira/zod-schemas';

/**
 * Runtime AI with a length limit and cost record, trial queries read-only (ADR 0176).
 *
 * What is tested is **what** happens — whether the model is called, whether an `ai_run` row is
 * created and how the database is addressed —, not just the status.
 */

const queryMock = vi.fn();
const queryReadOnlyMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: queryReadOnlyMock,
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const runChat = vi.fn();
const runChatStream = vi.fn();
vi.mock('../services/ai/chat.js', () => ({ runChat, runChatStream }));

const runCouncil = vi.fn();
vi.mock('../services/ai/council.js', () => ({ runCouncil }));

const runSkillAgent = vi.fn();
vi.mock('../services/ai/runtime-agent.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runSkillAgent,
}));
vi.mock('../services/ai/skill-tools.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  buildSkillTools: vi.fn().mockResolvedValue([]),
}));

vi.mock('../services/ai/llm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiConfigured: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
await import('../services/workflows/steps.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');

const app = createApp();
const token = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'verwalterin' : 'nutzerin',
    displayName: 'x',
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

const FRAGE = [{ role: 'user', content: 'Wie viele Posten sind offen?' }];

/** The `INSERT INTO app.ai_run` calls with their parameters. */
function laufZeilen(): unknown[][] {
  return queryMock.mock.calls
    .filter(([sql]) => typeof sql === 'string' && /INSERT INTO app\.ai_run/.test(sql))
    .map(([, params]) => params as unknown[]);
}

beforeEach(() => {
  queryMock.mockReset().mockImplementation((sql: string) => {
    if (/INSERT INTO app\.ai_run/.test(sql)) return Promise.resolve({ rows: [{ id: 77 }] });
    if (/application_user_role/.test(sql)) {
      return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  queryReadOnlyMock.mockReset().mockResolvedValue({ rows: [{ n: 1 }], rowCount: 1 });
  connectMock.mockReset();
  runChat.mockReset().mockResolvedValue({
    reply: 'drei',
    usage: { inputTokens: 12, outputTokens: 3 },
  });
  runChatStream.mockReset().mockResolvedValue({ reply: 'drei' });
  runCouncil.mockReset().mockResolvedValue({ answer: 'a', council: {} });
  runSkillAgent.mockReset().mockResolvedValue({
    reply: 'erledigt',
    toolCalls: [{ name: 'posten_anlegen', input: { titel: 'vertraulich' } }],
    iterations: 2,
  });
});

describe('Längengrenzen der Laufzeit-KI (ADR 0176)', () => {
  // Fixed numbers instead of the exported constants: the guard is meant to pin the limit itself,
  // not just that schema and constant agree (50,000 per message, 100,000 in total).
  const JE_NACHRICHT = 50_000;
  const GESAMT = 100_000;
  const nachricht = (laenge: number) => ({ role: 'user' as const, content: 'x'.repeat(laenge) });

  it('weist eine zu lange Einzelnachricht ab', () => {
    const body = { messages: [nachricht(JE_NACHRICHT + 1)] };
    expect(aiRuntimeChatSchema.safeParse(body).success).toBe(false);
    expect(aiAgentRunSchema.safeParse(body).success).toBe(false);
  });

  it('weist zu viel Text in Summe ab, auch wenn jede Nachricht passt', () => {
    const einzeln = GESAMT / 2;
    const body = { messages: [nachricht(einzeln), nachricht(einzeln), nachricht(10)] };
    expect(aiRuntimeChatSchema.safeParse(body).success).toBe(false);
    expect(aiAgentRunSchema.safeParse(body).success).toBe(false);
  });

  it('lässt einen gewöhnlichen Verlauf durch', () => {
    const body = {
      messages: [nachricht(2000), { role: 'assistant', content: 'ok' }, nachricht(50)],
    };
    expect(aiRuntimeChatSchema.safeParse(body).success).toBe(true);
  });

  it('die Route ruft das Modell bei Überlänge gar nicht erst', async () => {
    const res = await request(app)
      .post('/api/apps/3/ai/chat')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ messages: [nachricht(JE_NACHRICHT + 1)] });

    expect(res.status).toBe(400);
    expect(runChat).not.toHaveBeenCalled();
  });
});

describe('Kostennachweis der Laufzeit-KI in ai_run (ADR 0176)', () => {
  it('/ai/chat legt einen Lauf an und trägt den Verbrauch nach — ohne Wortlaut', async () => {
    const res = await request(app)
      .post('/api/apps/3/ai/chat')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ messages: FRAGE });

    expect(res.status).toBe(200);
    const [zeile] = laufZeilen();
    expect(zeile?.[0], 'App').toBe(3);
    expect(zeile?.[1], 'Nutzer').toBe('nutzerin');
    expect(zeile?.[2], 'Art').toBe('chat');
    expect(zeile?.[3], 'kein Wortlaut der Frage').toBe('');

    const nachtrag = queryMock.mock.calls.find(([sql]) => /UPDATE app\.ai_run SET/.test(sql));
    const params = nachtrag?.[1] as unknown[];
    expect(params[0]).toBe(77);
    expect(params[4], 'Eingabe-Tokens').toBe(12);
    expect(params[5], 'Ausgabe-Tokens').toBe(3);
    expect(params[7], 'keine gespeicherte Antwort').toBeNull();
  });

  it('/ai/chat/stream legt ebenfalls einen Lauf an', async () => {
    await request(app)
      .post('/api/apps/3/ai/chat/stream')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ messages: FRAGE });

    expect(laufZeilen().map((z) => z[2])).toEqual(['chat']);
  });

  it('/ai/council legt einen Lauf mit dem Modell an', async () => {
    // As admin: since ADR 0172 the route accepts a free council model without an element only from
    // global admins — here it is only about the record in `ai_run`.
    const res = await request(app)
      .post('/api/apps/3/ai/council')
      .set('Authorization', `Bearer ${token(true)}`)
      .send({ question: 'Welche Variante?', model: 'gremium' });

    expect(res.status).toBe(200);
    const [zeile] = laufZeilen();
    expect(zeile?.[2]).toBe('council');
    expect(zeile?.[4]).toBe('gremium');
  });

  it('/ai/agent legt einen Lauf an, Werkzeuge nur mit Namen', async () => {
    const res = await request(app)
      .post('/api/apps/3/ai/agent')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ messages: FRAGE });

    expect(res.status).toBe(200);
    expect(laufZeilen()[0]?.[2]).toBe('skill');
    const nachtrag = queryMock.mock.calls.find(([sql]) => /UPDATE app\.ai_run SET/.test(sql));
    const werkzeuge = JSON.parse((nachtrag?.[1] as unknown[])[3] as string) as unknown[];
    expect(werkzeuge).toEqual([{ name: 'posten_anlegen', input: null }]);
  });

  it('ein gescheiterter Aufruf hinterlässt seinen Lauf mit Grund', async () => {
    runChat.mockRejectedValueOnce(new Error('Anbieter nicht erreichbar'));
    await request(app)
      .post('/api/apps/3/ai/chat')
      .set('Authorization', `Bearer ${token(false)}`)
      .send({ messages: FRAGE });

    const nachtrag = queryMock.mock.calls.find(([sql]) => /UPDATE app\.ai_run SET/.test(sql));
    expect((nachtrag?.[1] as unknown[])[2]).toBe('error');
  });
});

describe('Probe-Abfragen laufen lesend (ADR 0176)', () => {
  it('test-query nutzt die READ-ONLY-Transaktion statt einer Pool-Verbindung mit SET', async () => {
    const res = await request(app)
      .post('/api/admin/test-query')
      .set('Authorization', `Bearer ${token(true)}`)
      .send({ appId: 3, query: 'SELECT 1 AS n' });

    expect(res.status).toBe(200);
    expect(queryReadOnlyMock).toHaveBeenCalledWith('SELECT 1 AS n', [], 5000, expect.anything());
    expect(
      connectMock,
      'keine Pool-Verbindung, deren Timeout verstellt würde'
    ).not.toHaveBeenCalled();
  });

  it('der Workflow-Schritt query liest in einer READ-ONLY-Transaktion', async () => {
    const handler = getWorkflowStepHandler('query');
    const vars: Record<string, unknown> = {};
    await handler!(
      { id: 'q', type: 'query', targetAppId: 3, query: 'SELECT 1 AS n', resultKey: 'r' } as never,
      {
        context: {} as never,
        vars,
        username: 'system:test',
        workflowId: 1,
        runId: 1,
        callStack: [],
      } as never
    );

    expect(queryReadOnlyMock).toHaveBeenCalledTimes(1);
    expect(queryMock.mock.calls.some(([sql]) => sql === 'SELECT 1 AS n')).toBe(false);
    expect(vars['r']).toEqual([{ n: 1 }]);
  });
});
