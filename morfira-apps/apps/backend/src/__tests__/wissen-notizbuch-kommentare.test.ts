import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Comments on passages of a note (ADR 0521, Core ADR-088).
 *
 * The promise: **Commenting is not writing to the note.** The facade checks the element and its
 * area like every notebook route, but blocks comments neither in the element's read mode nor on a
 * page that is read-only; who may do what is decided by Core, and its rejection passes through.
 * Checked on the route against a simulated Core.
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
const { betriebsSprache } = await import('../services/texte/index.js');
const { listNotebookComments, kommentarAus } =
  await import('../services/knowledge/notebook-comments.js');

const app = createApp();
const token = signToken({
  userId: 3,
  username: 'anna',
  displayName: 'Anna',
  domain: 'morfira',
  roles: ['user', 'team'],
  isAdmin: false,
  isSuperAdmin: false,
});
const auth = { Authorization: `Bearer ${token}` };

const MEIER = '11111111-1111-1111-1111-111111111111';
const LOHN = '22222222-2222-2222-2222-222222222222';
const K1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const K2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const NOTIZEN = [
  { id: MEIER, title: 'Dach Meier', folder: 'Kunden/Meier', visibility: 'shared', owner: 'chef' },
  { id: LOHN, title: 'Lohnliste', folder: 'Personal', visibility: 'shared', owner: 'chef' },
];

/** So antwortet Core (snake_case). */
const zeile = (extra: Record<string, unknown> = {}) => ({
  id: K1,
  document_id: MEIER,
  author: 'bert',
  body: 'Stimmt der Satz noch?',
  quote: 'Stundensatz: 55 €',
  parent_id: null,
  created_at: '2026-11-26T09:00:00+00:00',
  updated_at: null,
  resolved_at: null,
  resolved_by: null,
  can_edit: false,
  can_resolve: true,
  ...extra,
});

/** What Core answers to a comment call — can be overridden per test. */
let kommentarAntwort: ((init: Record<string, unknown>) => { status: number; data: unknown }) | null;

function core() {
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) => {
      const pfad = String(init['path']);
      const methode = String(init['method'] ?? 'GET');
      if (pfad.includes('/comments')) {
        if (kommentarAntwort) return Promise.resolve(kommentarAntwort(init));
        if (methode === 'GET') {
          return Promise.resolve({
            status: 200,
            data: [
              zeile(),
              zeile({
                id: K2,
                author: 'anna',
                body: 'Ja, seit Januar.',
                quote: null,
                parent_id: K1,
                can_edit: true,
              }),
            ],
          });
        }
        if (methode === 'POST') {
          const body = init['body'] as Record<string, unknown>;
          return Promise.resolve({
            status: 201,
            data: zeile({
              id: K2,
              author: 'anna',
              body: body['body'],
              quote: body['quote'] ?? null,
              parent_id: body['parent_id'] ?? null,
              can_edit: true,
            }),
          });
        }
        if (methode === 'PUT') {
          const body = init['body'] as Record<string, unknown>;
          return Promise.resolve({
            status: 200,
            data: zeile({
              ...(body['body'] !== undefined
                ? { body: body['body'], updated_at: '2026-11-26T10:00:00+00:00' }
                : {}),
              ...(body['resolved'] === true
                ? { resolved_at: '2026-11-26T10:00:00+00:00', resolved_by: 'anna' }
                : {}),
            }),
          });
        }
        return Promise.resolve({ status: 204, data: null });
      }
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
            data: { ...n, body_md: '# Text', version: 4, open_proposals: 1, open_comments: 2 },
          });
        }
        return Promise.resolve({ status: 200, data: { ...n, version: 5 } });
      }
      return Promise.resolve({ status: 500, data: {} });
    }
  );
}

/** Die Aufrufe an Cores Kommentar-Routen. */
const kommentarAufrufe = () =>
  requestHttpConnectorJson.mock.calls
    .map((c) => c[2] as Record<string, unknown>)
    .filter((i) => String(i['path']).includes('/comments'));

beforeEach(() => {
  queryMock
    .mockReset()
    .mockImplementation((sql: string) =>
      /application_user_role/.test(sql)
        ? alsMitglied('viewer')
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
  requestHttpConnectorJson.mockReset();
  kommentarAntwort = null;
  core();
  variablen = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };
  element = { element_type: 'notebook', config: { scope: 'Kunden' } };
  sicht = 'alle';
});

const q = '?pageId=9&elementId=5';
const el = { pageId: 9, elementId: 5 };
const basis = `/api/apps/3/knowledge/notebook/notes/${MEIER}/comments`;

// ─────────────────────────────────────────────────────────────────── Vertrag

describe('der Vertrag der Kommentar-Routen', () => {
  it('GET liefert die Kommentare in camelCase, in der Reihenfolge von Core', async () => {
    const res = await request(app).get(`${basis}${q}`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        id: K1,
        noteId: MEIER,
        author: 'bert',
        body: 'Stimmt der Satz noch?',
        quote: 'Stundensatz: 55 €',
        parentId: null,
        createdAt: '2026-11-26T09:00:00+00:00',
        updatedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        canEdit: false,
        canResolve: true,
      },
      {
        id: K2,
        noteId: MEIER,
        author: 'anna',
        body: 'Ja, seit Januar.',
        quote: null,
        parentId: K1,
        createdAt: '2026-11-26T09:00:00+00:00',
        updatedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        canEdit: true,
        canResolve: true,
      },
    ]);
    expect(kommentarAufrufe()).toHaveLength(1);
    expect(kommentarAufrufe()[0]!['path']).toBe(`/api/v1/notes/${MEIER}/comments`);
  });

  it('die Identität des Menschen reist mit — Name und Gruppen aus der Anmeldung', async () => {
    await request(app).get(`${basis}${q}`).set(auth);
    expect(kommentarAufrufe()[0]!['headers']).toEqual({
      'X-End-User': 'anna',
      'X-End-User-Groups': 'user,team',
      // The language of the request (AP9, Core ADR-112) — no Accept-Language: the instance default.
      'X-End-User-Language': betriebsSprache(),
    });
  });

  it('POST legt an: Text, Zitat und Bezug gehen an Core, zurück kommt der Kommentar', async () => {
    const res = await request(app)
      .post(basis)
      .set(auth)
      .send({ ...el, body: '  Gilt das ab 2027?  ', quote: 'Anfahrt: 30 €', parentId: K1 });
    expect(res.status).toBe(201);
    expect(kommentarAufrufe()[0]).toMatchObject({
      method: 'POST',
      path: `/api/v1/notes/${MEIER}/comments`,
      body: { body: 'Gilt das ab 2027?', quote: 'Anfahrt: 30 €', parent_id: K1 },
    });
    expect(res.body.data).toMatchObject({
      id: K2,
      noteId: MEIER,
      author: 'anna',
      body: 'Gilt das ab 2027?',
      quote: 'Anfahrt: 30 €',
      parentId: K1,
      canEdit: true,
    });
  });

  it('ohne Zitat und ohne Bezug gilt der Kommentar der ganzen Notiz', async () => {
    const res = await request(app)
      .post(basis)
      .set(auth)
      .send({ ...el, body: 'Allgemein', quote: '  ' });
    expect(res.status).toBe(201);
    // The element is in the request body, but not in the one to Core.
    expect(kommentarAufrufe()[0]!['body']).toEqual({ body: 'Allgemein' });
    expect(res.body.data.quote).toBeNull();
    expect(res.body.data.parentId).toBeNull();
  });

  it('PATCH ändert Text und/oder erledigt — an Core als PUT mit genau dem, was mitkam', async () => {
    const erledigt = await request(app)
      .patch(`${basis}/${K1}`)
      .set(auth)
      .send({ ...el, resolved: true });
    expect(erledigt.status).toBe(200);
    expect(kommentarAufrufe()[0]).toMatchObject({
      method: 'PUT',
      path: `/api/v1/notes/${MEIER}/comments/${K1}`,
    });
    expect(kommentarAufrufe()[0]!['body']).toEqual({ resolved: true });
    expect(erledigt.body.data).toMatchObject({
      resolvedAt: '2026-11-26T10:00:00+00:00',
      resolvedBy: 'anna',
      updatedAt: null,
    });

    const text = await request(app)
      .patch(`${basis}/${K1}`)
      .set(auth)
      .send({ ...el, body: 'Neu gefasst', resolved: false });
    expect(kommentarAufrufe()[1]!['body']).toEqual({ body: 'Neu gefasst', resolved: false });
    expect(text.body.data).toMatchObject({ body: 'Neu gefasst', resolvedAt: null });
    expect(text.body.data.updatedAt).not.toBeNull();
  });

  it('DELETE löscht und antwortet mit einem Körper', async () => {
    const res = await request(app).delete(`${basis}/${K1}${q}`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { ok: true } });
    expect(kommentarAufrufe()[0]).toMatchObject({
      method: 'DELETE',
      path: `/api/v1/notes/${MEIER}/comments/${K1}`,
    });
  });

  it('die Seite nennt ihre offenen Gespräche', async () => {
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${MEIER}${q}`)
      .set(auth);
    expect(res.body.data.openComments).toBe(2);
    expect(res.body.data.openProposals).toBe(1);
  });

  it('fehlt eine Angabe von Core, gilt für Rechte „nein“', () => {
    expect(kommentarAus({ id: K1, document_id: MEIER })).toMatchObject({
      canEdit: false,
      canResolve: false,
      quote: null,
      parentId: null,
      updatedAt: null,
    });
  });
});

// ─────────────────────────────────────────────────────────────────── Eingaben

describe('was die Fassade selbst abweist, bevor Core gefragt wird', () => {
  it.each([
    ['leerer Text', { body: '   ' }],
    ['zu langer Text', { body: 'x'.repeat(4001) }],
    ['zu langes Zitat', { body: 'ok', quote: 'q'.repeat(501) }],
    ['Bezug ohne Kennung', { body: 'ok', parentId: 'k1' }],
    ['kein Text', {}],
  ])('POST: %s', async (_name, koerper) => {
    const res = await request(app)
      .post(basis)
      .set(auth)
      .send({ ...el, ...koerper });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });

  it('die Grenzen selbst gehen durch: 4000 Zeichen Text, 500 Zeichen Zitat', async () => {
    const res = await request(app)
      .post(basis)
      .set(auth)
      .send({ ...el, body: 'x'.repeat(4000), quote: 'q'.repeat(500) });
    expect(res.status).toBe(201);
  });

  it('PATCH ohne Änderung und mit unbrauchbarer Kennung', async () => {
    const leer = await request(app).patch(`${basis}/${K1}`).set(auth).send(el);
    expect(leer.status).toBe(400);
    const kennung = await request(app)
      .patch(`${basis}/nicht-da`)
      .set(auth)
      .send({ ...el, resolved: true });
    expect(kennung.status).toBe(400);
    expect(kennung.body.code).toBe('BAD_REQUEST');
    const loeschen = await request(app).delete(`${basis}/nicht-da${q}`).set(auth);
    expect(loeschen.status).toBe(400);
    expect(kommentarAufrufe()).toHaveLength(0);
  });

  it('ohne Element in der Anfrage geht nichts', async () => {
    expect((await request(app).get(basis).set(auth)).status).toBe(400);
    expect((await request(app).delete(`${basis}/${K1}`).set(auth)).status).toBe(400);
    const anlegen = await request(app).post(basis).set(auth).send({ body: 'ok' });
    expect(anlegen.status).toBe(400);
    const aendern = await request(app).patch(`${basis}/${K1}`).set(auth).send({ resolved: true });
    expect(aendern.status).toBe(400);
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────── element check

describe('die Element-Prüfung gilt wie bei jeder Notizbuch-Route', () => {
  const alle = () => [
    request(app).get(`${basis}${q}`).set(auth),
    request(app)
      .post(basis)
      .set(auth)
      .send({ ...el, body: 'ok' }),
    request(app)
      .patch(`${basis}/${K1}`)
      .set(auth)
      .send({ ...el, resolved: true }),
    request(app).delete(`${basis}/${K1}${q}`).set(auth),
  ];

  it('ohne Notizbuch-Element auf der Seite: 403, Core wird nicht gefragt', async () => {
    element = null;
    for (const res of await Promise.all(alle())) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });

  it('eine Seite außerhalb des Bereichs hat hier keine Kommentare — auch nicht über ihre Kennung', async () => {
    const fremd = `/api/apps/3/knowledge/notebook/notes/${LOHN}/comments`;
    const antworten = await Promise.all([
      request(app).get(`${fremd}${q}`).set(auth),
      request(app)
        .post(fremd)
        .set(auth)
        .send({ ...el, body: 'ok' }),
      request(app)
        .patch(`${fremd}/${K1}`)
        .set(auth)
        .send({ ...el, resolved: true }),
      request(app).delete(`${fremd}/${K1}${q}`).set(auth),
    ]);
    for (const res of antworten) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    expect(kommentarAufrufe()).toHaveLength(0);
  });

  it('ohne Bereich am Element sind die Kommentare jeder sichtbaren Seite erreichbar', async () => {
    element = { element_type: 'notebook', config: {} };
    const res = await request(app)
      .get(`/api/apps/3/knowledge/notebook/notes/${LOHN}/comments${q}`)
      .set(auth);
    expect(res.status).toBe(200);
  });

  it('ohne Anmeldung: 401, und der Dienst selbst verlangt einen Menschen', async () => {
    const res = await request(app).get(`${basis}${q}`);
    expect(res.status).toBe(401);
    // Outside a request there is no end user — no look at the note, no call.
    await expect(
      listNotebookComments(
        { appId: 3, context: { app: variablen } as ContextTree, scope: null },
        MEIER
      )
    ).rejects.toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
    expect(requestHttpConnectorJson).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────── Lesemodus

describe('Kommentieren ist kein Schreiben an der Notiz', () => {
  const schreibend = () => [
    request(app)
      .post(basis)
      .set(auth)
      .send({ ...el, body: 'ok' }),
    request(app)
      .patch(`${basis}/${K1}`)
      .set(auth)
      .send({ ...el, resolved: true }),
    request(app).delete(`${basis}/${K1}${q}`).set(auth),
  ];

  /** Counter-check: in the same situation, saving the page is blocked. */
  const speichern = () =>
    request(app)
      .put(`/api/apps/3/knowledge/notebook/notes/${MEIER}`)
      .set(auth)
      .send({ ...el, bodyMd: 'x' });

  it('readOnly am Element sperrt das Speichern, die Kommentare nicht', async () => {
    element = { element_type: 'notebook', config: { scope: 'Kunden', readOnly: true } };
    expect((await speichern()).status).toBe(403);
    const [anlegen, aendern, loeschen] = await Promise.all(schreibend());
    expect(anlegen!.status).toBe(201);
    expect(aendern!.status).toBe(200);
    expect(loeschen!.status).toBe(200);
    expect((await request(app).get(`${basis}${q}`).set(auth)).status).toBe(200);
  });

  it('eine Seite nur zum Lesen ebenso', async () => {
    sicht = { gesperrt: new Set(), nurLesen: new Set([9]), rollen: new Set() };
    expect((await speichern()).status).toBe(403);
    const [anlegen, aendern, loeschen] = await Promise.all(schreibend());
    expect(anlegen!.status).toBe(201);
    expect(aendern!.status).toBe(200);
    expect(loeschen!.status).toBe(200);
  });
});

// ─────────────────────────────────────────────────────────────────── Core entscheidet

describe('was Core ablehnt, reist durch', () => {
  it.each([
    [403, 'FORBIDDEN', "Only its author may change a comment's text", 403],
    [404, 'NOT_FOUND', 'Comment not found', 404],
    [409, 'CONFLICT', 'The note is in the trash — restore it before commenting', 409],
  ])('Core %i → %s mit Cores Meldung', async (status, code, message, erwartet) => {
    kommentarAntwort = () => ({ status, data: { code: 'X', message } });
    const res = await request(app)
      .patch(`${basis}/${K1}`)
      .set(auth)
      .send({ ...el, body: 'umgeschrieben' });
    expect(res.status).toBe(erwartet);
    expect(res.body.code).toBe(code);
    expect(res.body.message).toBe(message);
  });

  it('jede Route reicht eine Ablehnung durch, nicht nur das Ändern', async () => {
    kommentarAntwort = () => ({ status: 403, data: { message: 'Nein' } });
    const antworten = await Promise.all([
      request(app).get(`${basis}${q}`).set(auth),
      request(app)
        .post(basis)
        .set(auth)
        .send({ ...el, body: 'ok' }),
      request(app).delete(`${basis}/${K1}${q}`).set(auth),
    ]);
    for (const res of antworten) {
      expect(res.status).toBe(403);
      expect(res.body.message).toBe('Nein');
    }
  });

  it('eine unerwartete Antwort wird ein Connector-Fehler mit dem Status von Core', async () => {
    kommentarAntwort = () => ({ status: 400, data: { message: 'A comment needs a text' } });
    const res = await request(app)
      .post(basis)
      .set(auth)
      .send({ ...el, body: 'ok' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CONNECTOR_ERROR');
    expect(res.body.message).toContain('A comment needs a text');
    expect(res.body.message).toContain('HTTP 400');
  });

  it('sieht der Mensch die Notiz nicht, kommt es gar nicht erst zu den Kommentaren', async () => {
    requestHttpConnectorJson.mockImplementation(() =>
      Promise.resolve({ status: 404, data: { message: 'Note not found' } })
    );
    const res = await request(app).get(`${basis}${q}`).set(auth);
    expect(res.status).toBe(404);
    expect(kommentarAufrufe()).toHaveLength(0);
  });

  it('ohne eingerichtetes Wissen: 409', async () => {
    variablen = {};
    const res = await request(app).get(`${basis}${q}`).set(auth);
    expect(res.status).toBe(409);
  });
});
