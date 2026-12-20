import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * The second factor at sign-in (ADR 0616, README limitation “no second factor for local accounts”,
 * fixed 2026-12) — what the server enforces, independent of any interface:
 *  - With a factor in force the password yields only a token for the next step. It opens nothing
 *    else, lives for minutes and is used up by the step.
 *  - The forced password change comes AFTER the code: the change must not be a way around it.
 *  - Setting up and removing a factor need a full session of the account itself.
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
vi.mock('../services/auth/konten.js', async (orig) => ({
  ...(await orig<object>()),
  kontoAnmelden: (...a: unknown[]) => kontoAnmelden(...a),
  kontoExistiert: vi.fn().mockResolvedValue(false),
}));
const totpPruefen = vi.fn();
const totpBeginnen = vi.fn();
const totpBestaetigen = vi.fn();
const totpEntfernen = vi.fn();
const totpAktiv = vi.fn();
vi.mock('../services/auth/konto-totp.js', () => ({
  totpPruefen: (...a: unknown[]) => totpPruefen(...a),
  totpBeginnen: (...a: unknown[]) => totpBeginnen(...a),
  totpBestaetigen: (...a: unknown[]) => totpBestaetigen(...a),
  totpEntfernen: (...a: unknown[]) => totpEntfernen(...a),
  totpAktiv: (...a: unknown[]) => totpAktiv(...a),
  totpZuruecksetzen: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken, TOTP_PENDING_PATHS } = await import('../middleware/auth.js');
const { AppError } = await import('../middleware/error-handler.js');
const { resetRevocationCache } = await import('../services/auth/revoked-tokens.js');

const ENV_KEYS = ['NODE_ENV', 'AUTH_PROVIDER'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  process.env['NODE_ENV'] = 'development';
  process.env['AUTH_PROVIDER'] = 'konten';
  for (const m of [
    kontoAnmelden,
    totpPruefen,
    totpBeginnen,
    totpBestaetigen,
    totpEntfernen,
    totpAktiv,
  ])
    m.mockReset();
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
  username: 'meisterin',
  displayName: 'Ina Meister',
  isAdmin: true,
  isSuperAdmin: false,
  groups: ['user', 'admin'],
  ...extra,
});
const kontoToken = (extra: Record<string, unknown> = {}) =>
  signToken({
    userId: 7,
    username: 'meisterin',
    displayName: 'Ina',
    domain: 'konten',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  });
const anmelden = () =>
  request(createApp()).post('/api/auth/login').send({ username: 'meisterin', password: 'geheim' });
const mit = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('Anmelden mit zweitem Faktor', () => {
  it('das Passwort allein ergibt nur ein kurzes Token für den nächsten Schritt', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ totpRequired: true }));
    const res = await anmelden();
    expect(res.status).toBe(200);
    expect(res.body.totpRequired).toBe(true);
    const payload = jwt.decode(res.body.token) as { mfa?: boolean; exp: number; iat: number };
    expect(payload.mfa).toBe(true);
    expect(payload.exp - payload.iat).toBe(5 * 60);
  });

  it('dieses Token öffnet nichts — außer dem Code und dem Abmelden', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ totpRequired: true }));
    const { token } = (await anmelden()).body as { token: string };
    for (const pfad of [
      '/api/apps',
      '/api/branding',
      '/api/admin/konten',
      '/api/auth/totp/status',
    ]) {
      const res = await request(createApp()).get(pfad).set(mit(token));
      expect([pfad, res.status, res.body.code]).toEqual([pfad, 403, 'TOTP_REQUIRED']);
    }
    // Not even the change of the password — it would hand out a full token (ADR 0280).
    const wechsel = await request(createApp())
      .post('/api/auth/password')
      .set(mit(token))
      // The values never reach a check: the request ends at the door.
      .send({ currentPassword: 'alt', newPassword: 'neu' });
    expect(wechsel.status).toBe(403);
    expect(TOTP_PENDING_PATHS).toEqual(['/api/auth/totp', '/api/auth/logout']);
  });

  it('der richtige Code ergibt die volle Sitzung, und das Zwischen-Token ist verbraucht', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ totpRequired: true }));
    const { token } = (await anmelden()).body as { token: string };
    totpPruefen.mockResolvedValue(undefined);
    const res = await request(createApp())
      .post('/api/auth/totp')
      .set(mit(token))
      .send({ code: '123456' });
    expect(res.status).toBe(200);
    expect(totpPruefen).toHaveBeenCalledWith('meisterin', '123456');
    const voll = jwt.decode(res.body.token) as Record<string, unknown>;
    expect(voll).toMatchObject({ username: 'meisterin', userId: 7, domain: 'konten' });
    expect(voll['mfa']).toBeUndefined();
    expect(res.body.mustChangePassword).toBeUndefined();
    const danach = await request(createApp()).get('/api/branding').set(mit(res.body.token));
    expect(danach.status).toBe(200);
    // A copy of the token for the step is worth nothing any more.
    const nochmal = await request(createApp())
      .post('/api/auth/totp')
      .set(mit(token))
      .send({ code: '123456' });
    expect(nochmal.status).toBe(401);
  });

  it('ein falscher Code lässt das Zwischen-Token stehen und gibt keine Sitzung', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ totpRequired: true }));
    const { token } = (await anmelden()).body as { token: string };
    totpPruefen.mockRejectedValue(new AppError(401, 'INVALID_TOTP', 'The code is not valid'));
    const res = await request(createApp())
      .post('/api/auth/totp')
      .set(mit(token))
      .send({ code: '000000' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_TOTP');
    expect(res.body.token).toBeUndefined();
    // The person may try again with the same step token (the account's brake counts the attempts).
    totpPruefen.mockResolvedValue(undefined);
    const zweiter = await request(createApp())
      .post('/api/auth/totp')
      .set(mit(token))
      .send({ code: '654321' });
    expect(zweiter.status).toBe(200);
  });

  it('der erzwungene Passwortwechsel folgt NACH dem Code — nicht an ihm vorbei', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ totpRequired: true, mustChangePassword: true }));
    const { token } = (await anmelden()).body as { token: string };
    totpPruefen.mockResolvedValue(undefined);
    const res = await request(createApp())
      .post('/api/auth/totp')
      .set(mit(token))
      .send({ code: '123456' });
    expect(res.body.mustChangePassword).toBe(true);
    const payload = jwt.decode(res.body.token) as Record<string, unknown>;
    expect(payload['pwc']).toBe(true);
    expect(payload['mfa']).toBeUndefined();
    const sperre = await request(createApp()).get('/api/apps').set(mit(res.body.token));
    expect(sperre.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  });

  it('ohne Faktor bleibt die Anmeldung, wie sie war', async () => {
    kontoAnmelden.mockResolvedValue(identitaet());
    const res = await anmelden();
    expect(res.body.totpRequired).toBeUndefined();
    expect((jwt.decode(res.body.token) as Record<string, unknown>)['mfa']).toBeUndefined();
  });

  it('nur sechs Ziffern sind ein Code; eine volle Sitzung hat keinen Schritt offen', async () => {
    kontoAnmelden.mockResolvedValue(identitaet({ totpRequired: true }));
    const { token } = (await anmelden()).body as { token: string };
    for (const code of ['12345', 'abcdef', 1234567, undefined]) {
      const res = await request(createApp()).post('/api/auth/totp').set(mit(token)).send({ code });
      expect(res.status).toBe(400);
    }
    expect(totpPruefen).not.toHaveBeenCalled();
    const voll = await request(createApp())
      .post('/api/auth/totp')
      .set(mit(kontoToken()))
      .send({ code: '123456' });
    expect(voll.status).toBe(400);
  });
});

describe('Einrichten und Entfernen', () => {
  it('eine volle Sitzung des Kontos richtet ein, bestätigt und entfernt', async () => {
    totpBeginnen.mockResolvedValue({ secret: 'JBSWY3DPEHPK3PXP', otpauth: 'otpauth://totp/x' });
    totpBestaetigen.mockResolvedValue(undefined);
    totpEntfernen.mockResolvedValue(undefined);
    totpAktiv.mockResolvedValue(false);
    const t = kontoToken();
    const status = await request(createApp()).get('/api/auth/totp/status').set(mit(t));
    expect(status.body.data).toEqual({ active: false });
    const setup = await request(createApp()).post('/api/auth/totp/setup').set(mit(t));
    expect(setup.body.data.secret).toBe('JBSWY3DPEHPK3PXP');
    expect(totpBeginnen).toHaveBeenCalledWith('meisterin');
    const ok = await request(createApp())
      .post('/api/auth/totp/confirm')
      .set(mit(t))
      .send({ code: '123456' });
    expect(ok.body.data).toEqual({ active: true });
    const weg = await request(createApp())
      .delete('/api/auth/totp')
      .set(mit(t))
      .send({ code: '123456' });
    expect(weg.body.data).toEqual({ active: false });
    expect(totpEntfernen).toHaveBeenCalledWith('meisterin', '123456');
  });

  it('nicht für andere Anmeldewege und nicht am gemeinsam genutzten Gerät', async () => {
    for (const token of [
      kontoToken({ domain: 'oidc' }),
      kontoToken({ dev: { id: 3, login: 'tablet' } }),
    ]) {
      const res = await request(createApp()).post('/api/auth/totp/setup').set(mit(token));
      expect(res.status).toBe(400);
    }
    expect(totpBeginnen).not.toHaveBeenCalled();
  });
});
