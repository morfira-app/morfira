import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pushNutzlastSchema, type BetreuerMeta } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0516: push to caretakers.
 *
 *  - Signature in the GitHub form, checked against the official test vector; the recipient can recompute it from the
 *    raw body.
 *  - An alarm travels only as a key; the payload is a strict contract.
 *  - An address on the internal network goes only with `privat`; the exit is noted as a key.
 *  - The secret is created at setup, comes back once and lies in the secret store.
 */

const queryMock = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const GEHEIMNIS = 'test-geheimnis-fuer-den-push';
const setSecretMock = vi.fn().mockResolvedValue(undefined);
const deleteSecretMock = vi.fn().mockResolvedValue(true);
const resolveSecretMock = vi.fn();
vi.mock('../services/secrets/service.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../services/secrets/service.js')>();
  return {
    ...echt,
    setSecret: setSecretMock,
    deleteSecret: deleteSecretMock,
    resolveSecret: resolveSecretMock,
  };
});

const { pushSignatur, sendePush, pushGrund, richtePushEin, pushKopf } =
  await import('../services/betreuung/push.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const INSTANZ = '3f1c2b9e-7a4d-4c1e-9b2a-5d6e7f809a1b';

// ── A real recipient that recomputes the signature ────────────────────────────────────────────
let empfangen: { kopf: Record<string, string | string[] | undefined>; roh: string }[] = [];
let antwortStatus = 200;
let server: Server;
let adresse = '';
beforeAll(async () => {
  server = createServer((req, res) => {
    let roh = '';
    req.on('data', (c: Buffer) => (roh += c.toString('utf8')));
    req.on('end', () => {
      empfangen.push({ kopf: req.headers, roh });
      res.writeHead(antwortStatus).end();
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  adresse = `http://127.0.0.1:${(server.address() as AddressInfo).port}/eingang`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

function betreuer(push: Partial<NonNullable<BetreuerMeta['push']>> | null): BetreuerMeta {
  return {
    id: 7,
    name: 'Systemhaus',
    kontakt: null,
    scopes: ['status:read'],
    expiresAt: null,
    angelegtVon: 'verwalterin',
    createdAt: '2026-11-24T08:00:00.000Z',
    lastUsedAt: null,
    abrufe: 0,
    revokedAt: null,
    wartung: null,
    push: push
      ? {
          url: adresse,
          privat: true,
          zuletztAm: null,
          zuletztOk: null,
          grund: null,
          fehlerInFolge: 0,
          ...push,
        }
      : null,
  };
}

const alarm = () => ({
  ...pushKopf(INSTANZ, new Date('2026-11-24T10:00:00Z')),
  art: 'alarm' as const,
  alarm: { key: 'disk:backups', zustand: 'aktiv' as const },
});

beforeEach(() => {
  empfangen = [];
  antwortStatus = 200;
  queryMock.mockClear();
  resolveSecretMock.mockReset().mockResolvedValue(GEHEIMNIS);
  setSecretMock.mockClear();
  deleteSecretMock.mockClear();
});

describe('signature and payload (ADR 0516)', () => {
  it('signs like GitHub — checked against its published test vector', () => {
    expect(pushSignatur("It's a Secret to Everybody", 'Hello, World!')).toBe(
      'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17'
    );
  });

  it('carries an alarm as key only — a message does not fit the contract', () => {
    expect(pushNutzlastSchema.safeParse(alarm()).success).toBe(true);
    const mitText = {
      ...alarm(),
      alarm: { ...alarm().alarm, message: 'Platte voll (/data/backups)' },
    };
    expect(pushNutzlastSchema.safeParse(mitText).success).toBe(false);
    const freierSchluessel = {
      ...alarm(),
      alarm: { key: 'Kanal „Müller“ gestört', zustand: 'aktiv' },
    };
    expect(pushNutzlastSchema.safeParse(freierSchluessel).success).toBe(false);
  });

  it('names a failure by a key, never by the foreign text', () => {
    expect(pushGrund(new Error('http_request: target host is not allowed (private range)'))).toBe(
      'abgelehnt'
    );
    expect(
      pushGrund(Object.assign(new Error('fetch failed'), { cause: 'SELF_SIGNED_CERT_IN_CHAIN' }))
    ).toBe('zertifikat');
    expect(pushGrund(new Error('The operation was aborted due to timeout'))).toBe(
      'zeitueberschreitung'
    );
    expect(pushGrund(new Error('fetch failed'))).toBe('nicht_erreichbar');
  });
});

describe('sendePush', () => {
  it('delivers a signed body the receiver can verify, and notes the success', async () => {
    const e = await sendePush(betreuer({}), alarm());
    expect(e).toEqual({ ok: true, grund: null, httpStatus: 200 });
    expect(empfangen).toHaveLength(1);
    const { kopf, roh } = empfangen[0]!;
    expect(kopf['x-hub-signature-256']).toBe(pushSignatur(GEHEIMNIS, roh));
    expect(kopf['x-morfira-ereignis']).toBe('alarm');
    expect(JSON.parse(roh)).toEqual(alarm());
    expect(resolveSecretMock).toHaveBeenCalledWith('db:betreuung.push.7');
    const vermerk = queryMock.mock.calls.find(([sql]) => String(sql).includes('push_zuletzt_ok'));
    expect(vermerk?.[1]).toEqual([7, true, null]);
  });

  it('notes an HTTP failure as http_<status>', async () => {
    antwortStatus = 503;
    expect(await sendePush(betreuer({}), alarm())).toEqual({
      ok: false,
      grund: 'http_503',
      httpStatus: 503,
    });
  });

  it('refuses an address in the own network unless it is marked private', async () => {
    const e = await sendePush(betreuer({ privat: false }), alarm());
    expect(e).toMatchObject({ ok: false, grund: 'abgelehnt' });
    expect(empfangen).toHaveLength(0);
  });

  it('says so when the receiver cannot be reached or the secret is missing', async () => {
    expect(await sendePush(betreuer({ url: 'http://127.0.0.1:9/eingang' }), alarm())).toMatchObject(
      { ok: false, grund: 'nicht_erreichbar' }
    );
    resolveSecretMock.mockResolvedValue(undefined);
    expect(await sendePush(betreuer({}), alarm())).toMatchObject({
      ok: false,
      grund: 'kein_geheimnis',
    });
    expect(empfangen).toHaveLength(0);
  });
});

describe('richtePushEin', () => {
  it('creates a new secret, stores it in the secret store and returns it once', async () => {
    const { geheimnis } = await richtePushEin(7, adresse, true, 'verwalterin');
    expect(geheimnis).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(setSecretMock).toHaveBeenCalledWith(null, 'betreuung.push.7', geheimnis, 'verwalterin');
    // The address is in the table, the secret is not.
    expect(JSON.stringify(queryMock.mock.calls)).not.toContain(geheimnis!);
  });

  it('takes a secret the caretaker hands over and does not return it (ADR 0517, F9)', async () => {
    const vorgegeben = 'vom-leitstand-vorgegebenes-geheimnis-0123456789';
    expect(await richtePushEin(7, adresse, false, 'verwalterin', vorgegeben)).toEqual({
      geheimnis: null,
    });
    expect(setSecretMock).toHaveBeenCalledWith(null, 'betreuung.push.7', vorgegeben, 'verwalterin');
  });

  it('switches push off and deletes the secret', async () => {
    expect(await richtePushEin(7, null, false, 'verwalterin')).toEqual({ geheimnis: null });
    expect(deleteSecretMock).toHaveBeenCalledWith(null, 'betreuung.push.7');
  });
});

describe('admin routes', () => {
  const app = createApp();
  const token = (isAdmin: boolean) =>
    `Bearer ${signToken({
      userId: 1,
      username: isAdmin ? 'verwalterin' : 'nutzerin',
      displayName: 'x',
      domain: 'morfira',
      roles: ['user'],
      isAdmin,
      isSuperAdmin: false,
    })}`;
  const ZEILE = {
    id: 7,
    name: 'Systemhaus',
    kontakt: null,
    scopes: ['status:read'],
    expires_at: null,
    angelegt_von: 'verwalterin',
    created_at: new Date(),
    last_used_at: null,
    abrufe: '0',
    revoked_at: null,
    push_url: null,
    push_privat: false,
  };

  beforeEach(() => {
    queryMock.mockImplementation((sql: string) =>
      Promise.resolve(
        String(sql).includes('FROM app.betreuer ORDER BY')
          ? { rows: [ZEILE], rowCount: 1 }
          : { rows: [], rowCount: 0 }
      )
    );
  });

  it('sets up push for an admin and returns the secret once', async () => {
    const r = await request(app)
      .put('/api/admin/betreuer/7/push')
      .set('Authorization', token(true))
      .send({ url: 'https://leitstand.systemhaus.example/eingang', privat: false });
    expect(r.status).toBe(200);
    expect(r.body.data.geheimnis).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('refuses other schemes, unknown caretakers and non-admins', async () => {
    const admin = token(true);
    expect(
      (
        await request(app)
          .put('/api/admin/betreuer/7/push')
          .set('Authorization', admin)
          .send({ url: 'ftp://x.example/' })
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .put('/api/admin/betreuer/8/push')
          .set('Authorization', admin)
          .send({ url: null })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .put('/api/admin/betreuer/7/push')
          .set('Authorization', token(false))
          .send({ url: null })
      ).status
    ).toBe(403);
  });

  it('cannot send a test without an address', async () => {
    const r = await request(app)
      .post('/api/admin/betreuer/7/push/test')
      .set('Authorization', token(true));
    expect(r.status).toBe(409);
  });
});
