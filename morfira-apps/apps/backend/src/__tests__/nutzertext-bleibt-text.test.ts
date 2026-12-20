import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { ROLLEN_ABFRAGE, alsMitglied } from './helpers/rolle.js';

/**
 * Guard for ADR 0184: **User text is never evaluated as a token template on the server.**
 *
 * The council element's question was resolved by the browser — and by `runCouncil` a second time. A value
 * from an input field that itself contained `${…}` was evaluated on the server in the process:
 * type `${app.MANDANT}` into a text field, and the app variable showed up in the prompt (the same
 * class of finding as ADR 0173). The runtime agent has the same pattern one level deeper: the
 * model's tool inputs were resolved as macro params, and the `vars` went back to the model as a
 * tool result.
 *
 * What is checked is **what arrives at the model** — not which function was called.
 */

const queryMock = vi.fn();
const clientQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const createChatMessage = vi.fn();
vi.mock('../services/ai/llm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isAiConfigured: vi.fn().mockResolvedValue(true),
  createChatMessage,
}));
vi.mock('../services/audit-service.js', () => ({
  audit: vi.fn().mockResolvedValue(undefined),
  logAudit: vi.fn().mockResolvedValue(undefined),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { macroToTool } = await import('../services/ai/skill-tools.js');
const { clearMacroCache, executeMacro } = await import('../services/actions/macro-steps.js');

const app = createApp();
const betrachter = signToken({
  userId: 2,
  username: 'betrachter',
  displayName: 'Testperson',
  domain: 'beispiel',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

const EINGABE = 'Was meint der Rat zu ${app.MANDANT}?';
const MANDANT = 'mandant-wert';

/** Element lookup, app variables and a macro manifest; everything else stays empty. */
function db(element?: Record<string, unknown>) {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (ROLLEN_ABFRAGE.test(sql)) return alsMitglied();
    const s = String(sql);
    if (/application_page_element/i.test(s) && element) {
      const ids = (params[2] as number[] | undefined) ?? [];
      return Promise.resolve({ rows: ids.length === 0 || ids.includes(9) ? [element] : [] });
    }
    if (/application_variable/i.test(s)) {
      return Promise.resolve({ rows: [{ key: 'MANDANT', value: MANDANT }] });
    }
    if (/FROM app\.action_step_type_manifest/i.test(s)) {
      return Promise.resolve({
        rows: [
          {
            type_key: 'notiz_anlegen',
            params: [
              { key: 'text', label: 'Text' },
              { key: 'kanal', label: 'Kanal', default: '${app.MANDANT}' },
            ],
            // The body passes the param on — there too a value stays a value.
            body: [{ type: 'set_variable', key: 'notiz', value: 'Notiz: ${vars.text}' }],
            created_by: 'admin',
          },
        ],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const RAT = {
  text: 'Antwort.',
  council: { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] },
};

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  createChatMessage.mockReset().mockResolvedValue(RAT);
  clearMacroCache();
});

/** The text of the user message with which the model was last called. */
function beimModell(): string {
  const [anfrage] = createChatMessage.mock.calls.at(-1) as [{ messages: { content: string }[] }];
  return anfrage.messages.map((m) => m.content).join('\n');
}

describe('Council: die Frage erreicht das Modell als Text', () => {
  const council = {
    id: 9,
    element_type: 'council',
    ref_name: 'rat',
    // Like the live element: the question comes from an input field on the page.
    config: { model: '@env/rat', question: '${page.elements.input_2.value}' },
    data_source: null,
  };

  it('ein getipptes `${app.MANDANT}` bleibt wörtlich — die App-Variable erreicht das Modell nicht', async () => {
    db(council);
    const res = await request(app)
      .post('/api/apps/3/ai/council')
      .set('Authorization', `Bearer ${betrachter}`)
      .send({ question: EINGABE, model: '@env/rat', pageId: 2, elementId: 9 });

    expect(res.status).toBe(200);
    expect(beimModell()).toBe(EINGABE);
    expect(beimModell()).not.toContain(MANDANT);
  });

  it('eine aufgelöste Frage ohne Token kommt unverändert an', async () => {
    db(council);
    await request(app)
      .post('/api/apps/3/ai/council')
      .set('Authorization', `Bearer ${betrachter}`)
      .send({ question: 'Soll das Projekt starten?', model: '@env/rat', pageId: 2, elementId: 9 });
    expect(beimModell()).toBe('Soll das Projekt starten?');
  });
});

describe('Chat: Nachrichten erreichen das Modell als Text', () => {
  it('/ai/chat wertet `${app.MANDANT}` in einer Nachricht nicht aus', async () => {
    db({ id: 9, element_type: 'ai-chat', ref_name: 'ki', config: {}, data_source: null });
    createChatMessage.mockResolvedValue({ text: 'ok' });
    const res = await request(app)
      .post('/api/apps/3/ai/chat')
      .set('Authorization', `Bearer ${betrachter}`)
      .send({ messages: [{ role: 'user', content: EINGABE }], pageId: 2, elementId: 9 });

    expect(res.status).toBe(200);
    expect(beimModell()).toBe(EINGABE);
  });
});

describe('Laufzeit-Agent: Werkzeug-Eingaben des Modells sind Werte', () => {
  function kontext(): ContextTree {
    return {
      params: {},
      page: { PAGE_ID: 0, elements: {} },
      user: { USERNAME: 'bearbeiter' },
      app: { APP_ID: 3, APP_NAME: '', MANDANT },
      flow: {},
      sys: {},
      vars: {},
    } as unknown as ContextTree;
  }

  it('ein `${app.MANDANT}` als Eingabe geht wörtlich in den Makro und zurück ans Modell', async () => {
    db();
    const werkzeug = macroToTool({
      typeKey: 'notiz_anlegen',
      label: 'Notiz anlegen',
      description: null,
      params: [{ key: 'text', label: 'Text' }],
      skillKey: 'notizen',
    });

    const ergebnis = JSON.parse(
      await werkzeug.handler(
        { text: '${app.MANDANT}' },
        { appId: 3, username: 'bearbeiter', isAdmin: false, context: kontext() }
      )
    ) as { status: string; vars: Record<string, unknown> };

    expect(ergebnis.status).toBe('success');
    expect(ergebnis.vars['text']).toBe('${app.MANDANT}');
    expect(ergebnis.vars['notiz']).toBe('Notiz: ${app.MANDANT}');
    expect(JSON.stringify(ergebnis)).not.toContain(`Notiz: ${MANDANT}`);
  });

  it('der Default aus dem Manifest bleibt Vorlage des Autors und wird aufgelöst', async () => {
    db();
    const ctx = {
      context: kontext(),
      vars: {} as Record<string, unknown>,
      isAdmin: false,
      dryRun: false,
      signal: new AbortController().signal,
      client: { query: clientQuery },
      events: [],
      notifications: [],
      artifacts: [],
      invokeStack: [],
    };
    ctx.context.vars = ctx.vars;
    await executeMacro(
      { type: 'macro', macroType: 'notiz_anlegen', params: { text: 'x' }, onError: 'abort' },
      ctx as unknown as Parameters<typeof executeMacro>[1],
      'wert'
    );
    expect(ctx.vars['kanal']).toBe(MANDANT);
  });

  it('ein Makro-Step in einer Aktion löst seine Params weiter als Vorlage auf', async () => {
    db();
    const ctx = {
      context: kontext(),
      vars: {} as Record<string, unknown>,
      isAdmin: false,
      dryRun: false,
      signal: new AbortController().signal,
      client: { query: clientQuery },
      events: [],
      notifications: [],
      artifacts: [],
      invokeStack: [],
    };
    ctx.context.vars = ctx.vars;
    await executeMacro(
      {
        type: 'macro',
        macroType: 'notiz_anlegen',
        params: { text: 'für ${user.USERNAME}' },
        onError: 'abort',
      },
      ctx as unknown as Parameters<typeof executeMacro>[1]
    );
    expect(ctx.vars['text']).toBe('für bearbeiter');
  });
});
