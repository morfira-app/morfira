import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Import of a vault into the notebook (ADR 0503, Core ADR-077).
 *
 * The promise: **A notebook imports only into its area, and only where it may write.** The run
 * lives in Core; the facade puts the target into the area, shows only runs with a target in it, and
 * passes on pieces only once the run belongs there. Every promise has its counter-check.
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
const postHttpConnectorBytes = vi.fn();
vi.mock('../services/http-connectors/service.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  connectorIdByName: () => Promise.resolve(7),
  requestHttpConnectorJson: (...a: unknown[]) => requestHttpConnectorJson(...a),
  postHttpConnectorBytes: (...a: unknown[]) => postHttpConnectorBytes(...a),
}));
vi.mock('../services/ai/end-user-context.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  endUserHeaders: () => ({ 'X-End-User': 'anna' }),
}));
const assertFeatureEnabled = vi.fn();
vi.mock('../services/feature-flags.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assertFeatureEnabled: (...a: unknown[]) => assertFeatureEnabled(...a),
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
const { AppError } = await import('../middleware/error-handler.js');
const { signToken } = await import('../middleware/auth.js');
const { IMPORT_PART_MAX_BYTES, defaultImportFolder, importAus } =
  await import('../services/knowledge/notebook-import.js');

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

const EIGEN = '11111111-1111-1111-1111-111111111111';
const FREMD = '22222222-2222-2222-2222-222222222222';

/** What Core knows about runs: one in the area "Kunden", one outside. */
const LAEUFE: Record<string, Record<string, unknown>> = {
  [EIGEN]: { id: EIGEN, name: 'Vault', folder: 'Kunden/Import/Vault', status: 'uploading' },
  [FREMD]: { id: FREMD, name: 'Lohn', folder: 'Personal/Import/Lohn', status: 'done' },
};

function core() {
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) => {
      const pfad = String(init['path']);
      const methode = String(init['method'] ?? 'GET');
      if (methode === 'GET' && pfad.startsWith('/api/v1/notes/imports?')) {
        return Promise.resolve({ status: 200, data: Object.values(LAEUFE) });
      }
      if (methode === 'POST' && pfad === '/api/v1/notes/imports') {
        const body = init['body'] as Record<string, unknown>;
        return Promise.resolve({ status: 201, data: { id: EIGEN, status: 'uploading', ...body } });
      }
      const lauf = /^\/api\/v1\/notes\/imports\/([0-9a-f-]{36})(?:\/(\w+))?$/.exec(pfad);
      if (lauf) {
        const row = LAEUFE[lauf[1]!];
        if (!row) return Promise.resolve({ status: 404, data: { message: 'Import not found' } });
        return Promise.resolve({ status: 200, data: { ...row, schritt: lauf[2] ?? null } });
      }
      return Promise.resolve({ status: 500, data: {} });
    }
  );
  postHttpConnectorBytes.mockImplementation(() => Promise.resolve({ ...LAEUFE[EIGEN], parts: 1 }));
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
  postHttpConnectorBytes.mockReset();
  assertFeatureEnabled.mockReset().mockResolvedValue(undefined);
  core();
  variablen = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };
  element = { element_type: 'notebook', config: { scope: 'Kunden' } };
  sicht = 'alle';
});

const BASIS = '/api/apps/3/knowledge/notebook/imports';
const q = '?pageId=9&elementId=5';
const el = { pageId: 9, elementId: 5 };

describe('der Zielordner liegt im Bereich', () => {
  it('ohne Angabe Import/<Name> im Bereich — Core bekommt den vollen Pfad, die Seite den relativen', async () => {
    const res = await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'Mein Vault' });
    expect(res.status).toBe(201);
    const [anlegen] = aufrufe('POST');
    expect(anlegen!['body']).toMatchObject({
      collection: 'wissen',
      name: 'Mein Vault',
      folder: 'Kunden/Import/Mein Vault',
      visibility: 'shared',
      profile: 'auto',
    });
    expect(res.body.data.folder).toBe('Import/Mein Vault');
  });

  it('ein eigener Zielordner gilt relativ zum Bereich und kommt nicht heraus', async () => {
    await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'V', folder: 'Altbestand' });
    expect(aufrufe('POST')[0]!['body']).toMatchObject({ folder: 'Kunden/Altbestand' });

    requestHttpConnectorJson.mockClear();
    const raus = await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'V', folder: '../Personal' });
    expect(raus.status).toBe(400);
    expect(aufrufe('POST')).toEqual([]);
  });

  it('ein Schrägstrich im Namen macht keinen zweiten Ordner (rein)', () => {
    expect(defaultImportFolder('a/b')).toBe('Import/a_b');
    expect(defaultImportFolder('  ')).toBe('Import/Vault');
  });
});

describe('Läufe außerhalb des Bereichs gibt es hier nicht', () => {
  it('die Liste zeigt nur Läufe mit Ziel im Bereich', async () => {
    const res = await request(app).get(`${BASIS}${q}`).set(auth);
    expect(res.status).toBe(200);
    expect(res.body.data.map((l: { id: string }) => l.id)).toEqual([EIGEN]);
  });

  it('ein fremder Lauf ist nicht lesbar und nicht zurückzunehmen — Core sieht keinen Schritt', async () => {
    expect((await request(app).get(`${BASIS}/${FREMD}${q}`).set(auth)).status).toBe(404);
    const undo = await request(app).post(`${BASIS}/${FREMD}/undo`).set(auth).send(el);
    expect(undo.status).toBe(404);
    expect(aufrufe('POST')).toEqual([]);
    // Counter-check: the own run goes through, with the step in the Core path.
    const eigen = await request(app).post(`${BASIS}/${EIGEN}/undo`).set(auth).send(el);
    expect(eigen.status).toBe(200);
    expect(aufrufe('POST').map((i) => i['path'])).toEqual([`/api/v1/notes/imports/${EIGEN}/undo`]);
  });

  it('Stücke gehen nur an einen eigenen Lauf, mit Index und als rohe Bytes', async () => {
    const fremd = await request(app)
      .post(`${BASIS}/${FREMD}/parts${q}&index=0`)
      .set(auth)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('PK'));
    expect(fremd.status).toBe(404);
    expect(postHttpConnectorBytes).not.toHaveBeenCalled();

    const eigen = await request(app)
      .post(`${BASIS}/${EIGEN}/parts${q}&index=0`)
      .set(auth)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('PK'));
    expect(eigen.status).toBe(200);
    const [, , pfad, query, bytes, mime, kopf] = postHttpConnectorBytes.mock.calls[0]!;
    expect(pfad).toBe(`/api/v1/notes/imports/${EIGEN}/parts`);
    expect(query).toEqual({ index: '0' });
    expect(Buffer.from(bytes as Uint8Array).toString()).toBe('PK');
    expect(mime).toBe('application/octet-stream');
    expect(kopf).toEqual({ 'X-End-User': 'anna' });
  });

  it('ein Stück über 8 MB wird nicht weitergereicht', async () => {
    const res = await request(app)
      .post(`${BASIS}/${EIGEN}/parts${q}&index=0`)
      .set(auth)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(IMPORT_PART_MAX_BYTES + 1));
    expect(res.status).toBe(413);
    expect(postHttpConnectorBytes).not.toHaveBeenCalled();
  });
});

describe('Schreibrecht', () => {
  it('auf einer Seite nur zum Lesen: Liste ja, Anlegen, Stücke und Rückgängig nein', async () => {
    sicht = { seiten: new Set([9]), nurLesen: new Set([9]) };
    expect((await request(app).get(`${BASIS}${q}`).set(auth)).status).toBe(200);
    const anlegen = await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'V' });
    expect(anlegen.status).toBe(403);
    const stueck = await request(app)
      .post(`${BASIS}/${EIGEN}/parts${q}&index=0`)
      .set(auth)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('PK'));
    expect(stueck.status).toBe(403);
    const undo = await request(app).post(`${BASIS}/${EIGEN}/undo`).set(auth).send(el);
    expect(undo.status).toBe(403);
    expect(aufrufe('POST')).toEqual([]);
    expect(postHttpConnectorBytes).not.toHaveBeenCalled();
  });

  it('ohne Datei-Uploads (Schalter) legt niemand einen Import an', async () => {
    assertFeatureEnabled.mockRejectedValue(new AppError(403, 'FEATURE_DISABLED', 'off'));
    const res = await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'V' });
    expect(res.status).toBe(403);
    expect(aufrufe('POST')).toEqual([]);
  });

  it('ein Notizbuch am Arbeitsort importiert nicht', async () => {
    element = { element_type: 'notebook', config: { collection: 'auftraege', recordKey: 'A-1' } };
    queryMock.mockImplementation((sql: string) => {
      if (/application_user_role/.test(sql)) return alsMitglied('editor');
      if (/SELECT slug FROM app\.application WHERE id = \$1/.test(sql)) {
        return Promise.resolve({ rows: [{ slug: 'dach' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'V' });
    expect(res.status).toBe(409);
    expect(aufrufe('POST')).toEqual([]);
  });
});

describe('Transport', () => {
  it('ein Stück passt unter die Grenze von nginx für /api/', () => {
    const conf = readFileSync(new URL('../../../frontend/nginx.conf', import.meta.url), 'utf8');
    const block = /location \/api\/ \{([\s\S]*?)\n\s*\}/.exec(conf)?.[1] ?? '';
    const mb = Number(/client_max_body_size (\d+)m;/.exec(block)?.[1] ?? 0);
    expect(mb * 1024 * 1024).toBeGreaterThan(IMPORT_PART_MAX_BYTES + 64 * 1024);
  });

  it('Cores Vorschau kommt in der Form der Oberfläche an (rein)', () => {
    const lauf = importAus(
      {
        id: EIGEN,
        name: 'V',
        folder: 'Kunden/Import/V',
        status: 'ready',
        preview: {
          notes: 2,
          attachments: 1,
          counts: { renamed: 1, not_imported: 3 },
          renamed: ['A.md → A (2)'],
          not_imported: ['x.canvas: Canvas wird nicht übernommen'],
        },
      },
      'Kunden'
    );
    expect(lauf.folder).toBe('Import/V');
    expect(lauf.preview).toMatchObject({
      notes: 2,
      attachments: 1,
      counts: { renamed: 1, notImported: 3 },
      notImported: ['x.canvas: Canvas wird nicht übernommen'],
    });
    // Counter-check: an unknown state is not passed through.
    expect(importAus({ status: 'kaputt' }, null).status).toBe('failed');
  });
});

describe('Import-Profile (ADR 0508, Core ADR-082)', () => {
  it('das gewählte Profil reist zu Core, ein unbekanntes wird vorher abgewiesen', async () => {
    const res = await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'Graph', profile: 'logseq' });
    expect(res.status).toBe(201);
    expect(aufrufe('POST')[0]!['body']).toMatchObject({ profile: 'logseq' });

    requestHttpConnectorJson.mockClear();
    const falsch = await request(app)
      .post(BASIS)
      .set(auth)
      .send({ ...el, name: 'X', profile: 'onenote' });
    // OneNote (6c) does not exist — Joplin and Evernote do (6b).
    expect(falsch.status).toBe(400);
    expect(aufrufe('POST')).toEqual([]);
  });

  it('die Vorschau nennt das erkannte Profil und seine Hinweise (rein)', () => {
    const lauf = importAus(
      {
        status: 'ready',
        profile: 'auto',
        preview: { profile: 'notion', profile_notices: ['Notion: 3 Namen'], notes: 3 },
      },
      null
    );
    expect(lauf.profile).toBe('auto');
    expect(lauf.preview).toMatchObject({ profile: 'notion', profileNotices: ['Notion: 3 Namen'] });
  });
});

describe('Import-Profile Joplin und Evernote (Phase 6b)', () => {
  it('beide reisen zu Core', async () => {
    for (const profile of ['joplin', 'evernote'] as const) {
      requestHttpConnectorJson.mockClear();
      const res = await request(app)
        .post(BASIS)
        .set(auth)
        .send({ ...el, name: 'Export', profile });
      expect(res.status).toBe(201);
      expect(aufrufe('POST')[0]!['body']).toMatchObject({ profile });
    }
  });
});
