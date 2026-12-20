import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Local accounts at sign-in (ADR 0280): the forced change is enforced in the server, the new token
 * after the change does not fall under its own revocation, the permission level comes from the
 * session, and the dev login does not accept a name that has an account.
 */

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: vi.fn(),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const kontoAnmelden = vi.fn();
const aendereEigenesPasswort = vi.fn();
const kontoExistiert = vi.fn();
vi.mock('../services/auth/konten.js', async (orig) => ({
  ...(await orig<object>()),
  kontoAnmelden: (...a: unknown[]) => kontoAnmelden(...a),
  aendereEigenesPasswort: (...a: unknown[]) => aendereEigenesPasswort(...a),
  kontoExistiert: (...a: unknown[]) => kontoExistiert(...a),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { revokeUserSessions, resetRevocationCache } =
  await import('../services/auth/revoked-tokens.js');

const ENV_KEYS = ['NODE_ENV', 'AUTH_PROVIDER', 'ALLOW_DEV_LOGIN', 'DEV_LOGIN_PASSWORD'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env['NODE_ENV'] = 'development';
  process.env['AUTH_PROVIDER'] = 'konten';
  kontoAnmelden.mockReset();
  aendereEigenesPasswort.mockReset();
  kontoExistiert.mockReset().mockResolvedValue(false);
  resetRevocationCache();
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const identitaet = (extra: Record<string, unknown> = {}) => ({
  userId: 7,
  username: 'geselle',
  displayName: 'Jan Geselle',
  isAdmin: false,
  isSuperAdmin: false,
  groups: ['user'],
  ...extra,
});

const kontoToken = (extra: Record<string, unknown> = {}) =>
  signToken({
    userId: 7,
    username: 'geselle',
    displayName: 'Jan',
    domain: 'konten',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  });

describe('Anmelden mit Konto', () => {
  it('prägt die Kennung des Kontos ins Token und meldet die Wechsel-Pflicht', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ mustChangePassword: true }));
    const res = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'geselle', password: 'erstes-passwort' });
    expect(res.status).toBe(200);
    expect(res.body.mustChangePassword).toBe(true);
    const payload = jwt.decode(res.body.token) as Record<string, unknown>;
    expect(payload).toMatchObject({ userId: 7, username: 'geselle', domain: 'konten', pwc: true });
  });

  it('trägt keine Wechsel-Pflicht, wenn das Passwort schon gewechselt ist', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ mustChangePassword: false }));
    const res = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'geselle', password: 'mein-passwort' });
    expect(res.body.mustChangePassword).toBeUndefined();
    expect((jwt.decode(res.body.token) as Record<string, unknown>)['pwc']).toBeUndefined();
  });
});

describe('Widerruf und Anmeldung auf die Millisekunde (ADR 0298)', () => {
  const S = Date.UTC(2026, 9, 17, 12, 0, 0);
  afterEach(() => vi.useRealTimers());

  it('wer sich nach dem Zurücksetzen anmeldet, hat sofort ein gültiges Token — auch in derselben Sekunde (K2)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(S + 200);
    await revokeUserSessions('geselle', 'meister');
    vi.setSystemTime(S + 300);
    kontoAnmelden.mockResolvedValue(identitaet());
    const login = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'geselle', password: 'neues-passwort' });
    expect(login.status).toBe(200);
    const res = await request(createApp())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${login.body.token}`);
    expect(res.status).toBe(200);
  });

  it('eine Sperre während der Passwortprüfung trifft das Token, das danach ausgestellt wird', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(S + 100);
    kontoAnmelden.mockImplementation(async () => {
      // The server has read the account; while the password is being checked, an admin locks it.
      vi.setSystemTime(S + 150);
      await revokeUserSessions('geselle', 'meister');
      vi.setSystemTime(S + 400);
      return identitaet();
    });
    const login = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'geselle', password: 'mein-passwort' });
    expect(login.status).toBe(200);
    const res = await request(createApp())
      .get('/api/notifications')
      .set('Authorization', `Bearer ${login.body.token}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_REVOKED');
  });
});

describe('Erzwungener Passwortwechsel (Server, nicht nur Oberfläche)', () => {
  it('sperrt mit ausstehendem Wechsel jede andere Route', async () => {
    const res = await request(createApp())
      .get('/api/apps')
      .set('Authorization', `Bearer ${kontoToken({ pwc: true })}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('lässt Abmelden zu', async () => {
    const res = await request(createApp())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${kontoToken({ pwc: true })}`);
    expect(res.status).toBe(200);
  });

  it('gibt nach dem Wechsel ein Token, das NICHT in den eigenen Widerruf fällt', async () => {
    aendereEigenesPasswort.mockImplementation(async () => {
      const { revokedBeforeMs } = await revokeUserSessions('geselle', 'geselle');
      return { identitaet: identitaet(), revokedBeforeMs };
    });
    const alt = kontoToken({ pwc: true });
    const res = await request(createApp())
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${alt}`)
      .send({ currentPassword: 'erstes-passwort', newPassword: 'ein-neues-passwort' });
    expect(res.status).toBe(200);
    const neu = res.body.token as string;
    expect((jwt.decode(neu) as Record<string, unknown>)['pwc']).toBeUndefined();

    // The new token holds, the old one is revoked — even if both happened in the same second.
    const mitNeu = await request(createApp())
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${neu}`);
    expect(mitNeu.status).toBe(200);
    const mitAlt = await request(createApp())
      .get('/api/apps')
      .set('Authorization', `Bearer ${alt}`);
    expect(mitAlt.status).toBe(401);
    expect(mitAlt.body.code).toBe('TOKEN_REVOKED');
  });

  it('prüft die Richtlinie vor dem Dienst', async () => {
    const res = await request(createApp())
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${kontoToken()}`)
      .send({ currentPassword: 'x', newPassword: 'kurz' });
    expect(res.status).toBe(400);
    expect(aendereEigenesPasswort).not.toHaveBeenCalled();
  });

  it('ist nur für lokale Konten', async () => {
    const res = await request(createApp())
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${kontoToken({ domain: 'oidc' })}`)
      .send({ currentPassword: 'egal-egal-egal', newPassword: 'ein-neues-passwort' });
    expect(res.status).toBe(400);
  });
});

describe('Rechte-Stufe aus der Sitzung des Kontos', () => {
  it('ein Konto ohne Admin-Gruppe kommt nicht in die Verwaltung', async () => {
    const res = await request(createApp())
      .get('/api/admin/konten')
      .set('Authorization', `Bearer ${kontoToken({ isAdmin: true })}`);
    // The token claims `isAdmin`, the groups say no — the group wins (currentPrivileges).
    expect(res.status).toBe(403);
  });

  it('ein Konto mit Admin-Gruppe kommt hinein', async () => {
    const res = await request(createApp())
      .get('/api/admin/konten')
      .set('Authorization', `Bearer ${kontoToken({ roles: ['user', 'admin'] })}`);
    expect(res.status).toBe(200);
  });

  it('verliert die Stufe, wenn `konten` nicht mehr aktiv ist', async () => {
    process.env['AUTH_PROVIDER'] = 'oidc';
    const res = await request(createApp())
      .get('/api/admin/konten')
      .set('Authorization', `Bearer ${kontoToken({ roles: ['user', 'admin'] })}`);
    expect(res.status).toBe(403);
  });
});

describe('Dev-Login und Konten', () => {
  beforeEach(() => {
    process.env['AUTH_PROVIDER'] = 'local';
    process.env['ALLOW_DEV_LOGIN'] = '1';
    process.env['DEV_LOGIN_PASSWORD'] = 'ein-langes-dev-passwort';
  });

  it('nimmt keinen Namen an, der ein Konto hat — sonst wäre das gemeinsame Passwort ein Generalschlüssel', async () => {
    kontoExistiert.mockResolvedValue(true);
    const res = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'meister', password: 'ein-langes-dev-passwort' });
    expect(res.status).toBe(401);
  });

  it('nimmt Namen ohne Konto weiter an', async () => {
    const res = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'tester', password: 'ein-langes-dev-passwort' });
    expect(res.status).toBe(200);
  });
});
