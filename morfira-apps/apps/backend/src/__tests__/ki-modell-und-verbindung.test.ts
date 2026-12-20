import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';

/**
 * The configuration chooses the model and connection of the runtime AI, not the viewer (ADR 0172).
 *
 * Previously `/ai/chat`, `/ai/chat/stream` and `/ai/council` took the `model` from the request
 * body, and `resolveLlm` looked up the connection `@<slug>/…` instance-wide: a viewer of app A thus
 * ran over the connection of app B — with its key and at its expense —, and anyone could choose
 * any model of any connection. The guard checks both bolts: the connection (only global or the
 * app's own) and the model (only what the template of the named element allows).
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const runChat = vi.fn();
const runChatStream = vi.fn();
vi.mock('../services/ai/chat.js', () => ({ runChat, runChatStream }));
const runCouncil = vi.fn();
vi.mock('../services/ai/council.js', () => ({ runCouncil }));

vi.mock('../services/ai/llm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiConfigured: vi.fn().mockResolvedValue(true),
}));

const resolveSecretMock = vi.fn().mockResolvedValue('schluessel');
vi.mock('../services/secrets/index.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveSecret: resolveSecretMock,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { resolveLlm } = await import('../services/ai/llm-connections.js');

const app = createApp();
const nutzer = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'verwalter' : 'betrachter',
    displayName: 'Nutzer',
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: false,
  });
const BETRACHTER = nutzer(false);
const ADMIN = nutzer(true);

const FRAGE = [{ role: 'user', content: 'Was steht an?' }];

interface ElementZeile {
  id: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: null;
}
const element = (element_type: string, config: Record<string, unknown>): ElementZeile => ({
  id: 9,
  element_type,
  ref_name: 'ki',
  config,
  data_source: null,
});

let verbindungen: Array<Record<string, unknown>> = [];
let elemente: ElementZeile[] = [];
let variablen: Array<{ key: string; value: string }> = [];

beforeEach(() => {
  verbindungen = [];
  elemente = [];
  variablen = [];
  queryMock.mockReset().mockImplementation((sql: string, params: unknown[] = []) => {
    if (ROLLEN_ABFRAGE.test(sql)) return alsMitglied();
    if (/application_page_element/i.test(sql)) {
      const ids = (params[2] as number[] | undefined) ?? [];
      const rows = elemente.filter((e) => ids.length === 0 || ids.includes(e.id));
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (/application_variable/i.test(sql)) {
      return Promise.resolve({ rows: variablen, rowCount: variablen.length });
    }
    if (/llm_connection/i.test(sql)) {
      const slug = params[0];
      const rows =
        typeof slug === 'string' ? verbindungen.filter((c) => c['slug'] === slug) : verbindungen;
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
  runChat.mockReset().mockResolvedValue({ reply: 'ok' });
  runChatStream.mockReset().mockResolvedValue({ reply: 'ok' });
  runCouncil.mockReset().mockResolvedValue({ answer: 'ok', council: {} });
  resolveSecretMock.mockClear();
});

const post = (pfad: string, body: Record<string, unknown>, token = BETRACHTER) =>
  request(app).post(`/api/apps/3${pfad}`).set('Authorization', `Bearer ${token}`).send(body);

/** With which model the server actually called the language model. */
const gerufenesModell = () => (runChat.mock.calls[0]?.[0] as { model?: string } | undefined)?.model;

describe('Verbindung: nur die globalen und die eigenen der App (ADR 0172)', () => {
  const verbindung = (slug: string, app_id: number | null) => ({
    id: app_id ?? 1,
    app_id,
    name: slug,
    slug,
    provider: 'openai-compatible',
    config: { baseUrl: 'https://llm.example.test/v1' },
    secret_ref: 'db:LLM_KEY',
    is_active: true,
  });

  it('meldet die Verbindung einer fremden App wie eine, die es nicht gibt — ohne ihr Geheimnis zu lesen', async () => {
    verbindungen = [verbindung('fremd', 8)];
    await expect(resolveLlm('@fremd/teures-modell', 3)).rejects.toMatchObject({
      statusCode: 503,
      code: 'AI_NOT_CONFIGURED',
      message: expect.stringContaining('does not exist'),
    });
    expect(
      resolveSecretMock,
      'der Schlüssel der fremden App bleibt unberührt'
    ).not.toHaveBeenCalled();
  });

  it('lässt die eigene und die globale Verbindung zu', async () => {
    verbindungen = [verbindung('eigen', 3), verbindung('global', null)];
    await expect(resolveLlm('@eigen/modell-a', 3)).resolves.toMatchObject({ model: 'modell-a' });
    await expect(resolveLlm('@global/modell-b', 3)).resolves.toMatchObject({ model: 'modell-b' });
  });

  it('übergeht eine Standardverbindung, die einer anderen App gehört', async () => {
    verbindungen = [verbindung('fremd', 8)];
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      if (ROLLEN_ABFRAGE.test(sql)) return alsMitglied();
      if (/instance_setting/i.test(sql) && params[0] === 'ai.default_connection') {
        return Promise.resolve({ rows: [{ value: 'fremd' }], rowCount: 1 });
      }
      if (/llm_connection/i.test(sql)) {
        const slug = params[0];
        // The scope's list does not know the foreign connection (app_id = $1 OR app_id IS NULL).
        const rows = typeof slug === 'string' ? verbindungen.filter((c) => c['slug'] === slug) : [];
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    await expect(resolveLlm(undefined, 3)).rejects.toMatchObject({ statusCode: 503 });
  });
});

describe('Modell: nur, was die Vorlage des Elements erlaubt (ADR 0172)', () => {
  it('weist ein Modell ohne Element ab und ruft das Sprachmodell nicht', async () => {
    const res = await post('/ai/chat', { messages: FRAGE, model: '@fremd/teures-modell' });
    expect(res.status).toBe(403);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('weist es auch im Streaming-Weg ab — vor dem Öffnen des Streams', async () => {
    const res = await post('/ai/chat/stream', { messages: FRAGE, model: '@fremd/teures-modell' });
    expect(res.status).toBe(403);
    expect(res.headers['content-type']).not.toContain('text/event-stream');
    expect(runChatStream).not.toHaveBeenCalled();
  });

  it('nimmt das Modell an, das das Element wörtlich konfiguriert', async () => {
    elemente = [element('ai-chat', { model: '@global/modell-a' })];
    const res = await post('/ai/chat', {
      messages: FRAGE,
      model: '@global/modell-a',
      pageId: 2,
      elementId: 9,
    });
    expect(res.status).toBe(200);
    expect(gerufenesModell()).toBe('@global/modell-a');
  });

  it('weist ein anderes Modell als das konfigurierte ab', async () => {
    elemente = [element('ai-summary', { model: '@global/modell-a' })];
    const res = await post('/ai/chat', {
      messages: FRAGE,
      model: '@global/modell-teuer',
      pageId: 2,
      elementId: 9,
    });
    expect(res.status).toBe(403);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('lässt ein Auswahlfeld das Modell wählen — aber nur hinter der festen Verbindung', async () => {
    elemente = [element('ai-chat', { model: '@global/${page.elements.auswahl.value}' })];
    const gewaehlt = await post('/ai/chat', {
      messages: FRAGE,
      model: '@global/modell-b',
      pageId: 2,
      elementId: 9,
    });
    expect(gewaehlt.status).toBe(200);
    expect(gerufenesModell()).toBe('@global/modell-b');

    runChat.mockClear();
    const andereVerbindung = await post('/ai/chat', {
      messages: FRAGE,
      model: '@fremd/modell-b',
      pageId: 2,
      elementId: 9,
    });
    expect(andereVerbindung.status).toBe(403);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('setzt App-Variablen der Vorlage mit dem Wert des Servers ein (Wissens-Element)', async () => {
    variablen = [{ key: 'WISSENS_SETUP', value: '@global/wissen-fragen' }];
    elemente = [element('knowledge', { knowledgeBase: '${app.WISSENS_SETUP}' })];
    const passend = await post('/ai/chat', {
      messages: FRAGE,
      model: '@global/wissen-fragen',
      pageId: 2,
      elementId: 9,
    });
    expect(passend.status).toBe(200);

    runChat.mockClear();
    const untergeschoben = await post('/ai/chat', {
      messages: FRAGE,
      model: '@global/modell-teuer',
      pageId: 2,
      elementId: 9,
    });
    expect(untergeschoben.status).toBe(403);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('erlaubt kein Modell über ein Element, das keines konfiguriert', async () => {
    elemente = [element('ai-chat', { contextSources: [] })];
    const res = await post('/ai/chat', {
      messages: FRAGE,
      model: '@global/modell-a',
      pageId: 2,
      elementId: 9,
    });
    expect(res.status).toBe(403);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('bindet auch das Council an sein Element', async () => {
    const ohne = await post('/ai/council', { question: 'Frage?', model: '@global/rat' });
    expect(ohne.status).toBe(403);
    expect(runCouncil).not.toHaveBeenCalled();

    elemente = [element('council', { model: '@global/rat' })];
    const fremdesSetup = await post('/ai/council', {
      question: 'Frage?',
      model: '@global/anderer-rat',
      pageId: 2,
      elementId: 9,
    });
    expect(fremdesSetup.status).toBe(403);
    expect(runCouncil).not.toHaveBeenCalled();

    const mit = await post('/ai/council', {
      question: 'Frage?',
      model: '@global/rat',
      pageId: 2,
      elementId: 9,
    });
    expect(mit.status).toBe(200);
    expect((runCouncil.mock.calls[0]?.[0] as { model: string }).model).toBe('@global/rat');
  });

  it('nimmt am Chat kein Council-Element als Modellquelle', async () => {
    elemente = [element('council', { model: '@global/rat' })];
    const res = await post('/ai/chat', {
      messages: FRAGE,
      model: '@global/rat',
      pageId: 2,
      elementId: 9,
    });
    expect(res.status).toBe(400);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('ohne Modell im Körper bleibt alles wie bisher (Tabellen-KI)', async () => {
    const res = await post('/ai/chat', { messages: FRAGE });
    expect(res.status).toBe(200);
    expect(gerufenesModell()).toBeUndefined();
  });

  it('lässt einen globalen Admin frei wählen — er legt Verbindungen und Elemente selbst an', async () => {
    const res = await post('/ai/chat', { messages: FRAGE, model: '@global/modell-x' }, ADMIN);
    expect(res.status).toBe(200);
    expect(gerufenesModell()).toBe('@global/modell-x');
  });
});
