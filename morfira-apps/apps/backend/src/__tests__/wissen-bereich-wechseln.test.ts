import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Moving a page to a different area (ADR 0506, Core ADR-080).
 *
 * The promise: **The target is only what the app builder has allowed for the app**
 * (`WISSEN_ZIELBEREICHE`), and the notebook names no titles that it does not show itself. Every
 * promise has its counter-check.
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
const { parseTargets } = await import('../services/knowledge/notebook-move.js');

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

const MEIER = '11111111-1111-1111-1111-111111111111';
const HAHN = '22222222-2222-2222-2222-222222222222';
const LOHN = '33333333-3333-3333-3333-333333333333';

function core() {
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) => {
      const pfad = String(init['path']);
      const methode = String(init['method'] ?? 'GET');
      if (methode === 'GET' && pfad === `/api/v1/notes/${MEIER}`) {
        return Promise.resolve({
          status: 200,
          data: { id: MEIER, title: 'Dach Meier', folder: 'Kunden/Meier', version: 2 },
        });
      }
      if (methode === 'GET' && pfad.startsWith('/api/v1/notes?')) {
        return Promise.resolve({
          status: 200,
          data: [
            { id: MEIER, title: 'Dach Meier', folder: 'Kunden/Meier' },
            { id: HAHN, title: 'Bäckerei Hahn', folder: 'Kunden' },
            { id: LOHN, title: 'Lohnliste', folder: 'Personal' },
          ],
        });
      }
      if (methode === 'POST' && pfad.endsWith('/move-collection')) {
        return Promise.resolve({
          status: 200,
          data: {
            from: 'wissen',
            to: 'projekte',
            folder: 'Kunden/Meier',
            incoming_left: [
              { id: HAHN, title: 'Bäckerei Hahn' },
              { id: LOHN, title: 'Lohnliste' },
            ],
            incoming_hidden: 1,
            outgoing_unresolved: ['Ziegel'],
          },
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

beforeEach(() => {
  queryMock
    .mockReset()
    .mockImplementation((sql: string) =>
      /application_user_role/.test(sql)
        ? alsMitglied('editor')
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
  requestHttpConnectorJson.mockReset();
  core();
  variablen = {
    WISSEN_CONNECTOR: 'core-notes',
    WISSEN_COLLECTION: 'wissen',
    WISSEN_ZIELBEREICHE: ' projekte, wissen ,, projekte ',
  };
  element = { element_type: 'notebook', config: { scope: 'Kunden' } };
  sicht = 'alle';
});

const BASIS = '/api/apps/3/knowledge/notebook';
const q = '?pageId=9&elementId=5';
const el = { pageId: 9, elementId: 5 };

describe('Zielbereiche', () => {
  it('nur aus der App-Variable — ohne den eigenen, ohne Dubletten (rein)', () => {
    expect(parseTargets(' projekte, wissen ,, projekte ', 'wissen')).toEqual(['projekte']);
    expect(parseTargets(undefined, 'wissen')).toEqual([]);
  });

  it('das Notizbuch fragt die Ziele seiner App', async () => {
    const res = await request(app).get(`${BASIS}/move-targets${q}`).set(auth);
    expect(res.body.data).toEqual({ targets: ['projekte'] });
    variablen = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };
    const ohne = await request(app).get(`${BASIS}/move-targets${q}`).set(auth);
    expect(ohne.body.data).toEqual({ targets: [] });
  });

  it('Gegenprobe: ein Bereich, den die App nicht nennt, erreicht Core nicht', async () => {
    const res = await request(app)
      .post(`${BASIS}/notes/${MEIER}/move-collection`)
      .set(auth)
      .send({ ...el, collection: 'personal' });
    expect(res.status).toBe(403);
    expect(posts()).toEqual([]);
  });
});

describe('Verschieben', () => {
  it('reicht Ziel, Ordner, Fassung und Vorschau weiter und nennt nur Titel im Bereich', async () => {
    const res = await request(app)
      .post(`${BASIS}/notes/${MEIER}/move-collection`)
      .set(auth)
      .send({ ...el, collection: 'projekte', folder: 'Kunden/Meier', version: 2, preview: true });
    expect(res.status).toBe(200);
    expect(posts()[0]!['body']).toEqual({
      collection: 'projekte',
      folder: 'Kunden/Meier',
      version: 2,
      preview: true,
    });
    expect(res.body.data).toMatchObject({
      from: 'wissen',
      to: 'projekte',
      incomingLeft: [{ id: HAHN, title: 'Bäckerei Hahn' }],
      // "Lohnliste" lies outside the area "Kunden" — counted, not named; plus one that Core
      // has hidden.
      incomingElsewhere: 2,
      outgoingUnresolved: ['Ziegel'],
    });
  });

  it('ein Ordner mit .. wird abgewiesen', async () => {
    const res = await request(app)
      .post(`${BASIS}/notes/${MEIER}/move-collection`)
      .set(auth)
      .send({ ...el, collection: 'projekte', folder: '../x' });
    expect(res.status).toBe(400);
    expect(posts()).toEqual([]);
  });

  it('auf einer Seite nur zum Lesen verschiebt niemand', async () => {
    sicht = { seiten: new Set([9]), nurLesen: new Set([9]) };
    const res = await request(app)
      .post(`${BASIS}/notes/${MEIER}/move-collection`)
      .set(auth)
      .send({ ...el, collection: 'projekte' });
    expect(res.status).toBe(403);
    expect(posts()).toEqual([]);
  });
});
