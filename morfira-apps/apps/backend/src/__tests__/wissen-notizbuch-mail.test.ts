import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Filing a mail as a note (ADR 0525, Core ADR-090).
 *
 * The promises: the facade passes the mail to Core as raw bytes, puts the target into the
 * notebook's area, tells Core the area, stays "nur für mich" (only for me) as long as nobody
 * explicitly says `shared`, and passes on nothing that is not allowed: path leading out, read-only
 * page, uploads switched off. It shows the answer's folder relative to the area.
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
const { signToken } = await import('../middleware/auth.js');
const { filedMail } = await import('../services/knowledge/notebook-mail.js');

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
const NOTIZ = '11111111-1111-1111-1111-111111111111';
const BASIS = '/api/apps/3/knowledge/notebook/mail';
const q = '?pageId=9&elementId=5';

beforeEach(() => {
  queryMock
    .mockReset()
    .mockImplementation((sql: string) =>
      /application_user_role/.test(sql)
        ? alsMitglied('editor')
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
  requestHttpConnectorJson.mockReset();
  postHttpConnectorBytes.mockReset().mockResolvedValue({
    duplicate: false,
    note: { id: NOTIZ, title: 'Angebot', folder: 'Kunden/Post' },
    attachments: ['Angebot.pdf'],
    original: 'Angebot.eml',
    skipped: [{ name: 'setup.exe', reason: 'type' }],
  });
  assertFeatureEnabled.mockReset().mockResolvedValue(undefined);
  variablen = { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' };
  element = { element_type: 'notebook', config: { scope: 'Kunden' } };
  sicht = 'alle';
});

const ablegen = (query: string, body = 'From: a@example.org\r\nSubject: Angebot\r\n\r\nText') =>
  request(app)
    .post(`${BASIS}${q}${query}`)
    .set(auth)
    .set('Content-Type', 'message/rfc822')
    .send(Buffer.from(body));

describe('Mail ablegen (ADR 0525)', () => {
  it('reicht rohe Bytes mit Ziel im Bereich weiter, privat als Vorgabe, Ordner relativ zurück', async () => {
    const res = await ablegen('&folder=Post&filename=Angebot.eml');
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      duplicate: false,
      note: { id: NOTIZ, title: 'Angebot', folder: 'Post' },
      attachments: ['Angebot.pdf'],
      original: 'Angebot.eml',
      skipped: [{ name: 'setup.exe', reason: 'type' }],
    });
    const [, , pfad, query, bytes, , kopf] = postHttpConnectorBytes.mock.calls[0]!;
    expect(pfad).toBe('/api/v1/notes/mail');
    expect(query).toEqual({
      collection: 'wissen',
      folder: 'Kunden/Post',
      visibility: 'private',
      filename: 'Angebot.eml',
      scope: 'Kunden',
    });
    expect(Buffer.from(bytes as Uint8Array).toString()).toContain('Subject: Angebot');
    expect(kopf).toEqual({ 'X-End-User': 'anna' });
    expect(assertFeatureEnabled).toHaveBeenCalledWith('fileUploads');
  });

  it('geteilt nur auf ausdrücklichen Wunsch, alles andere bleibt privat', async () => {
    await ablegen('&visibility=shared');
    await ablegen('&visibility=alle');
    const sichtbarkeiten = postHttpConnectorBytes.mock.calls.map(
      (c) => (c[3] as Record<string, string>)['visibility']
    );
    expect(sichtbarkeiten).toEqual(['shared', 'private']);
  });

  it('kein Pfad hinaus, keine Lese-Seite, keine Uploads, wenn abgeschaltet — nichts erreicht Core', async () => {
    expect((await ablegen('&folder=../Personal')).status).toBe(400);
    sicht = { seiten: new Set([9]), nurLesen: new Set([9]) };
    expect((await ablegen('')).status).toBe(403);
    sicht = 'alle';
    assertFeatureEnabled.mockRejectedValueOnce(
      Object.assign(new Error('off'), { statusCode: 403, code: 'FEATURE_DISABLED' })
    );
    expect((await ablegen('')).status).not.toBe(201);
    expect(postHttpConnectorBytes).not.toHaveBeenCalled();
  });

  it('eine Dublette kommt als solche zurück, ohne Bereichspfad', () => {
    expect(
      filedMail(
        { duplicate: true, note: { id: NOTIZ, title: 'Angebot', folder: 'Kunden' } },
        'Kunden'
      )
    ).toEqual({
      duplicate: true,
      note: { id: NOTIZ, title: 'Angebot', folder: null },
      attachments: [],
      original: null,
      skipped: [],
    });
  });
});
