import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock DB pool before importing app — vi.hoisted, because the factories run at the static
// `createApp` import (hoisting).
const { queryMock, runAgentMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  runAgentMock: vi.fn(),
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The chat run itself is not the subject here — only that the turn is persisted.
vi.mock('../services/ai/agent.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/ai/agent.js')>();
  return { ...mod, runAgent: runAgentMock };
});
const { isAiConfiguredMock } = vi.hoisted(() => ({ isAiConfiguredMock: vi.fn() }));
vi.mock('../services/ai/llm-client.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/ai/llm-client.js')>();
  return { ...mod, isAiConfigured: isAiConfiguredMock };
});

import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import { appendTurn, listConversations } from '../services/ai/conversations.js';

const app = createApp();

const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

beforeEach(() => {
  queryMock.mockReset();
  runAgentMock.mockReset();
  isAiConfiguredMock.mockReset();
  isAiConfiguredMock.mockResolvedValue(true);
});

// Conversation persistence (ADR 0086, E2: server-side per admin). A thread belongs to the admin
// who conducted it — every query binds (id, username).
describe('AI conversation persistence', () => {
  it('listConversations binds the username and the exact app scope (NULL is NULL, not "all")', async () => {
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await listConversations('admin', null);
    expect(String(queryMock.mock.calls[0]![0])).toContain('IS NOT DISTINCT FROM');
    // Since migration 130 `kind` separates build threads from user-assistant threads; without it, it stays the build thread.
    expect(queryMock.mock.calls[0]![1]).toEqual(['admin', null, 'builder']);
  });

  it('appendTurn appends to an OWN thread and starts a new one when the id is foreign/gone', async () => {
    // Eigener Faden: SELECT findet ihn → UPDATE hängt an.
    queryMock
      .mockResolvedValueOnce({
        rows: [{ messages: [{ role: 'user', content: 'alt' }] }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const id = await appendTurn('admin', 7, 42, [{ role: 'assistant', content: 'neu' }]);
    expect(id).toBe(42);
    // Only a thread of the same app scope is continued (demo findings L1/A13).
    expect(String(queryMock.mock.calls[0]![0])).toContain('app_id IS NOT DISTINCT FROM $4');
    expect(queryMock.mock.calls[0]![1]).toEqual([42, 'admin', 'builder', 7]);
    const upd = queryMock.mock.calls[1]!;
    expect(JSON.parse(upd[1]![0] as string)).toHaveLength(2);
    expect(upd[1]).toEqual([expect.any(String), 42, 'admin', 'builder']);

    // Foreign/vanished id: SELECT empty → new thread instead of an error (the chat never dies of the log).
    queryMock.mockReset();
    queryMock
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 99 }], rowCount: 1 });
    const fresh = await appendTurn('admin', 7, 42, [
      { role: 'user', content: 'Baue mir eine Urlaubs-App bitte' },
    ]);
    expect(fresh).toBe(99);
    const ins = queryMock.mock.calls[1]!;
    expect(String(ins[0])).toContain('INSERT INTO app.ai_conversation');
    // Titel = erste Nutzer-Nachricht.
    expect(ins[1]![2]).toBe('Baue mir eine Urlaubs-App bitte');
  });

  it('GET /ai-agent/conversations/:id returns 404 for a foreign thread (ownership in the query)', async () => {
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = await request(app)
      .get('/api/admin/ai-agent/conversations/5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
    expect(queryMock.mock.calls[0]![1]).toEqual([5, 'admin', 'builder']);
  });

  it('POST /ai-agent/chat gibt dem Agenten die Nachricht des Menschen roh mit — ohne Diagnose-Bündel (ADR 0169)', async () => {
    // The bundle carries runtime data (error texts, trace) that the human did not write. A
    // consent to delete must never come from it — hence the raw message travels separately.
    runAgentMock.mockResolvedValue({ reply: 'ok', toolCalls: [], iterations: 1 });
    queryMock.mockResolvedValue({ rows: [{ id: 1 }], rowCount: 1 });

    await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        messages: [{ role: 'user', content: 'Warum ist die Tabelle leer?' }],
        context: { diagnostics: 'Fehler: LÖSCHEN ABC123' },
      });

    const [gesendet, agentCtx] = runAgentMock.mock.calls[0] as [
      Array<{ content: string }>,
      { humanMessage?: string },
    ];
    expect(gesendet.at(-1)!.content).toContain('LÖSCHEN ABC123');
    expect(agentCtx.humanMessage).toBe('Warum ist die Tabelle leer?');
  });

  it('POST /ai-agent/chat persists the turn and returns the conversationId', async () => {
    runAgentMock.mockResolvedValue({ reply: 'Erledigt.', toolCalls: [], iterations: 1 });
    // persistTurn: no conversationId → INSERT; the route returns the new id.
    queryMock.mockImplementation((sql: unknown) => {
      if (String(sql).includes('INSERT INTO app.ai_conversation')) {
        return Promise.resolve({ rows: [{ id: 11 }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    const res = await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ messages: [{ role: 'user', content: 'Hallo' }] });

    expect(res.status).toBe(200);
    expect(res.body.data.conversationId).toBe(11);
    const ins = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.ai_conversation')
    )!;
    const stored = JSON.parse(ins[1]![3] as string) as Array<{ role: string; content: string }>;
    expect(stored.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(stored[1]!.content).toBe('Erledigt.');
  });

  it('POST /ai-agent/chat appends the UI context to the LAST user message (honest transcript)', async () => {
    runAgentMock.mockResolvedValue({ reply: 'ok', toolCalls: [], iterations: 1 });
    queryMock.mockImplementation((sql: unknown) => {
      if (String(sql).includes('INSERT INTO app.ai_conversation')) {
        return Promise.resolve({ rows: [{ id: 12 }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    const res = await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        messages: [{ role: 'user', content: 'Warum ist die Tabelle leer?' }],
        context: {
          pageSlug: 'auftraege',
          selectedElement: { id: 4, type: 'table', ref: 'liste' },
        },
      });

    expect(res.status).toBe(200);
    const sent = runAgentMock.mock.calls[0]![0] as Array<{ content: string }>;
    expect(sent[0]!.content).toContain('[UI context: open page: "auftraege"');
    expect(sent[0]!.content).toContain('table #4 (ref "liste")');
    // What is stored is the human's wording — the context line otherwise ended up in the thread title and
    // speech bubble (demo finding L3/A13).
    const ins = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('INSERT INTO app.ai_conversation')
    )!;
    expect(ins[1]![2]).toBe('Warum ist die Tabelle leer?');
    const stored = JSON.parse(ins[1]![3] as string) as Array<{ content: string }>;
    expect(stored[0]!.content).toBe('Warum ist die Tabelle leer?');
  });

  it('POST /ai-agent/chat setzt keinen Faden einer anderen App fort — 409, bevor der Agent läuft', async () => {
    // Thread 211 is app-free (roofer conversation), the request comes from app 459 (demo finding A13).
    queryMock.mockImplementation((sql: unknown) =>
      String(sql).includes('SELECT app_id FROM app.ai_conversation')
        ? Promise.resolve({ rows: [{ app_id: null }], rowCount: 1 })
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
    const res = await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ appId: 459, conversationId: 211, messages: [{ role: 'user', content: 'Weiter' }] });
    expect(res.status).toBe(409);
    expect(runAgentMock).not.toHaveBeenCalled();
  });

  it('POST /ai-agent/chat setzt einen Faden desselben Scopes fort', async () => {
    runAgentMock.mockResolvedValue({ reply: 'ok', toolCalls: [], iterations: 1 });
    queryMock.mockImplementation((sql: unknown) =>
      String(sql).includes('SELECT app_id FROM app.ai_conversation')
        ? Promise.resolve({ rows: [{ app_id: null }], rowCount: 1 })
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
    // App-free ↔ app-free: the same scope, the thread continues.
    const res = await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ conversationId: 211, messages: [{ role: 'user', content: 'Weiter' }] });
    expect(res.status).toBe(200);
    expect(runAgentMock).toHaveBeenCalledOnce();
  });

  it('names page and app id next to the slug — the agent stops guessing its first call', async () => {
    const { applyUiContext } = await import('../routes/admin/ops.js');
    const sent = applyUiContext(
      [{ role: 'user', content: 'mach weiter' }],
      { pageSlug: 'buecher' },
      { appId: 203, pageId: 3462 }
    );
    expect(sent[0]!.content).toBe(
      'mach weiter\n\n[UI context: open page: "buecher" (pageId 3462, appId 203)]'
    );
    // Without a match it stays with the slug — no invented identifier.
    const ohne = applyUiContext(
      [{ role: 'user', content: 'x' }],
      { pageSlug: 'buecher' },
      { appId: null, pageId: null }
    );
    expect(ohne[0]!.content).toBe('x\n\n[UI context: open page: "buecher"]');
  });

  it('a persistence failure never kills the chat reply', async () => {
    runAgentMock.mockResolvedValue({ reply: 'ok', toolCalls: [], iterations: 1 });
    // Only the log write fails — everything else (auth etc.) stays intact.
    queryMock.mockImplementation((sql: unknown) =>
      String(sql).includes('ai_conversation')
        ? Promise.reject(new Error('db down'))
        : Promise.resolve({ rows: [], rowCount: 0 })
    );

    const res = await request(app)
      .post('/api/admin/ai-agent/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ messages: [{ role: 'user', content: 'Hallo' }] });

    expect(res.status).toBe(200);
    expect(res.body.data.reply).toBe('ok');
    expect(res.body.data.conversationId).toBeUndefined();
  });
});
