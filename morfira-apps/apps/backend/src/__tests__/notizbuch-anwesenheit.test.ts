import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { ContextTree } from '@morfira/types';
import { alsMitglied } from './helpers/rolle.js';

/**
 * Presence on a notebook page (ADR 0520).
 *
 * The promise: **names exist only for pages you may read** — the first report asks Core,
 * after that it holds for five minutes. Presence is not writing: it also works on a notebook
 * that is read-only. And it expires by itself.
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
vi.mock('../services/app-variables.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  applyAppVariables: (context: ContextTree) => {
    Object.assign(context.app, { WISSEN_CONNECTOR: 'core-notes', WISSEN_COLLECTION: 'wissen' });
    return Promise.resolve();
  },
}));
let element: { element_type: string; config: Record<string, unknown> } | null = null;
vi.mock('../services/ai/element-context-sources.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runtimeAiElement: () => Promise.resolve(element ?? undefined),
}));
vi.mock('../services/seitenrecht/sichtbar.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  sichtbareSeiten: () => Promise.resolve('alle'),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { beatNotePresence, leaveNotePresence, NOTE_PRESENCE_TTL_MS } =
  await import('../services/knowledge/notebook-presence.js');

const app = createApp();
const tokenFuer = (username: string, userId: number) =>
  signToken({
    userId,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  });
const NOTIZ = '11111111-1111-1111-1111-111111111111';
const FREMD = '99999999-9999-9999-9999-999999999999';
const pfad = (id: string) => `/api/apps/3/knowledge/notebook/notes/${id}/presence`;
const melde = (wer: string, nr: number, id: string, editing: boolean) =>
  request(app)
    .post(pfad(id))
    .set('Authorization', `Bearer ${tokenFuer(wer, nr)}`)
    .send({ pageId: 2, elementId: 9, editing });

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation(() => alsMitglied());
  requestHttpConnectorJson.mockReset();
  requestHttpConnectorJson.mockImplementation(
    (_app: number, _id: number, init: Record<string, unknown>) =>
      String(init['path']).includes(NOTIZ)
        ? Promise.resolve({
            status: 200,
            data: { id: NOTIZ, title: 'Dach', folder: null, body_md: '', version: 1 },
          })
        : Promise.resolve({ status: 404, data: { message: 'Note not found' } })
  );
  element = { element_type: 'notebook', config: {} };
});

describe('die Bausteine (rein)', () => {
  it('gibt die anderen zurück, Schreibende zuerst — nie den Meldenden selbst', () => {
    const reg = new Map();
    beatNotePresence(reg, 'n', 'bernd', false, 0);
    beatNotePresence(reg, 'n', 'carla', true, 0);
    expect(beatNotePresence(reg, 'n', 'anna', false, 1)).toEqual([
      { username: 'carla', editing: true },
      { username: 'bernd', editing: false },
    ]);
  });

  it('ein Eintrag ohne Meldung verfällt; Verlassen räumt sofort', () => {
    const reg = new Map();
    beatNotePresence(reg, 'n', 'bernd', true, 0);
    expect(beatNotePresence(reg, 'n', 'anna', false, NOTE_PRESENCE_TTL_MS + 1)).toEqual([]);
    beatNotePresence(reg, 'n', 'carla', false, NOTE_PRESENCE_TTL_MS + 2);
    leaveNotePresence(reg, 'n', 'carla');
    leaveNotePresence(reg, 'n', 'anna');
    expect(reg.has('n')).toBe(false);
  });
});

describe('die Route', () => {
  it('zeigt, wer sonst noch da ist und schreibt', async () => {
    expect((await melde('bernd', 4, NOTIZ, true)).body.data.others).toEqual([]);
    const res = await melde('anna', 3, NOTIZ, false);
    expect(res.status).toBe(200);
    expect(res.body.data.others).toEqual([{ username: 'bernd', editing: true }]);
  });

  it('fragt Core nur bei der ersten Meldung, ob die Seite lesbar ist', async () => {
    await melde('dora', 5, NOTIZ, false);
    const nachErster = requestHttpConnectorJson.mock.calls.length;
    await melde('dora', 5, NOTIZ, true);
    expect(nachErster).toBeGreaterThan(0);
    expect(requestHttpConnectorJson.mock.calls.length).toBe(nachErster);
  });

  it('wer die Seite nicht lesen darf, erfährt keine Namen', async () => {
    const res = await melde('emil', 6, FREMD, false);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.data).toBeUndefined();
  });

  it('geht auch an einem Notizbuch, das nur zum Lesen ist — nicht ohne Notizbuch', async () => {
    element = { element_type: 'notebook', config: { readOnly: true } };
    expect((await melde('anna', 3, NOTIZ, false)).status).toBe(200);
    element = null;
    expect((await melde('anna', 3, NOTIZ, false)).status).toBe(403);
  });

  it('Verlassen nimmt den Eintrag sofort', async () => {
    await melde('frida', 7, NOTIZ, true);
    const weg = await request(app)
      .delete(`${pfad(NOTIZ)}?pageId=2&elementId=9`)
      .set('Authorization', `Bearer ${tokenFuer('frida', 7)}`);
    expect(weg.status).toBe(204);
    const res = await melde('gerd', 8, NOTIZ, false);
    expect(
      (res.body.data.others as Array<{ username: string }>).some((o) => o.username === 'frida')
    ).toBe(false);
  });
});
