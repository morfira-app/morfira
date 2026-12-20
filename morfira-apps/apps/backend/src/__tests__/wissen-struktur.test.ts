import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Structure proposal in the notebook (ADR 0507, Core ADR-081).
 *
 * The promise: **A model arranges only where the element offers AI help, with the model the
 * element specifies — and it changes nothing.** Its answer becomes items in the area; numbers that
 * do not exist and folders that point out never reach Core. Every promise with a counter-check.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const requestHttpConnectorJson = vi.fn();
vi.mock('../services/http-connectors/service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  connectorIdByName: () => Promise.resolve(7),
  requestHttpConnectorJson: (...a: unknown[]) => requestHttpConnectorJson(...a),
}));
vi.mock('../services/ai/end-user-context.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  endUserHeaders: () => ({ 'X-End-User': 'anna' }),
}));
const createMessage = vi.fn();
vi.mock('../services/ai/llm-client.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  createMessage: (...a: unknown[]) => createMessage(...a),
  isAiConfigured: () => Promise.resolve(true),
}));
const aiLaeufe: unknown[] = [];
vi.mock('../services/ai/ai-runs.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  recordRuntimeAiRun: (meta: unknown, lauf: () => Promise<unknown>) => {
    aiLaeufe.push(meta);
    return lauf();
  },
}));

let variablen: Record<string, string> = {};
vi.mock('../services/app-variables.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  applyAppVariables: (context: ContextTree) => {
    Object.assign(context.app, variablen);
    return Promise.resolve();
  },
}));

let element: { element_type: string; config: Record<string, unknown> } | null = null;
vi.mock('../services/ai/element-context-sources.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runtimeAiElement: () => Promise.resolve(element ?? undefined),
}));

let sicht: unknown = 'alle';
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sichtbareSeiten: () => Promise.resolve(sicht),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { readStructure, promptFor, unterordner } =
  await import('../services/knowledge/notebook-structure.js');

const app = createApp();
const token = signToken({
  userId: 3,
  username: 'anna',
  displayName: 'Anna',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});
const auth = { Authorization: `Bearer ${token}` };

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';
const EIGEN = '44444444-4444-4444-4444-444444444444';
const FREMD = '55555555-5555-5555-5555-555555555555';

const MATERIAL = {
  folder: 'Kunden/Meier',
  notes: [
    {
      id: A,
      title: 'Dach',
      folder: 'Kunden/Meier',
      tags: [],
      headings: ['Ziegel'],
      excerpt: 'Ziegel',
    },
    {
      id: B,
      title: 'Rinne',
      folder: 'Kunden/Meier',
      tags: ['dach'],
      headings: [],
      excerpt: 'Zink',
    },
    {
      id: C,
      title: 'Gerüst',
      folder: 'Kunden/Meier/Alt',
      tags: [],
      headings: [],
      excerpt: 'Stand',
    },
  ],
  tags: [{ tag: 'dach', count: 1 }],
  truncated: false,
};

function core() {
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) => {
      const pfad = String(init['path']);
      const methode = String(init['method'] ?? 'GET');
      if (pfad.startsWith('/api/v1/notes/structure/material?')) {
        return Promise.resolve({ status: 200, data: MATERIAL });
      }
      if (methode === 'POST' && pfad === '/api/v1/notes/structure-proposals') {
        const body = init['body'] as Record<string, unknown>;
        return Promise.resolve({
          status: 201,
          data: { id: EIGEN, folder: body['folder'], status: 'open', items: [], dropped: [] },
        });
      }
      const einzeln =
        /^\/api\/v1\/notes\/structure-proposals\/([0-9a-f-]{36})(\/items\/\d+\/\w+)?$/.exec(pfad);
      if (einzeln) {
        const folder = einzeln[1] === EIGEN ? 'Kunden/Meier' : 'Personal';
        return Promise.resolve({
          status: 200,
          data: { id: einzeln[1], folder, status: 'open', items: [] },
        });
      }
      return Promise.resolve({ status: 500, data: {} });
    }
  );
}

const posts = () =>
  requestHttpConnectorJson.mock.calls
    .map((c) => c[2] as Record<string, unknown>)
    .filter((i) => String(i['method'] ?? 'GET') === 'POST');

const antwort = (input: Record<string, unknown>, truncated = false) => ({
  text: '',
  toolCalls: [{ id: 't', name: 'struktur', input }],
  raw: {},
  truncated,
  model: '@anthropic-api/claude-sonnet-5-5',
});

beforeEach(() => {
  queryMock
    .mockReset()
    .mockImplementation((sql: string) =>
      /application_user_role/.test(sql)
        ? alsMitglied('editor')
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
  requestHttpConnectorJson.mockReset();
  createMessage.mockReset();
  aiLaeufe.length = 0;
  core();
  variablen = {
    WISSEN_CONNECTOR: 'core-notes',
    WISSEN_COLLECTION: 'wissen',
    ORDNER_MODELL: '@anthropic-api/claude-sonnet-5-5',
  };
  element = {
    element_type: 'notebook',
    config: { scope: 'Kunden', aiAssist: true, aiModel: '${app.ORDNER_MODELL}' },
  };
  sicht = 'alle';
});

const BASIS = '/api/apps/3/knowledge/notebook';
const el = { pageId: 9, elementId: 5 };

describe('Die Antwort des Modells wird zu Posten (rein)', () => {
  it('Nummern werden Kennungen, erfundene fallen weg, Ordner bleiben im Abschnitt', () => {
    const items = readStructure(
      {
        verschieben: [
          { seiten: ['n1', 'n2', 'n9'], ordner: 'Dach', begruendung: 'gehört zusammen' },
          { seiten: ['n3'], ordner: '../Personal', begruendung: 'raus' },
          { seiten: ['n7'], ordner: 'Leer', begruendung: 'nur erfunden' },
        ],
        schlagworte: [{ seiten: ['n1', 'N2'], schlagwort: '#dach', begruendung: 'fehlt' }],
        uebersichten: [
          {
            titel: 'Dächer',
            einleitung: 'Alles zum Dach.',
            seiten: ['n1', 'n2'],
            begruendung: 'Thema',
          },
          { titel: 'Allein', einleitung: 'x', seiten: ['n1'], begruendung: 'zu wenig' },
        ],
      },
      [A, B, C],
      'Kunden/Meier'
    );
    expect(items).toEqual([
      { kind: 'move', note_ids: [A, B], folder: 'Kunden/Meier/Dach', reason: 'gehört zusammen' },
      { kind: 'tag', note_ids: [A, B], tag: 'dach', reason: 'fehlt' },
      {
        kind: 'overview',
        note_ids: [A, B],
        title: 'Dächer',
        intro: 'Alles zum Dach.',
        folder: 'Kunden/Meier',
        reason: 'Thema',
      },
    ]);
  });

  it('ein Unterordner zeigt nie hinaus', () => {
    expect(unterordner('Kunden', 'Meier/Dach')).toBe('Kunden/Meier/Dach');
    expect(unterordner('Kunden', '')).toBe('Kunden');
    expect(unterordner('Kunden', 'a/../b')).toBeNull();
    expect(unterordner('', 'Neu')).toBe('Neu');
  });

  it('das Modell sieht Nummern, keine Kennungen, und Ordner relativ zum Abschnitt', () => {
    const text = promptFor(MATERIAL, 'Kunden/Meier');
    expect(text).toContain('n1 · Dach · folder: (top) · chapters: Ziegel');
    expect(text).toContain('n3 · Gerüst · folder: Alt');
    expect(text).toContain('#dach (1)');
    expect(text).not.toContain(A);
  });
});

describe('Ordnen lassen', () => {
  it('mit dem Modell des Elements, als KI-Lauf, und die Posten landen im Bereich', async () => {
    createMessage.mockResolvedValue(
      antwort({
        verschieben: [{ seiten: ['n1', 'n2'], ordner: 'Dach', begruendung: 'zusammen' }],
        schlagworte: [],
        uebersichten: [],
      })
    );
    const res = await request(app)
      .post(`${BASIS}/structure`)
      .set(auth)
      .set('Accept-Language', 'en')
      .send({ ...el, folder: 'Meier' });
    expect(res.status).toBe(201);
    expect(createMessage.mock.calls[0]![0]).toMatchObject({
      model: '@anthropic-api/claude-sonnet-5-5',
    });
    // The prompt is English; what the person keeps is written in their language (AP9).
    const system = (createMessage.mock.calls[0]![0] as { system: string }).system;
    expect(system).toContain('Answer only through the tool "struktur".');
    expect(system).toContain('introductions and reasons in English');
    expect(createMessage.mock.calls[0]![2]).toEqual({ appId: 3, kind: 'write' });
    expect(aiLaeufe).toEqual([
      expect.objectContaining({ appId: 3, username: 'anna', kind: 'write', budget: 1 }),
    ]);
    const material = requestHttpConnectorJson.mock.calls[0]![2] as Record<string, unknown>;
    expect(String(material['path'])).toContain('&folder=Kunden%2FMeier');
    expect(posts()[0]!['body']).toEqual({
      collection: 'wissen',
      folder: 'Kunden/Meier',
      items: [{ kind: 'move', note_ids: [A, B], folder: 'Kunden/Meier/Dach', reason: 'zusammen' }],
      model: '@anthropic-api/claude-sonnet-5-5',
    });
    expect(res.body.data.folder).toBe('Meier'); // returned relative to the area
  });

  it('Gegenprobe: ohne aiAssist am Element kein Modellaufruf', async () => {
    element = { element_type: 'notebook', config: { scope: 'Kunden' } };
    const res = await request(app).post(`${BASIS}/structure`).set(auth).send(el);
    expect(res.status).toBe(403);
    expect(createMessage).not.toHaveBeenCalled();
    expect(aiLaeufe).toEqual([]);
  });

  it('eine abgeschnittene Antwort wird nicht verwendet', async () => {
    createMessage.mockResolvedValue(
      antwort({ verschieben: [{ seiten: ['n1'], ordner: 'X' }] }, true)
    );
    const res = await request(app).post(`${BASIS}/structure`).set(auth).send(el);
    expect(res.status).toBe(502);
    expect(posts()).toEqual([]);
  });

  it('auf einer Seite nur zum Lesen ordnet niemand', async () => {
    sicht = { seiten: new Set([9]), nurLesen: new Set([9]) };
    const res = await request(app).post(`${BASIS}/structure`).set(auth).send(el);
    expect(res.status).toBe(403);
    expect(createMessage).not.toHaveBeenCalled();
  });
});

describe('Entscheiden', () => {
  it('ein Vorschlag außerhalb des Bereichs ist hier nicht da — kein Aufruf an Core', async () => {
    const fremd = await request(app)
      .post(`${BASIS}/structure-proposals/${FREMD}/items/0/accept`)
      .set(auth)
      .send(el);
    expect(fremd.status).toBe(404);
    expect(posts()).toEqual([]);
    const eigen = await request(app)
      .post(`${BASIS}/structure-proposals/${EIGEN}/items/0/accept`)
      .set(auth)
      .send(el);
    expect(eigen.status).toBe(200);
    expect(posts().map((p) => p['path'])).toEqual([
      `/api/v1/notes/structure-proposals/${EIGEN}/items/0/accept`,
    ]);
  });
});
