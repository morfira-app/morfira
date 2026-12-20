import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Merging and splitting out a section in the notebook (ADR 0505, Core ADR-079).
 *
 * The promise: **Only what is visible in this notebook is restructured, and only where it may
 * write.** Both pages of a merge lie in the area; outside there is no page and no call to Core.
 * Every promise has its counter-check.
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

const MEIER = '11111111-1111-1111-1111-111111111111';
const MEIER2 = '22222222-2222-2222-2222-222222222222';
const LOHN = '33333333-3333-3333-3333-333333333333';
const NOTIZEN: Record<string, { title: string; folder: string }> = {
  [MEIER]: { title: 'Dach Meier', folder: 'Kunden/Meier' },
  [MEIER2]: { title: 'Meier Dach', folder: 'Kunden' },
  [LOHN]: { title: 'Lohnliste', folder: 'Personal' },
};

function core() {
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) => {
      const pfad = String(init['path']);
      const methode = String(init['method'] ?? 'GET');
      const einzeln = /^\/api\/v1\/notes\/([0-9a-f-]{36})$/.exec(pfad);
      if (einzeln && methode === 'GET') {
        const n = NOTIZEN[einzeln[1]!];
        if (!n) return Promise.resolve({ status: 404, data: { message: 'Note not found' } });
        return Promise.resolve({
          status: 200,
          data: { id: einzeln[1], ...n, body_md: 'x', version: 3 },
        });
      }
      if (methode === 'POST' && pfad.endsWith('/merge')) {
        return Promise.resolve({
          status: 200,
          data: {
            moved_attachments: 1,
            kept_attachments: ['plan.png'],
            dropped_properties: ['frist'],
            source_in_trash: 'Meier Dach (zusammengeführt in Dach Meier)',
          },
        });
      }
      if (methode === 'POST' && pfad.endsWith('/extract')) {
        return Promise.resolve({
          status: 201,
          data: { note: { id: 'neu', title: 'Kapitel' }, attachments_copied: 2, retargeted: 1 },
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
  variablen = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };
  element = { element_type: 'notebook', config: { scope: 'Kunden' } };
  sicht = 'alle';
});

const BASIS = '/api/apps/3/knowledge/notebook/notes';
const el = { pageId: 9, elementId: 5 };

describe('Zusammenführen', () => {
  it('führt eine Seite des Bereichs in eine andere zusammen und meldet, was dabei geschah', async () => {
    const res = await request(app)
      .post(`${BASIS}/${MEIER}/merge`)
      .set(auth)
      .send({ ...el, sourceId: MEIER2, targetVersion: 3, sourceVersion: 3 });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      noteId: MEIER,
      movedAttachments: 1,
      keptAttachments: ['plan.png'],
      droppedProperties: ['frist'],
      sourceInTrash: 'Meier Dach (zusammengeführt in Dach Meier)',
    });
    expect(posts()).toEqual([
      expect.objectContaining({
        path: `/api/v1/notes/${MEIER}/merge`,
        body: { source_id: MEIER2, target_version: 3, source_version: 3 },
      }),
    ]);
  });

  it('Gegenprobe: eine Seite außerhalb des Bereichs gibt es hier nicht — kein Aufruf an Core', async () => {
    const raus = await request(app)
      .post(`${BASIS}/${MEIER}/merge`)
      .set(auth)
      .send({ ...el, sourceId: LOHN });
    expect(raus.status).toBe(404);
    const hinein = await request(app)
      .post(`${BASIS}/${LOHN}/merge`)
      .set(auth)
      .send({ ...el, sourceId: MEIER });
    expect(hinein.status).toBe(404);
    expect(posts()).toEqual([]);
  });

  it('nicht mit sich selbst', async () => {
    const res = await request(app)
      .post(`${BASIS}/${MEIER}/merge`)
      .set(auth)
      .send({ ...el, sourceId: MEIER });
    expect(res.status).toBe(400);
    expect(posts()).toEqual([]);
  });
});

describe('Abschnitt auslagern', () => {
  it('reicht Überschrift, Fundstelle, Titel und Fassung weiter', async () => {
    const res = await request(app)
      .post(`${BASIS}/${MEIER}/extract`)
      .set(auth)
      .send({ ...el, heading: 'Kapitel', occurrence: 1, title: 'Eigenes', version: 3 });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      noteId: 'neu',
      title: 'Kapitel',
      attachmentsCopied: 2,
      retargeted: 1,
    });
    expect(posts()[0]!['body']).toEqual({
      heading: 'Kapitel',
      occurrence: 1,
      title: 'Eigenes',
      version: 3,
    });
  });

  it('am Arbeitsort nicht — die neue Seite verschwände aus diesem Notizbuch', async () => {
    element = { element_type: 'notebook', config: { collection: 'auftraege', recordKey: 'A-1' } };
    queryMock.mockImplementation((sql: string) => {
      if (/application_user_role/.test(sql)) return alsMitglied('editor');
      if (/SELECT slug FROM app\.application WHERE id = \$1/.test(sql)) {
        return Promise.resolve({ rows: [{ slug: 'dach' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .post(`${BASIS}/${MEIER}/extract`)
      .set(auth)
      .send({ ...el, heading: 'Kapitel' });
    expect(res.status).toBe(409);
    expect(posts()).toEqual([]);
  });
});

describe('Schreibrecht', () => {
  it('auf einer Seite nur zum Lesen baut niemand um', async () => {
    sicht = { seiten: new Set([9]), nurLesen: new Set([9]) };
    const merge = await request(app)
      .post(`${BASIS}/${MEIER}/merge`)
      .set(auth)
      .send({ ...el, sourceId: MEIER2 });
    const extract = await request(app)
      .post(`${BASIS}/${MEIER}/extract`)
      .set(auth)
      .send({ ...el, heading: 'Kapitel' });
    expect([merge.status, extract.status]).toEqual([403, 403]);
    expect(posts()).toEqual([]);
  });
});
