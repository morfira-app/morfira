import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';

/**
 * Context sources of the runtime AI come from the stored element configuration (ADR 0162).
 *
 * Previously `/ai/chat` took the `contextSources` from the request body and ran them with the
 * server's permissions: every viewer of any app thereby had read access to the whole platform
 * database — the same bug as audit S-15, at a second entry point. This test is the guard for it:
 * it checks not just the status but **what** `runChat` was called with, and for an ordinary
 * viewer, not for an admin.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const runChat = vi.fn();
const runChatStream = vi.fn();
vi.mock('../services/ai/chat.js', () => ({ runChat, runChatStream }));

vi.mock('../services/ai/llm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiConfigured: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
/** An ordinary viewer — exactly the one for whom the old gap stood open. */
const token = signToken({
  userId: 1,
  username: 'betrachter',
  displayName: 'Betrachter',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

const GESPEICHERT = [{ type: 'sql', query: 'SELECT titel FROM projekte', label: 'Projekte' }];
const UNTERGESCHOBEN = [{ type: 'sql', query: 'SELECT * FROM app.application_secret' }];
const FRAGE = [{ role: 'user', content: 'Was steht an?' }];

interface ElementZeile {
  id: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: null;
}

const kiElement = (config: Record<string, unknown>, typ = 'ai-chat'): ElementZeile => ({
  id: 9,
  element_type: typ,
  ref_name: 'chat',
  config,
  data_source: null,
});

/** Answers the role question (viewer) and the app-bound element lookup; everything else stays empty. */
function db(elemente: ElementZeile[], fragmente: { name: string; config: unknown }[] = []) {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (ROLLEN_ABFRAGE.test(sql)) return alsMitglied();
    if (/application_page_element/i.test(sql)) {
      const ids = (params[2] as number[] | undefined) ?? [];
      const rows = elemente.filter((e) => ids.length === 0 || ids.includes(e.id));
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (/application_fragment/i.test(sql)) {
      return Promise.resolve({ rows: fragmente, rowCount: fragmente.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const chat = (body: Record<string, unknown>) =>
  request(app).post('/api/apps/3/ai/chat').set('Authorization', `Bearer ${token}`).send(body);

beforeEach(() => {
  queryMock.mockReset();
  db([]); // the user is a viewer of the app (ADR 0299), otherwise everything stays empty
  runChat.mockReset().mockResolvedValue({ reply: 'ok' });
  runChatStream.mockReset().mockResolvedValue({ reply: 'ok' });
});

describe('Laufzeit-KI: Kontextquellen nur aus der Konfiguration (ADR 0162)', () => {
  it('weist Kontextquellen im Anfragekörper ab und ruft das Modell nicht', async () => {
    db([kiElement({ contextSources: GESPEICHERT })]);
    const res = await chat({ messages: FRAGE, contextSources: UNTERGESCHOBEN });

    expect(res.status).toBe(400);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('weist sie auch im Streaming-Weg ab — vor dem Öffnen des Streams', async () => {
    db([kiElement({ contextSources: GESPEICHERT })]);
    const res = await request(app)
      .post('/api/apps/3/ai/chat/stream')
      .set('Authorization', `Bearer ${token}`)
      .send({ messages: FRAGE, contextSources: UNTERGESCHOBEN, pageId: 2, elementId: 9 });

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).not.toContain('text/event-stream');
    expect(runChatStream).not.toHaveBeenCalled();
  });

  it('lädt die gespeicherten Quellen des genannten Elements', async () => {
    db([kiElement({ contextSources: GESPEICHERT })]);
    const res = await chat({ messages: FRAGE, pageId: 2, elementId: 9 });

    expect(res.status).toBe(200);
    const [opts] = runChat.mock.calls[0] as [{ contextSources?: unknown }];
    expect(opts.contextSources, 'ausgeführt wird, was gespeichert ist').toEqual(GESPEICHERT);
  });

  it('prüft das Element gegen die App — ein fremdes Element endet als 404', async () => {
    // The lookup joins on `page.app_id`; for a foreign app it returns no row.
    db([]);
    const res = await chat({ messages: FRAGE, pageId: 2, elementId: 9 });

    expect(res.status).toBe(404);
    expect(runChat).not.toHaveBeenCalled();
    const lookup = queryMock.mock.calls.find(([sql]) => /application_page_element/i.test(sql));
    expect(lookup?.[0], 'der Lookup ist an die App gebunden').toMatch(/p\.app_id = \$2/);
    // Since ADR 0336 the lookup reads all elements of the page (permissions inherit from the container) and narrows
    // down to the element afterwards — it stays bound to page and app.
    expect(lookup?.[1]).toEqual([2, 3]);
  });

  it('nimmt nur KI-Elemente als Quelle — eine Tabelle ist keine', async () => {
    db([kiElement({ contextSources: GESPEICHERT }, 'table')]);
    const res = await chat({ messages: FRAGE, pageId: 2, elementId: 9 });

    expect(res.status).toBe(400);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('ohne Element gibt es keine Kontextquellen (Tabellen-KI, Wissens-Element)', async () => {
    const res = await chat({ messages: FRAGE });

    expect(res.status).toBe(200);
    const [opts] = runChat.mock.calls[0] as [{ contextSources?: unknown }];
    expect(opts.contextSources).toBeUndefined();
  });

  it('verlangt pageId und elementId gemeinsam', async () => {
    const res = await chat({ messages: FRAGE, elementId: 9 });
    expect(res.status).toBe(400);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('meldet eine ungültige gespeicherte Konfiguration laut, statt ohne Daten zu antworten', async () => {
    db([kiElement({ contextSources: [{ type: 'irgendwas' }] })]);
    const res = await chat({ messages: FRAGE, pageId: 2, elementId: 9 });

    expect(res.status).toBe(400);
    expect(runChat).not.toHaveBeenCalled();
  });

  it('findet auch ein KI-Element, das ein Fragment einbringt (negative Kennung)', async () => {
    const traeger: ElementZeile = {
      id: 5,
      element_type: 'fragment',
      ref_name: 'block',
      config: { fragmentName: 'ki-block' },
      data_source: null,
    };
    const fragment = {
      name: 'ki-block',
      config: {
        elements: [
          { element_type: 'text', ref_name: 'kopf', config: {}, data_source: null },
          {
            element_type: 'ai-summary',
            ref_name: 'zusammenfassung',
            config: { contextSources: GESPEICHERT },
            data_source: null,
          },
        ],
      },
    };
    db([traeger], [fragment]);
    // Second child of the fragment in element 5: -(5 * 100 + 1 + 1) = -502 (ADR 0062).
    const res = await chat({ messages: FRAGE, pageId: 2, elementId: -502 });

    expect(res.status).toBe(200);
    const [opts] = runChat.mock.calls[0] as [{ contextSources?: unknown }];
    expect(opts.contextSources).toEqual(GESPEICHERT);
  });
});
