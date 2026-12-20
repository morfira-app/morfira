import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Tidying up in the notebook (ADR 0504, Core ADR-078).
 *
 * The promise: **Tags and bulk actions stay within the notebook's area, and only where it may
 * write.** Core checks per note; the facade passes it the area on every call and puts the target
 * into it when moving. Every promise has its counter-check.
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
const ID = '11111111-1111-1111-1111-111111111111';

function core() {
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) => {
      const pfad = String(init['path']);
      if (pfad.startsWith('/api/v1/notes/tags?')) {
        return Promise.resolve({ status: 200, data: [{ tag: 'projekt', count: 3 }] });
      }
      if (pfad === '/api/v1/notes/tags/rename' || pfad === '/api/v1/notes/tags/remove') {
        return Promise.resolve({
          status: 200,
          data: {
            changed: 2,
            remaining: 1,
            failed: [{ id: ID, title: 'Krumm', code: 'TAG_UNPROVEN', message: 'x' }],
          },
        });
      }
      if (pfad === '/api/v1/notes/bulk') {
        const body = init['body'] as Record<string, unknown>;
        return Promise.resolve({ status: 200, data: { done: body['ids'], failed: [] } });
      }
      if (pfad.startsWith('/api/v1/notes?') || pfad.startsWith('/api/v1/notes/folders')) {
        return Promise.resolve({ status: 200, data: [] });
      }
      return Promise.resolve({ status: 500, data: {} });
    }
  );
}

const aufrufe = (methode: string) =>
  requestHttpConnectorJson.mock.calls
    .map((c) => c[2] as Record<string, unknown>)
    .filter((i) => String(i['method'] ?? 'GET') === methode);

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
  variablen = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };
  element = { element_type: 'notebook', config: { scope: 'Kunden' } };
  sicht = 'alle';
});

const BASIS = '/api/apps/3/knowledge/notebook';
const q = '?pageId=9&elementId=5';
const el = { pageId: 9, elementId: 5 };

describe('Schlagworte im Bereich', () => {
  it('die Übersicht fragt Core nur nach dem Bereich', async () => {
    const res = await request(app).get(`${BASIS}/tags${q}`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ tag: 'projekt', count: 3 }]);
    expect(aufrufe('GET')[0]!['path']).toBe('/api/v1/notes/tags?collection=wissen&folder=Kunden');
  });

  it('umbenennen und entfernen gelten nur im Bereich und melden den Rest', async () => {
    const res = await request(app)
      .post(`${BASIS}/tags/rename`)
      .set(auth)
      .send({ ...el, old: 'alt', new: 'neu' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      changed: 2,
      remaining: 1,
      failed: [{ id: ID, title: 'Krumm', code: 'TAG_UNPROVEN', message: 'x' }],
    });
    expect(aufrufe('POST')[0]!['body']).toEqual({
      collection: 'wissen',
      old: 'alt',
      new: 'neu',
      folder: 'Kunden',
    });
    await request(app)
      .post(`${BASIS}/tags/remove`)
      .set(auth)
      .send({ ...el, tag: 'alt' });
    expect(aufrufe('POST')[1]!['body']).toMatchObject({ tag: 'alt', folder: 'Kunden' });
  });

  it('die Seitenliste lässt sich auf ein Schlagwort einengen', async () => {
    await request(app).get(`${BASIS}/notes${q}&tag=kunde%2Fmeier`).set(auth);
    const liste = aufrufe('GET').find((i) => String(i['path']).startsWith('/api/v1/notes?'));
    expect(liste!['path']).toContain('&tag=kunde%2Fmeier');
  });
});

describe('Massenaktionen', () => {
  it('verschieben: das Ziel gilt relativ zum Bereich, der Bereich reist mit', async () => {
    const res = await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: [ID], action: 'move', folder: 'Archiv' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ done: [ID], failed: [] });
    expect(aufrufe('POST')[0]!['body']).toMatchObject({
      ids: [ID],
      action: 'move',
      folder: 'Kunden/Archiv',
      scope: 'Kunden',
    });
  });

  it('Gegenprobe: ein Ziel außerhalb erreicht Core nicht', async () => {
    const res = await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: [ID], action: 'move', folder: '../Personal' });
    expect(res.status).toBe(400);
    expect(aufrufe('POST')).toEqual([]);
  });

  it('ohne Bereich reist keiner mit, die oberste Ebene ist ein Ziel', async () => {
    element = { element_type: 'notebook', config: {} };
    await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: [ID], action: 'move', folder: '' });
    expect(aufrufe('POST')[0]!['body']).toMatchObject({ folder: '', scope: null });
  });

  it('eine unvollständige Auswahl wird vorher abgewiesen', async () => {
    const ohneZiel = await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: [ID], action: 'move' });
    expect(ohneZiel.status).toBe(400);
    const ohneSchlagwort = await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: [ID], action: 'tag_add' });
    expect(ohneSchlagwort.status).toBe(400);
    const zuViele = await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: Array.from({ length: 51 }, () => ID), action: 'delete' });
    expect(zuViele.status).toBe(400);
    expect(aufrufe('POST')).toEqual([]);
  });
});

describe('Schreibrecht', () => {
  it('auf einer Seite nur zum Lesen: Übersicht ja, Ändern nein — Core sieht keinen Schreibaufruf', async () => {
    sicht = { seiten: new Set([9]), nurLesen: new Set([9]) };
    expect((await request(app).get(`${BASIS}/tags${q}`).set(auth)).status).toBe(200);
    const umbenennen = await request(app)
      .post(`${BASIS}/tags/rename`)
      .set(auth)
      .send({ ...el, old: 'a', new: 'b' });
    expect(umbenennen.status).toBe(403);
    const masse = await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: [ID], action: 'delete' });
    expect(masse.status).toBe(403);
    expect(aufrufe('POST')).toEqual([]);
  });

  it('am Arbeitsort gibt es kein Aufräumen über Ordner', async () => {
    element = { element_type: 'notebook', config: { collection: 'auftraege', recordKey: 'A-1' } };
    queryMock.mockImplementation((sql: string) => {
      if (/application_user_role/.test(sql)) return alsMitglied('editor');
      if (/SELECT slug FROM app\.application WHERE id = \$1/.test(sql)) {
        return Promise.resolve({ rows: [{ slug: 'dach' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .post(`${BASIS}/bulk`)
      .set(auth)
      .send({ ...el, ids: [ID], action: 'delete' });
    expect(res.status).toBe(409);
    expect(aufrufe('POST')).toEqual([]);
  });
});
