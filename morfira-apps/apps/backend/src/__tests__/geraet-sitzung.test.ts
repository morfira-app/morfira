import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Shared device with a personal PIN (ADR 0328) at sign-in and on every request:
 *
 * - A device is signed in for 90 days, but reaches **only** the person picker.
 * - The PIN session acts as the person, for at most twelve hours, and **never** with admin rights —
 *   not even if their groups claimed it.
 * - If the device is locked (revoking its sessions), the PIN session ends with it.
 * - The audit carries the device, without a caller knowing about it.
 */

const poolQuery = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => poolQuery(...a), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const kontoAnmelden = vi.fn();
vi.mock('../services/auth/konten.js', async (orig) => ({
  ...(await orig<object>()),
  kontoAnmelden: (...a: unknown[]) => kontoAnmelden(...a),
}));

const pinAnmelden = vi.fn();
const passwortEntsperren = vi.fn();
const personenDesGeraets = vi.fn();
vi.mock('../services/auth/geraete.js', async (orig) => ({
  ...(await orig<object>()),
  pinAnmelden: (...a: unknown[]) => pinAnmelden(...a),
  passwortEntsperren: (...a: unknown[]) => passwortEntsperren(...a),
  personenDesGeraets: (...a: unknown[]) => personenDesGeraets(...a),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { revokeUserSessions, revokePinSessions, resetRevocationCache } =
  await import('../services/auth/revoked-tokens.js');
const { logAudit } = await import('../services/audit-service.js');
const { runWithRequestContext } = await import('../services/request-context.js');
const { AppError } = await import('../middleware/error-handler.js');

const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ['NODE_ENV', 'AUTH_PROVIDER']) saved[k] = process.env[k];
  process.env['NODE_ENV'] = 'development';
  process.env['AUTH_PROVIDER'] = 'konten';
  for (const m of [kontoAnmelden, pinAnmelden, passwortEntsperren, personenDesGeraets])
    m.mockReset();
  poolQuery.mockClear();
  resetRevocationCache();
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const geraetToken = () =>
  signToken(
    {
      userId: 40,
      username: 'tablet-baustelle',
      displayName: 'Tablet Baustelle',
      domain: 'konten',
      roles: [],
      isAdmin: false,
      isSuperAdmin: false,
      geraet: true,
    },
    90 * 24 * 3600
  );

const person = (extra: Record<string, unknown> = {}) => ({
  userId: 7,
  username: 'geselle',
  displayName: 'Jan Geselle',
  isAdmin: false,
  isSuperAdmin: false,
  groups: ['user'],
  ...extra,
});

const lies = (token: string) => jwt.decode(token) as Record<string, unknown>;

describe('Gerät anmelden', () => {
  it('ein Gerät-Konto bekommt eine Gerät-Sitzung für 90 Tage — ohne Gruppen, ohne Admin', async () => {
    kontoAnmelden.mockResolvedValue({
      ...person({ userId: 40, username: 'tablet-baustelle', groups: [] }),
      geraet: true,
    });
    const res = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'tablet-baustelle', password: 'lang-genug-1234' });
    expect(res.status).toBe(200);
    expect(res.body.device).toBe(true);
    const p = lies(res.body.token);
    expect(p['geraet']).toBe(true);
    expect(p['isAdmin']).toBe(false);
    expect((p['exp'] as number) - (p['iat'] as number)).toBe(90 * 24 * 3600);
  });

  it('eine Person bekommt keine Gerät-Kennzeichnung', async () => {
    kontoAnmelden.mockResolvedValue(person());
    const res = await request(createApp())
      .post('/api/auth/login')
      .send({ username: 'geselle', password: 'lang-genug-1234' });
    expect(res.body.device).toBeUndefined();
    expect(lies(res.body.token)['geraet']).toBeUndefined();
  });
});

describe('Die Gerät-Sitzung erreicht nur die Personenauswahl', () => {
  it('Apps, Daten und Verwaltung: 403 DEVICE_SESSION', async () => {
    const app = createApp();
    for (const pfad of ['/api/apps', '/api/bootstrap', '/api/admin/konten']) {
      const res = await request(app).get(pfad).set('Authorization', `Bearer ${geraetToken()}`);
      expect(res.status, pfad).toBe(403);
      expect(res.body.code, pfad).toBe('DEVICE_SESSION');
    }
  });

  it('die Kacheln zeigen Name und Zustand, nie den Anmeldenamen', async () => {
    personenDesGeraets.mockResolvedValue([
      {
        id: 7,
        login: 'geselle',
        displayName: 'Jan',
        hasPin: true,
        pinBlocked: false,
        failedPins: 2,
        lastUsedAt: null,
      },
    ]);
    const res = await request(createApp())
      .get('/api/auth/geraet/personen')
      .set('Authorization', `Bearer ${geraetToken()}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ id: 7, displayName: 'Jan', hasPin: true, pinBlocked: false }]);
    // Only people who can be picked (locked accounts drop out).
    expect(personenDesGeraets).toHaveBeenCalledWith(40, true);
  });

  it('eine Personen-Sitzung kann die Auswahl nicht benutzen', async () => {
    const res = await request(createApp())
      .get('/api/auth/geraet/personen')
      .set(
        'Authorization',
        `Bearer ${signToken({ userId: 7, username: 'geselle', displayName: 'Jan', domain: 'konten', roles: ['user'], isAdmin: false, isSuperAdmin: false })}`
      );
    expect(res.status).toBe(403);
  });
});

describe('PIN-Sitzung', () => {
  it('handelt als die Person, am Gerät, höchstens zwölf Stunden', async () => {
    pinAnmelden.mockResolvedValue(person());
    const res = await request(createApp())
      .post('/api/auth/geraet/person')
      .set('Authorization', `Bearer ${geraetToken()}`)
      .send({ personId: 7, pin: '4711' });
    expect(res.status).toBe(200);
    expect(pinAnmelden).toHaveBeenCalledWith(40, 7, '4711');
    const p = lies(res.body.token);
    expect(p['username']).toBe('geselle');
    expect(p['dev']).toEqual({ id: 40, login: 'tablet-baustelle' });
    expect(p['geraet']).toBeUndefined();
    expect((p['exp'] as number) - (p['iat'] as number)).toBe(12 * 3600);
  });

  it('öffnet nie Admin-Rechte — auch wenn die Gruppen es behaupten', async () => {
    pinAnmelden.mockResolvedValue(
      person({ isAdmin: true, groups: ['user', 'admin', 'superadmin'] })
    );
    const res = await request(createApp())
      .post('/api/auth/geraet/person')
      .set('Authorization', `Bearer ${geraetToken()}`)
      .send({ personId: 7, pin: '4711' });
    const admin = await request(createApp())
      .get('/api/admin/konten')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(admin.status).toBe(403);
  });

  it('endet, wenn das Gerät gesperrt wird', async () => {
    pinAnmelden.mockResolvedValue(person());
    const app = createApp();
    const res = await request(app)
      .post('/api/auth/geraet/person')
      .set('Authorization', `Bearer ${geraetToken()}`)
      .send({ personId: 7, pin: '4711' });
    const vorher = await request(app)
      .get('/api/auth/geraet/personen')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(vorher.status).toBe(403); // a person, not a device — but signed in
    await new Promise((r) => setTimeout(r, 2));
    await revokeUserSessions('tablet-baustelle', 'chefin');
    const nachher = await request(app)
      .get('/api/auth/geraet/personen')
      .set('Authorization', `Bearer ${res.body.token}`);
    expect(nachher.status).toBe(401);
    expect(nachher.body.code).toBe('TOKEN_REVOKED');
  });

  it('endet, wenn die Person vom Gerät genommen wird — nur dort, nur sie', async () => {
    pinAnmelden.mockResolvedValue(person());
    const app = createApp();
    const pinToken = async () =>
      (
        await request(app)
          .post('/api/auth/geraet/person')
          .set('Authorization', `Bearer ${geraetToken()}`)
          .send({ personId: 7, pin: '4711' })
      ).body.token as string;
    const basis = {
      userId: 7,
      displayName: 'Jan Geselle',
      domain: 'konten',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    };
    const token = await pinToken();
    const status = (t: string) =>
      request(app).get('/api/auth/geraet/personen').set('Authorization', `Bearer ${t}`);
    expect((await status(token)).status).toBe(403); // signed in, but a person
    await new Promise((r) => setTimeout(r, 2));
    await revokePinSessions('tablet-baustelle', 'geselle', 'chefin');
    const nachher = await status(token);
    expect(nachher.status).toBe(401);
    expect(nachher.body.code).toBe('TOKEN_REVOKED');
    // The same person with a password (not `dev`) and on another device stays signed in.
    const mitPasswort = signToken({ ...basis, username: 'geselle' });
    expect((await status(mitPasswort)).status).toBe(403);
    const anderes = signToken({
      ...basis,
      username: 'geselle',
      dev: { id: 2, login: 'tablet-lager' },
    });
    expect((await status(anderes)).status).toBe(403);
    // Resumed and signed in again: the new session applies.
    await new Promise((r) => setTimeout(r, 2));
    expect((await status(await pinToken())).status).toBe(403);
  });

  it('das Neu-Zuordnen widerruft, wer geht — ohne Datenbank, damit die CI es sieht', async () => {
    // `geraete-pg.test.ts` proves the same against Postgres, but only runs with `TEST_PG_URL`.
    const { ordnePersonenZu } = await import('../services/auth/geraete.js');
    poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM app.user_account WHERE id = $1')) {
        return { rows: [{ id: 40, login: 'tablet-baustelle', kind: 'geraet' }], rowCount: 1 };
      }
      if (sql.includes('DELETE FROM app.device_person')) {
        return { rows: [{ login: 'geselle' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const app = createApp();
    const am = (username: string) =>
      signToken({
        userId: 7,
        username,
        displayName: username,
        domain: 'konten',
        roles: ['user'],
        isAdmin: false,
        isSuperAdmin: false,
        dev: { id: 40, login: 'tablet-baustelle' },
      });
    const status = async (t: string) =>
      (await request(app).get('/api/auth/geraet/personen').set('Authorization', `Bearer ${t}`))
        .status;
    const [geht, bleibt] = [am('geselle'), am('buero')];
    await new Promise((r) => setTimeout(r, 2));
    await ordnePersonenZu(40, [], { username: 'chefin', isSuperAdmin: true });
    expect(await status(geht)).toBe(401);
    expect(await status(bleibt)).toBe(403); // signed in, just no device session
    poolQuery.mockReset();
    poolQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it('ändert am Gerät kein Passwort', async () => {
    const token = signToken({
      userId: 7,
      username: 'geselle',
      displayName: 'Jan',
      domain: 'konten',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
      dev: { id: 40, login: 'tablet-baustelle' },
    });
    const res = await request(createApp())
      .post('/api/auth/password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'alt-alt-alt-1', newPassword: 'neu-neu-neu-12' });
    expect(res.status).toBe(400);
  });

  it('eine falsche PIN nennt die verbleibenden Versuche; die Sperre landet im Audit', async () => {
    pinAnmelden.mockRejectedValueOnce(
      new AppError(401, 'INVALID_PIN', 'Wrong PIN', { remaining: 3 })
    );
    const app = createApp();
    const falsch = await request(app)
      .post('/api/auth/geraet/person')
      .set('Authorization', `Bearer ${geraetToken()}`)
      .send({ personId: 7, pin: '1357' });
    expect(falsch.status).toBe(401);
    expect(falsch.body).toMatchObject({ code: 'INVALID_PIN', details: { remaining: 3 } });
    expect(poolQuery.mock.calls.some(([sql]) => String(sql).includes('audit_log'))).toBe(false);

    pinAnmelden.mockRejectedValueOnce(
      new AppError(423, 'PIN_BLOCKED', 'PIN blocked on this device', { justBlocked: true })
    );
    const gesperrt = await request(app)
      .post('/api/auth/geraet/person')
      .set('Authorization', `Bearer ${geraetToken()}`)
      .send({ personId: 7, pin: '1357' });
    expect(gesperrt.status).toBe(423);
    const audits = () => poolQuery.mock.calls.filter(([sql]) => String(sql).includes('audit_log'));
    expect(audits()).toHaveLength(1);
    expect(audits()[0]![1]).toEqual(expect.arrayContaining(['tablet-baustelle', 'pin_blocked']));

    // Every further attempt on the already locked PIN: the same answer, but no new entry
    // (finding from the run against the real database: the lock was in the audit twice).
    pinAnmelden.mockRejectedValueOnce(
      new AppError(423, 'PIN_BLOCKED', 'PIN blocked on this device')
    );
    const nochmal = await request(app)
      .post('/api/auth/geraet/person')
      .set('Authorization', `Bearer ${geraetToken()}`)
      .send({ personId: 7, pin: '4711' });
    expect(nochmal.status).toBe(423);
    expect(audits()).toHaveLength(1);
  });

  it('die Personenauswahl hat ihre eigene Drossel, nicht die der Anmeldung', async () => {
    personenDesGeraets.mockResolvedValue([]);
    const app = createApp();
    const status: number[] = [];
    for (let i = 0; i < 15; i++) {
      const r = await request(app)
        .get('/api/auth/geraet/personen')
        .set('Authorization', `Bearer ${geraetToken()}`);
      status.push(r.status);
    }
    // The sign-in throttle (10 per minute) would have answered 429 from the eleventh request.
    expect(status.every((s) => s === 200)).toBe(true);
  });

  it('die gesperrte PIN gibt das Passwort frei — und gibt gleich die Sitzung', async () => {
    passwortEntsperren.mockResolvedValue(person());
    const res = await request(createApp())
      .post('/api/auth/geraet/entsperren')
      .set('Authorization', `Bearer ${geraetToken()}`)
      .send({ personId: 7, password: 'mein-passwort-1' });
    expect(res.status).toBe(200);
    expect(passwortEntsperren).toHaveBeenCalledWith(40, 7, 'mein-passwort-1');
    expect(lies(res.body.token)['dev']).toEqual({ id: 40, login: 'tablet-baustelle' });
  });
});

describe('Audit trägt Person und Gerät', () => {
  it('logAudit schreibt das Gerät aus dem Anfrage-Kontext mit', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await runWithRequestContext({ requestId: 'r1', device: 'tablet-baustelle' }, () =>
      logAudit(db as never, {
        username: 'geselle',
        action: 'create',
        objectType: 'application_record',
      })
    );
    const [sql, params] = db.query.mock.calls[0]!;
    expect(sql).toContain('device');
    // The device stands before the proof (ADR 0420) — searched via the column list, not via the
    // last position.
    const spalten = /\(([^)]*)\)/
      .exec(String(sql))![1]!
      .split(',')
      .map((s) => s.trim());
    expect(params[spalten.indexOf('device')]).toBe('tablet-baustelle');
    expect(params[1]).toBe('geselle');
  });

  it('ohne Gerät bleibt die Spalte leer', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    await runWithRequestContext({ requestId: 'r2' }, () =>
      logAudit(db as never, {
        username: 'buero',
        action: 'create',
        objectType: 'application_record',
      })
    );
    expect(db.query.mock.calls[0]![1].at(-1)).toBeNull();
  });
});
