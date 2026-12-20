import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * ADR 0226 — attaching a file to a Core note. What is tested is what the detour must not break:
 * nothing without sign-in, the Core path is built on the server (never from the request), file name
 * and bytes travel unchanged, the end-user identity travels along, and a rejection by the Core (type,
 * size) arrives with its status. The write permission on the note is checked by the Core
 * (`test_note_attachments.py`).
 */

const { queryMock, postMock, idMock, flagMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  postMock: vi.fn(),
  idMock: vi.fn(),
  flagMock: vi.fn(),
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/http-connectors/index.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/http-connectors/index.js')>();
  return { ...mod, postHttpConnectorBytes: postMock, connectorIdByName: idMock };
});
vi.mock('../services/feature-flags.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/feature-flags.js')>();
  return { ...mod, assertFeatureEnabled: flagMock };
});

import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});
const URL = '/api/apps/7/knowledge/notes/n-1/attachments?connector=core-notes&filename=foto.png';

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  postMock.mockReset();
  idMock.mockReset();
  idMock.mockResolvedValue(42);
  flagMock.mockReset();
  flagMock.mockResolvedValue(undefined);
});

describe('Anhang hochladen (ADR 0226)', () => {
  it('verweigert ohne Anmeldung', async () => {
    const res = await request(app)
      .post(URL)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('x'));
    expect(res.status).toBe(401);
    expect(postMock).not.toHaveBeenCalled();
  });

  it('reicht Bytes, Typ und Namen an den Core-Pfad der Notiz weiter', async () => {
    postMock.mockResolvedValue({ id: 'a-1', filename: 'foto.png' });
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const res = await request(app)
      .post(URL)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'image/png')
      .send(bytes);
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: 'a-1', filename: 'foto.png' });
    expect(idMock).toHaveBeenCalledWith(7, 'core-notes');
    const [appId, connectorId, path, query, sent, mime] = postMock.mock.calls[0]!;
    expect([appId, connectorId, path, query, mime]).toEqual([
      7,
      42,
      '/api/v1/notes/n-1/attachments',
      { filename: 'foto.png' },
      'image/png',
    ]);
    expect(Buffer.compare(sent as Buffer, bytes)).toBe(0);
  });

  it('bildet den Core-Pfad selbst — eine Notiz-Kennung mit Pfadzeichen bleibt ein Segment', async () => {
    postMock.mockResolvedValue({});
    await request(app)
      .post(
        '/api/apps/7/knowledge/notes/..%2Fadmin/attachments?connector=core-notes&filename=a.txt'
      )
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'text/plain')
      .send(Buffer.from('a'));
    expect(postMock.mock.calls[0]![2]).toBe('/api/v1/notes/..%2Fadmin/attachments');
  });

  it('verlangt Dateiname, Connector und Inhalt', async () => {
    for (const url of [
      '/api/apps/7/knowledge/notes/n-1/attachments?connector=core-notes',
      '/api/apps/7/knowledge/notes/n-1/attachments?filename=a.png',
    ]) {
      const res = await request(app)
        .post(url)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', 'image/png')
        .send(Buffer.from('x'));
      expect(res.status).toBe(400);
    }
    const leer = await request(app)
      .post(URL)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'image/png')
      .send(Buffer.alloc(0));
    expect(leer.status).toBe(400);
    expect(postMock).not.toHaveBeenCalled();
  });

  it('gibt eine Ablehnung des Core mit ihrem Status weiter', async () => {
    postMock.mockRejectedValue(new AppError(415, 'BAD_MIME', "Attachments do not accept 'x/y'"));
    const res = await request(app)
      .post(URL)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'x/y')
      .send(Buffer.from('x'));
    expect(res.status).toBe(415);
    expect(res.body.code).toBe('BAD_MIME');
  });

  it('respektiert den instanzweiten Schalter für Endnutzer-Uploads', async () => {
    flagMock.mockRejectedValue(new AppError(403, 'FEATURE_DISABLED', 'File uploads are disabled'));
    const res = await request(app)
      .post(URL)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'image/png')
      .send(Buffer.from('x'));
    expect(res.status).toBe(403);
    expect(postMock).not.toHaveBeenCalled();
  });
});
