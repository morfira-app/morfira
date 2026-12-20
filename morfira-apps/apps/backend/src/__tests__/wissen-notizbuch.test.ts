import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * The notebook element (ADR 0380).
 *
 * The promise: **A notebook shows and writes only in its area, and only where the page allows
 * writing.** Checked on the pure path rules and on the route against a simulated Core: list, read,
 * create, move, sidebar, read mode.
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
const { inScope, folderInScope, relativeFolder, normalizeFolder, graphImBereich } =
  await import('../services/knowledge/notebook.js');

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
const LOHN = '22222222-2222-2222-2222-222222222222';
const HAHN = '33333333-3333-3333-3333-333333333333';

/** What Core knows for the collection `wissen`. */
const NOTIZEN = [
  {
    id: MEIER,
    title: 'Dach Meier',
    folder: 'Kunden/Meier',
    visibility: 'shared',
    owner: 'anna',
    aliases: ['Meier', 7],
    properties: { icon: '🏠' },
  },
  {
    id: HAHN,
    title: 'Bäckerei Hahn',
    folder: 'Kunden',
    visibility: 'private',
    owner: 'anna',
    // No icon, but text — dropped instead of appearing as an icon (ADR 0529).
    properties: { icon: 'Brot' },
  },
  { id: LOHN, title: 'Lohnliste', folder: 'Personal', visibility: 'shared', owner: 'chef' },
];

/** A simulated Core: list, single fetch, create, change, sidebar. */
function core() {
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) => {
      const pfad = String(init['path']);
      const methode = String(init['method'] ?? 'GET');
      if (methode === 'GET' && pfad.startsWith('/api/v1/notes?')) {
        return Promise.resolve({ status: 200, data: NOTIZEN });
      }
      const einzeln = /^\/api\/v1\/notes\/([0-9a-f-]{36})$/.exec(pfad);
      if (einzeln) {
        const n = NOTIZEN.find((x) => x.id === einzeln[1]);
        if (!n) return Promise.resolve({ status: 404, data: { message: 'Note not found' } });
        if (methode === 'GET') {
          return Promise.resolve({
            status: 200,
            data: {
              ...n,
              body_md: '# Text',
              version: 4,
              backlinks: [
                { id: LOHN, title: 'Lohnliste' },
                { id: HAHN, title: 'Bäckerei Hahn' },
              ],
            },
          });
        }
        if (methode === 'PUT') {
          const body = init['body'] as Record<string, unknown>;
          return Promise.resolve({ status: 200, data: { ...n, ...body, version: 5 } });
        }
        return Promise.resolve({ status: 204, data: null });
      }
      if (methode === 'POST' && pfad === '/api/v1/notes') {
        const body = init['body'] as Record<string, unknown>;
        return Promise.resolve({
          status: 201,
          data: { id: 'neu', ...body, visibility: body['visibility'] },
        });
      }
      if (pfad.startsWith('/api/v1/notes/folders')) {
        if (methode === 'GET') {
          return Promise.resolve({
            status: 200,
            data: [
              { path: 'Kunden', position: 0 },
              { path: 'Kunden/Leer', position: 1, color: 'gruen', icon: 'boxicons:bx-home' },
              { path: 'Personal/X', position: null },
            ],
          });
        }
        if (pfad === '/api/v1/notes/folders/rename') {
          const body = init['body'] as Record<string, unknown>;
          return Promise.resolve({ status: 200, data: { path: body['new'], notes: 2 } });
        }
        return Promise.resolve({
          status: methode === 'DELETE' ? 204 : methode === 'POST' ? 201 : 200,
          data: {},
        });
      }
      if (pfad === '/api/v1/notes/order')
        return Promise.resolve({ status: 200, data: { ordered: 1 } });
      if (pfad === '/api/v1/notes/move-block')
        return Promise.resolve({
          status: 200,
          data: { moved: 2, ordered: 2, versions: { [MEIER]: 7, [HAHN]: 3 } },
        });
      if (pfad.startsWith('/api/v1/notes/search?')) {
        return Promise.resolve({
          status: 200,
          data: [
            { id: MEIER, title: 'Dach Meier', folder: 'Kunden/Meier', snippet: 'Ziegel' },
            { id: LOHN, title: 'Lohnliste', folder: 'Personal', snippet: 'Ziegel' },
          ],
        });
      }
      if (pfad.startsWith('/api/v1/notes/tasks?')) {
        return Promise.resolve({
          status: 200,
          data: [
            { id: MEIER, title: 'Dach Meier', folder: 'Kunden/Meier', line: 2, text: 'Ziegel' },
          ],
        });
      }
      if (pfad.endsWith('/tasks/toggle'))
        return Promise.resolve({ status: 200, data: { version: 6 } });
      if (pfad.startsWith('/api/v1/notes/templates?')) {
        return Promise.resolve({ status: 200, data: [{ title: 'Besprechung', body_md: 'x' }] });
      }
      if (pfad === '/api/v1/notes/from-template') {
        const body = init['body'] as Record<string, unknown>;
        return Promise.resolve({ status: 201, data: { id: 'neu', ...body } });
      }
      if (pfad === '/api/v1/notes/daily') {
        return Promise.resolve({
          status: 200,
          data: { id: 'tag', title: '2026-11-02', folder: 'Tagesnotizen' },
        });
      }
      if (pfad.endsWith('/link-suggestions')) {
        return Promise.resolve({
          status: 200,
          data: [
            { id: LOHN, title: 'Lohnliste' },
            { id: HAHN, title: 'Bäckerei Hahn' },
          ],
        });
      }
      if (pfad.startsWith('/api/v1/notes/graph?')) {
        // Meier → Lohnliste (Personal, outside) → Hahn; Meier → open reference.
        return Promise.resolve({
          status: 200,
          data: {
            nodes: [
              { id: MEIER, title: 'Dach Meier', folder: 'Kunden/Meier' },
              { id: LOHN, title: 'Lohnliste', folder: 'Personal' },
              { id: HAHN, title: 'Bäckerei Hahn', folder: 'Kunden' },
              { id: 'missing:gerüst', title: 'Gerüst', missing: true },
            ],
            edges: [
              { from: MEIER, to: LOHN },
              { from: LOHN, to: HAHN },
              { from: MEIER, to: 'missing:gerüst' },
            ],
          },
        });
      }
      if (pfad.endsWith('/revisions')) {
        return Promise.resolve({ status: 200, data: [{ version: 4, created_by: 'anna' }] });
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

const q = '?pageId=9&elementId=5';
const el = { pageId: 9, elementId: 5 };

// ─────────────────────────────────────────────────────────────────── Pfad-Regeln

describe('der Bereich eines Notizbuchs', () => {
  it('umfasst den Ordner und alles darunter — nicht den Nachbarn mit gleichem Anfang', () => {
    expect(inScope('Kunden', 'Kunden')).toBe(true);
    expect(inScope('Kunden/Meier', 'Kunden')).toBe(true);
    expect(inScope('Kundenservice', 'Kunden')).toBe(false);
    expect(inScope(null, 'Kunden')).toBe(false);
    expect(inScope(null, null)).toBe(true);
  });

  it('Pfade gelten relativ zum Bereich und kommen nicht aus ihm heraus', () => {
    expect(folderInScope('Meier', 'Kunden')).toBe('Kunden/Meier');
    expect(folderInScope('', 'Kunden')).toBe('Kunden');
    expect(folderInScope(' /Meier/ ', null)).toBe('Meier');
    expect(() => folderInScope('../Personal', 'Kunden')).toThrow();
    expect(relativeFolder('Kunden/Meier', 'Kunden')).toBe('Meier');
    expect(relativeFolder('Kunden', 'Kunden')).toBeNull();
    expect(normalizeFolder('//a//b/')).toBe('a/b');
  });
});

describe('das Netz im Bereich (ADR 0530)', () => {
  const roh = {
    nodes: [
      { id: 'm', title: 'Mitte', folder: 'K' },
      { id: 'a', title: 'A', folder: 'K/x' },
      { id: 'b', title: 'B', folder: 'P' },
      { id: 'c', title: 'C', folder: 'K' },
      { id: 'missing:f', title: 'F', missing: true },
    ],
    edges: [
      { from: 'm', to: 'a' },
      { from: 'a', to: 'c' },
      { from: 'm', to: 'b' },
      { from: 'm', to: 'missing:f' },
      { from: 'm', to: 'm' },
      { from: 'a', to: 'unbekannt' },
    ],
  };

  it('ohne Bereich bleibt alles, die Tiefe zählt nach dem Beschneiden', () => {
    const eins = graphImBereich(roh, 'm', 1, null, null);
    expect(eins.nodes.map((n) => n.id)).toEqual(['m', 'a', 'b', 'missing:f']);
    const zwei = graphImBereich(roh, 'm', 2, null, null);
    expect(zwei.nodes.map((n) => n.id)).toEqual(['m', 'a', 'b', 'c', 'missing:f']);
    // Self-reference and an edge to nowhere are not lines.
    expect(zwei.edges).toHaveLength(4);
  });

  it('mit Bereich: fremde Seiten fallen weg, Abschnitte relativ, Tiefe gedeckelt', () => {
    const g = graphImBereich(roh, 'm', 9, 'K', null);
    expect(g.nodes).toEqual([
      { id: 'm', title: 'Mitte', folder: null, missing: false },
      { id: 'a', title: 'A', folder: 'x', missing: false },
      { id: 'c', title: 'C', folder: null, missing: false },
      { id: 'missing:f', title: 'F', folder: null, missing: true },
    ]);
  });

  it('am Arbeitsort zählt die Liste der erlaubten Seiten, und offene Verweise führen nicht weiter', () => {
    const g = graphImBereich(
      { ...roh, edges: [...roh.edges, { from: 'missing:f', to: 'c' }] },
      'm',
      2,
      null,
      new Set(['m', 'c'])
    );
    // "c" hangs only on "a" (not allowed) and on the open reference — neither is a path.
    expect(g.nodes.map((n) => n.id)).toEqual(['m', 'missing:f']);
  });
});

// ─────────────────────────────────────────────────────────────────── Route

describe('die Fassade hält den Bereich ein', () => {
  it('listet nur Seiten im Bereich, mit Pfad relativ zum Bereich', async () => {
    const res = await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.configured).toBe(true);
    expect(
      res.body.data.notes.map((n: { title: string; folder: string | null }) => [n.title, n.folder])
    ).toEqual([
      ['Dach Meier', 'Meier'],
      ['Bäckerei Hahn', null],
    ]);
    // The aliases travel along (Core ADR-076) — text only, and a page without any has an empty list.
    expect(
      res.body.data.notes.map((n: { title: string; aliases: string[] }) => [n.title, n.aliases])
    ).toEqual([
      ['Dach Meier', ['Meier']],
      ['Bäckerei Hahn', []],
    ]);
  });

  it('eine Seite außerhalb ist nicht da — auch nicht über ihre Kennung', async () => {
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${LOHN}${q}`)
      .set(auth);
    expect(res.status).toBe(404);
  });

  it('Rückverweise und Verwandte von außerhalb fallen weg', async () => {
    const seite = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${MEIER}${q}`)
      .set(auth);
    expect(seite.body.data.backlinks).toEqual([{ id: HAHN, title: 'Bäckerei Hahn' }]);
    expect(seite.body.data.version).toBe(4);
    const verwandt = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${MEIER}/panel/related${q}`)
      .set(auth);
    expect(verwandt.body.data).toEqual([{ id: HAHN, title: 'Bäckerei Hahn' }]);
  });

  it('legt im Bereich an und verschiebt nur darin', async () => {
    const neu = await request(app)
      .post('/api/apps/3/knowledge/notebook/notes')
      .set(auth)
      .send({ ...el, title: 'Dach Schulz', folder: 'Schulz' });
    expect(neu.status).toBe(201);
    expect(aufrufe('POST')[0]!['body']).toMatchObject({
      collection: 'wissen',
      folder: 'Kunden/Schulz',
    });

    await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, folder: '' });
    expect(aufrufe('PUT')[0]!['body']).toEqual({ folder: 'Kunden' });

    const raus = await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, folder: '../Personal' });
    expect(raus.status).toBe(400);
  });

  it('speichert mit Ausgangsfassung und meldet die neue', async () => {
    const res = await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, bodyMd: 'neu', baseVersion: 4 });
    expect(res.status).toBe(200);
    expect(res.body.data.version).toBe(5);
    expect(aufrufe('PUT')[0]!['body']).toEqual({ body_md: 'neu', base_version: 4 });
  });

  it('reicht „mit KI-Hilfe“ an Core weiter — nur wenn es gesetzt ist, und nie als Rücknahme (ADR 0619)', async () => {
    const mit = await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, bodyMd: 'neu', baseVersion: 4, aiAssisted: true });
    expect(mit.status).toBe(200);
    expect(aufrufe('PUT')[0]!['body']).toEqual({
      body_md: 'neu',
      base_version: 4,
      ai_assisted: true,
    });

    // `false` is not sent: Core would ignore it anyway, and nobody should read a way back into it.
    await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, bodyMd: 'noch neuer', aiAssisted: false });
    expect(aufrufe('PUT')[1]!['body']).toEqual({ body_md: 'noch neuer' });

    // The mark alone is no change — it travels with a save.
    const allein = await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, aiAssisted: true });
    expect(allein.status).toBe(400);
  });

  it('ohne Bereich zeigt es alles', async () => {
    element = { element_type: 'notebook', config: {} };
    const res = await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth);
    expect(res.body.data.notes).toHaveLength(3);
  });
});

describe('Lesen und Schreiben', () => {
  it('ohne Notizbuch auf der Seite: 403', async () => {
    element = null;
    const res = await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth);
    expect(res.status).toBe(403);
  });

  it('auf einer Seite nur zum Lesen: lesen ja, schreiben nein — Core sieht keinen Schreibaufruf', async () => {
    sicht = { gesperrt: new Set(), nurLesen: new Set([9]), rollen: new Set() };
    expect(
      (await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth)).status
    ).toBe(200);
    const schreiben = await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, bodyMd: 'x' });
    expect(schreiben.status).toBe(403);
    const loeschen = await request(app)
      .delete(`/api/apps/3/knowledge/notebook/notes/${MEIER}${q}`)
      .set(auth);
    expect(loeschen.status).toBe(403);
    expect(aufrufe('PUT')).toHaveLength(0);
    expect(aufrufe('DELETE')).toHaveLength(0);
  });

  it('readOnly am Element sperrt das Schreiben ebenso', async () => {
    element = { element_type: 'notebook', config: { scope: 'Kunden', readOnly: true } };
    const res = await request(app)
      .post('/api/apps/3/knowledge/notebook/notes')
      .set(auth)
      .send({ ...el, title: 'X' });
    expect(res.status).toBe(403);
  });

  it('ohne eingerichtetes Wissen sagt die Liste das, statt still leer zu sein', async () => {
    variablen = {};
    const res = await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth);
    expect(res.body.data).toEqual({ configured: false, notes: [], folders: [] });
  });

  it('das Netz zeigt nur den Bereich — auch nicht, was nur über eine fremde Seite erreichbar ist', async () => {
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${MEIER}/graph${q}&depth=2`)
      .set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.center).toBe(MEIER);
    // Lohnliste is in "Personal"; Hahn hangs only on it — both drop out.
    expect(res.body.data.nodes).toEqual([
      { id: MEIER, title: 'Dach Meier', folder: 'Meier', missing: false },
      { id: 'missing:gerüst', title: 'Gerüst', folder: null, missing: true },
    ]);
    expect(res.body.data.edges).toEqual([{ from: MEIER, to: 'missing:gerüst' }]);
    const pfad = String(aufrufe('GET').find((i) => String(i['path']).includes('/graph?'))!['path']);
    expect(pfad).toContain(`center=${MEIER}`);
    expect(pfad).toContain('depth=2');
    expect(pfad).toContain('unresolved=true');
  });

  it('das Netz einer Seite außerhalb gibt es nicht', async () => {
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${LOHN}/graph${q}`)
      .set(auth);
    expect(res.status).toBe(404);
  });

  it('ein unbekannter Reiter ist ein Fehler, keine Weiterleitung an Core', async () => {
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${MEIER}/panel/graph${q}`)
      .set(auth);
    expect(res.status).toBe(400);
  });
});

describe('Ordnung im Bereich (Phase 3, Core ADR-067)', () => {
  it('Abschnitte nur im Bereich, relativ — der Bereich selbst ist kein Abschnitt', async () => {
    const res = await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth);
    expect(res.body.data.folders).toEqual([
      { path: 'Leer', position: 1, color: 'gruen', icon: 'boxicons:bx-home' },
    ]);
  });

  it('Seiten tragen ihr Icon aus `icon:` — nur, wenn es eines ist (ADR 0529)', async () => {
    const res = await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth);
    expect(
      res.body.data.notes.map((n: { title: string; icon: string | null }) => [n.title, n.icon])
    ).toEqual([
      ['Dach Meier', '🏠'],
      ['Bäckerei Hahn', null],
    ]);
  });

  it('Farbe und Icon eines Abschnitts reisen mit vollem Pfad, nur aus der Palette (ADR 0529)', async () => {
    const ok = await request(app)
      .put('/api/apps/3/knowledge/notebook/folders/style')
      .set(auth)
      .send({ ...el, path: 'Meier', color: 'blau', icon: '📁' });
    expect(ok.status).toBe(200);
    expect(aufrufe('PUT').at(-1)).toMatchObject({
      path: '/api/v1/notes/folders/style',
      body: { collection: 'wissen', path: 'Kunden/Meier', color: 'blau', icon: '📁' },
    });
    const weg = await request(app)
      .put('/api/apps/3/knowledge/notebook/folders/style')
      .set(auth)
      .send({ ...el, path: 'Meier', color: null, icon: null });
    expect(weg.status).toBe(200);
    expect(aufrufe('PUT').at(-1)!['body']).toMatchObject({ color: null, icon: null });

    for (const falsch of [
      { path: 'Meier', color: '#ff0000', icon: null },
      { path: 'Meier', color: null, icon: 'Haus' },
      { path: 'Meier', color: null, icon: '<svg>' },
      { path: '../Personal', color: 'rot', icon: null },
    ]) {
      const vorher = aufrufe('PUT').length;
      const r = await request(app)
        .put('/api/apps/3/knowledge/notebook/folders/style')
        .set(auth)
        .send({ ...el, ...falsch });
      expect(r.status).toBe(400);
      expect(aufrufe('PUT')).toHaveLength(vorher);
    }
  });

  it('legt einen Abschnitt im Bereich an, nie ohne Namen und nie heraus', async () => {
    const ok = await request(app)
      .post('/api/apps/3/knowledge/notebook/folders')
      .set(auth)
      .send({ ...el, path: 'Ideen' });
    expect(ok.status).toBe(201);
    expect(aufrufe('POST').at(-1)!['body']).toEqual({ collection: 'wissen', path: 'Kunden/Ideen' });
    const raus = await request(app)
      .post('/api/apps/3/knowledge/notebook/folders')
      .set(auth)
      .send({ ...el, path: '../Personal' });
    expect(raus.status).toBe(400);
    const leer = await request(app)
      .post('/api/apps/3/knowledge/notebook/folders')
      .set(auth)
      .send({ ...el, path: ' / ' });
    expect(leer.status).toBe(400);
  });

  it('Umbenennen und Reihenfolge reisen mit vollen Pfaden zu Core und kommen relativ zurück', async () => {
    const umb = await request(app)
      .post('/api/apps/3/knowledge/notebook/folders/rename')
      .set(auth)
      .send({ ...el, from: 'Meier', to: 'Meier GmbH' });
    expect(umb.body.data).toEqual({ path: 'Meier GmbH', notes: 2 });
    expect(aufrufe('POST').at(-1)!['body']).toMatchObject({
      old: 'Kunden/Meier',
      new: 'Kunden/Meier GmbH',
    });

    await request(app)
      .put('/api/apps/3/knowledge/notebook/order')
      .set(auth)
      .send({ ...el, folder: 'Meier', items: [{ id: MEIER, indent: 1 }] });
    expect(aufrufe('PUT').at(-1)!['body']).toEqual({
      collection: 'wissen',
      folder: 'Kunden/Meier',
      items: [{ id: MEIER, indent: 1 }],
    });
    await request(app)
      .put('/api/apps/3/knowledge/notebook/order')
      .set(auth)
      .send({ ...el, items: [{ id: HAHN }] });
    expect(aufrufe('PUT').at(-1)!['body']).toMatchObject({ folder: 'Kunden' });
  });

  it('ein Block reist mit vollem Ziel und dem Bereich zu Core (ADR 0524)', async () => {
    const res = await request(app)
      .post('/api/apps/3/knowledge/notebook/move-block')
      .set(auth)
      .send({
        ...el,
        folder: 'Meier',
        ids: [MEIER, HAHN],
        items: [{ id: MEIER }, { id: HAHN, indent: 3 }],
      });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ moved: 2, versions: { [MEIER]: 7, [HAHN]: 3 } });
    expect(aufrufe('POST').at(-1)).toMatchObject({
      path: '/api/v1/notes/move-block',
      body: {
        collection: 'wissen',
        folder: 'Kunden/Meier',
        ids: [MEIER, HAHN],
        items: [{ id: MEIER }, { id: HAHN, indent: 3 }],
        scope: 'Kunden',
      },
    });
    // Deeper than three levels, out of the area, without a page: rejected before Core is asked.
    for (const falsch of [
      { folder: 'Meier', ids: [MEIER], items: [{ id: MEIER, indent: 4 }] },
      { folder: '../Personal', ids: [MEIER], items: [{ id: MEIER }] },
      { folder: 'Meier', ids: [], items: [] },
    ]) {
      const vorher = aufrufe('POST').length;
      const r = await request(app)
        .post('/api/apps/3/knowledge/notebook/move-block')
        .set(auth)
        .send({ ...el, ...falsch });
      expect(r.status).toBe(400);
      expect(aufrufe('POST')).toHaveLength(vorher);
    }
  });

  it('auf einer Seite nur zum Lesen ordnet niemand', async () => {
    sicht = { gesperrt: new Set(), nurLesen: new Set([9]), rollen: new Set() };
    const res = await request(app)
      .put('/api/apps/3/knowledge/notebook/folders/order')
      .set(auth)
      .send({ ...el, paths: ['Leer'] });
    expect(res.status).toBe(403);
    expect(aufrufe('PUT')).toHaveLength(0);
  });
});

describe('Komfort im Bereich (Phase 4, Core ADR-068)', () => {
  it('Suche und Aufgaben zeigen nur den Bereich, relativ', async () => {
    const suche = await request(app)
      .get(`/api/apps/3/knowledge/notebook/search${q}&q=Ziegel`)
      .set(auth);
    expect(suche.body.data).toEqual([
      { id: MEIER, title: 'Dach Meier', folder: 'Meier', snippet: 'Ziegel' },
    ]);
    const aufgaben = await request(app).get(`/api/apps/3/knowledge/notebook/tasks${q}`).set(auth);
    expect(aufgaben.body.data).toEqual([
      { id: MEIER, title: 'Dach Meier', folder: 'Meier', line: 2, text: 'Ziegel' },
    ]);
    const aufruf = aufrufe('GET').find((c) => String(c['path']).startsWith('/api/v1/notes/tasks'));
    expect(String(aufruf!['path'])).toContain('folder=Kunden');
  });

  it('Abhaken nur im Bereich und nicht auf einer Lese-Seite', async () => {
    const ok = await request(app)
      .post(`/api/apps/3/knowledge/notebook/notes/${MEIER}/tasks/toggle`)
      .set(auth)
      .send({ ...el, line: 2, text: 'Ziegel', done: true });
    expect(ok.body.data).toEqual({ version: 6 });
    const draussen = await request(app)
      .post(`/api/apps/3/knowledge/notebook/notes/${LOHN}/tasks/toggle`)
      .set(auth)
      .send({ ...el, line: 0, text: 'x', done: true });
    expect(draussen.status).toBe(404);
    sicht = { gesperrt: new Set(), nurLesen: new Set([9]), rollen: new Set() };
    const lesen = await request(app)
      .post(`/api/apps/3/knowledge/notebook/notes/${MEIER}/tasks/toggle`)
      .set(auth)
      .send({ ...el, line: 2, text: 'Ziegel', done: true });
    expect(lesen.status).toBe(403);
  });

  it('Vorlage legt im Bereich an', async () => {
    const res = await request(app)
      .post('/api/apps/3/knowledge/notebook/from-template')
      .set(auth)
      .send({ ...el, template: 'Besprechung', title: 'Besprechung 2', folder: 'Meier' });
    expect(res.status).toBe(201);
    expect(aufrufe('POST').at(-1)!['body']).toMatchObject({
      template: 'Besprechung',
      folder: 'Kunden/Meier',
    });
  });

  it('die Notiz des Tages nur ohne Bereich — sonst entstünde sie außerhalb', async () => {
    const mitBereich = await request(app)
      .post('/api/apps/3/knowledge/notebook/daily')
      .set(auth)
      .send(el);
    expect(mitBereich.status).toBe(409);
    expect(aufrufe('POST')).toHaveLength(0);
    element = { element_type: 'notebook', config: {} };
    const ohne = await request(app).post('/api/apps/3/knowledge/notebook/daily').set(auth).send(el);
    expect(ohne.body.data).toMatchObject({ id: 'tag', folder: 'Tagesnotizen' });
  });
});

describe('am Arbeitsort (Phase 5, ADR 0384)', () => {
  const DACH = '44444444-4444-4444-4444-444444444444';
  const FREMD = '55555555-5555-5555-5555-555555555555';
  beforeEach(() => {
    queryMock.mockImplementation((sql: string) => {
      if (/application_user_role/.test(sql)) return alsMitglied('editor');
      if (/SELECT slug FROM app\.application WHERE id = \$1/.test(sql)) {
        return Promise.resolve({ rows: [{ slug: 'dach' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    element = {
      element_type: 'notebook',
      config: { collection: 'auftraege', recordKey: '${params.nr}' },
    };
    requestHttpConnectorJson.mockImplementation(
      (_a: number, _i: number, init: Record<string, unknown>) => {
        const pfad = String(init['path']);
        const methode = String(init['method'] ?? 'GET');
        if (methode === 'GET' && pfad.startsWith('/api/v1/notes?')) {
          return Promise.resolve({
            status: 200,
            data: [{ id: DACH, title: 'Baustelle A-1', folder: null }],
          });
        }
        if (pfad === `/api/v1/notes/${DACH}`) {
          return Promise.resolve({
            status: 200,
            data: {
              id: DACH,
              title: 'Baustelle A-1',
              folder: null,
              properties: { data_ref: ['app:dach/auftraege#A-1'] },
            },
          });
        }
        if (pfad === `/api/v1/notes/${FREMD}`) {
          return Promise.resolve({
            status: 200,
            data: {
              id: FREMD,
              title: 'Kita',
              folder: null,
              properties: { data_ref: ['app:dach/auftraege#A-2'] },
            },
          });
        }
        if (methode === 'POST' && pfad === '/api/v1/notes') {
          return Promise.resolve({ status: 201, data: { id: 'neu', ...(init['body'] as object) } });
        }
        return Promise.resolve({ status: 200, data: [] });
      }
    );
  });

  it('listet nur Seiten mit dem Anker des Datensatzes', async () => {
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes${q}&recordKey=A-1`)
      .set(auth);
    expect(res.body.data.notes.map((n: { title: string }) => n.title)).toEqual(['Baustelle A-1']);
    expect(res.body.data.folders).toEqual([]);
    const pfad = String(
      aufrufe('GET').find((c) => String(c['path']).startsWith('/api/v1/notes?'))!['path']
    );
    expect(decodeURIComponent(pfad)).toContain('property=data_ref=app:dach/auftraege#A-1');
  });

  it('eine Seite eines anderen Datensatzes gibt es hier nicht', async () => {
    const eigen = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${DACH}${q}&recordKey=A-1`)
      .set(auth);
    expect(eigen.status).toBe(200);
    const fremd = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${FREMD}${q}&recordKey=A-1`)
      .set(auth);
    expect(fremd.status).toBe(404);
  });

  it('eine neue Seite trägt den Anker im YAML-Kopf', async () => {
    await request(app)
      .post('/api/apps/3/knowledge/notebook/notes')
      .set(auth)
      .send({ ...el, recordKey: 'A-1', title: 'Material' });
    const body = String((aufrufe('POST').at(-1)!['body'] as Record<string, unknown>)['body_md']);
    expect(body).toContain('data_ref:');
    expect(body).toContain('"app:dach/auftraege#A-1"');
    expect(body).toContain('"app:dach/auftraege"');
  });

  it('ein fester Schlüssel am Element gewinnt gegen den mitgeschickten', async () => {
    element = { element_type: 'notebook', config: { collection: 'auftraege', recordKey: 'A-9' } };
    await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}&recordKey=A-1`).set(auth);
    const pfad = String(
      aufrufe('GET').find((c) => String(c['path']).startsWith('/api/v1/notes?'))!['path']
    );
    expect(decodeURIComponent(pfad)).toContain('#A-9');
  });

  it('Abschnitte anlegen und „Heute“ gibt es am Arbeitsort nicht', async () => {
    const abschnitt = await request(app)
      .post('/api/apps/3/knowledge/notebook/folders')
      .set(auth)
      .send({ ...el, recordKey: 'A-1', path: 'Ideen' });
    expect(abschnitt.status).toBe(409);
    const heute = await request(app)
      .post('/api/apps/3/knowledge/notebook/daily')
      .set(auth)
      .send({ ...el, recordKey: 'A-1' });
    expect(heute.status).toBe(409);
  });

  it('eine Tabelle als Token am Element wird abgelehnt — die Maske braucht sie fest', async () => {
    element = { element_type: 'notebook', config: { collection: '${params.tabelle}' } };
    const res = await request(app).get(`/api/apps/3/knowledge/notebook/notes${q}`).set(auth);
    expect(res.status).toBe(400);
  });
});

describe('mitAnker', () => {
  it('setzt den Anker vor einen Text ohne Kopf und in einen vorhandenen Kopf', async () => {
    const { mitAnker } = await import('../services/knowledge/notebook.js');
    expect(mitAnker('Text', ['app:dach'])).toBe('---\ndata_ref:\n  - "app:dach"\n---\nText');
    expect(mitAnker('---\nstatus: offen\n---\nText', ['app:dach'])).toBe(
      '---\ndata_ref:\n  - "app:dach"\nstatus: offen\n---\nText'
    );
  });
});

describe('Gleichstand mit der alten Seite (Phase 6, ADR 0385)', () => {
  beforeEach(() => {
    requestHttpConnectorJson.mockImplementation(
      (_a: number, _i: number, init: Record<string, unknown>) => {
        const pfad = String(init['path']);
        if (pfad === `/api/v1/notes/${MEIER}`) {
          return Promise.resolve({
            status: 200,
            data: {
              id: MEIER,
              title: 'Dach Meier',
              folder: 'Kunden/Meier',
              stewardship_label: 'Zuständig: anna',
              own_steward_user: 'anna',
            },
          });
        }
        if (pfad === `/api/v1/notes/${LOHN}`) {
          return Promise.resolve({
            status: 200,
            data: { id: LOHN, title: 'Lohnliste', folder: 'Personal' },
          });
        }
        if (pfad.endsWith('/revisions/2')) {
          return Promise.resolve({ status: 200, data: { body_md: 'alt', current_body_md: 'neu' } });
        }
        return Promise.resolve({ status: 200, data: {} });
      }
    );
  });

  it('die Seite trägt Zuständigkeit und eigene Angaben', async () => {
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${MEIER}${q}`)
      .set(auth);
    expect(res.body.data).toMatchObject({
      stewardshipLabel: 'Zuständig: anna',
      ownStewardUser: 'anna',
    });
  });

  it('Fassung im Bereich zum Vergleichen, außerhalb nicht', async () => {
    const ok = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${MEIER}/revisions/2${q}`)
      .set(auth);
    expect(ok.body.data).toEqual({ version: 2, bodyMd: 'alt', currentBodyMd: 'neu' });
    const draussen = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${LOHN}/revisions/2${q}`)
      .set(auth);
    expect(draussen.status).toBe(404);
  });

  it('Zuständigkeit und Vorschlag schicken genau die Felder, die Core liest', async () => {
    await request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}/stewardship`)
      .set(auth)
      .send({ ...el, stewardGroup: 'technik', reviewIntervalDays: 90 });
    expect(aufrufe('PUT').at(-1)!['body']).toEqual({
      steward_user: null,
      steward_group: 'technik',
      review_interval_days: 90,
    });
    await request(app)
      .post(`/api/apps/3/knowledge/notebook/notes/${MEIER}/proposals`)
      .set(auth)
      .send({ ...el, bodyMd: 'besser', reason: 'Vervollständigt', baseVersion: 4 });
    expect(aufrufe('POST').at(-1)!['body']).toEqual({
      body_md: 'besser',
      reason: 'Vervollständigt',
      base_version: 4,
    });
  });

  it('auf einer Seite nur zum Lesen weder Zuständigkeit noch Vorschlag', async () => {
    sicht = { gesperrt: new Set(), nurLesen: new Set([9]), rollen: new Set() };
    const z = await request(app)
      .post(`/api/apps/3/knowledge/notebook/notes/${MEIER}/stewardship/claim`)
      .set(auth)
      .send(el);
    expect(z.status).toBe(403);
    expect(aufrufe('POST')).toHaveLength(0);
  });
});
