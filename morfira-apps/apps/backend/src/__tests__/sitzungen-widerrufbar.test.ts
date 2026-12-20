import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Response } from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';

/**
 * Guard for ADR 0171: **Sessions can be revoked.**
 *
 * Before: the session JWT ran for seven days, the admin flags were baked into it, only the user
 * themselves could revoke (logout), and an open notification stream was never checked again.
 * An admin had no way to take away a user's running sign-in.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { addConnection, connectionCount } = await import('../services/sse-manager.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { loadRevokedTokens, resetRevocationCache } = await import(
  '../services/auth/revoked-tokens.js'
);
const { config, loadConfig } = await import('../config.js');

const app = createApp();

type Flags = { isAdmin?: boolean; isSuperAdmin?: boolean; roles?: string[]; iat?: number };

function tokenFor(username: string, domain: string, flags: Flags = {}): string {
  return signToken({
    userId: 1,
    username,
    displayName: username,
    domain,
    roles: flags.roles ?? [],
    isAdmin: flags.isAdmin ?? false,
    isSuperAdmin: flags.isSuperAdmin ?? false,
    ...(flags.iat !== undefined ? { iat: flags.iat } : {}),
  });
}

/** Admin of a test provider that no built-in provider knows — its flags apply as stamped. */
const adminToken = () => tokenFor('verwalter', 'morfira', { isAdmin: true });

function fakeRes(): Response & { ended: boolean } {
  const res = { ended: false, write: () => true, end: () => (res.ended = true) };
  return res as unknown as Response & { ended: boolean };
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

beforeEach(() => {
  resetRevocationCache();
  queryMock.mockReset().mockImplementation(async (sql: string) => {
    if (/FROM app\.application WHERE id/.test(sql)) return { rows: [{ exists: 1 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('Ein abgelaufenes Token hört nicht weiter mit (ADR 0171)', () => {
  // Must be the first case in the file: the heartbeat is created with the first connection, and only
  // one created under fake clocks can be fast-forwarded here.
  it('der Heartbeat schließt den Stream eines abgelaufenen Tokens', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] });
    const now = nowSeconds();
    const abgelaufen = fakeRes();
    const gueltig = fakeRes();
    addConnection('ablauf-nutzer', abgelaufen, false, { jti: 'a', iat: now - 100, exp: now + 10 });
    addConnection('ablauf-nutzer', gueltig, false, { jti: 'b', iat: now - 100, exp: now + 3600 });

    vi.advanceTimersByTime(30_000);

    expect(abgelaufen.ended).toBe(true);
    expect(gueltig.ended).toBe(false);
    expect(connectionCount('ablauf-nutzer')).toBe(1);
  });
});

describe('Widerruf je Nutzer (ADR 0171)', () => {
  it('„Sitzungen beenden" weist jedes bis dahin ausgestellte Token des Nutzers ab', async () => {
    const alt = tokenFor('anna', 'morfira');
    const vorher = await request(app).get('/api/notifications').set('Authorization', `Bearer ${alt}`);
    expect(vorher.status).toBe(200);

    const res = await request(app)
      .post('/api/admin/users/anna/revoke-sessions')
      .set('Authorization', `Bearer ${adminToken()}`)
      .send({ appId: 7 });
    expect(res.status).toBe(200);
    expect(res.body.data.username).toBe('anna');

    const danach = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${alt}`);
    expect(danach.status).toBe(401);
    expect(danach.body.code).toBe('TOKEN_REVOKED');

    // A sign-in **after** the revocation applies again.
    const neu = tokenFor('anna', 'morfira', { iat: nowSeconds() + 5 });
    const wieder = await request(app).get('/api/notifications').set('Authorization', `Bearer ${neu}`);
    expect(wieder.status).toBe(200);

    // Other users stay untouched.
    const fremd = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${tokenFor('bernd', 'morfira')}`);
    expect(fremd.status).toBe(200);
  });

  it('speichert den Widerruf und schreibt einen Audit-Eintrag in die auslösende App', async () => {
    await request(app)
      .post('/api/admin/users/anna/revoke-sessions')
      .set('Authorization', `Bearer ${adminToken()}`)
      .send({ appId: 7 })
      .expect(200);

    const insert = queryMock.mock.calls.find((c) =>
      /INSERT INTO app\.revoked_user_session/.test(String(c[0]))
    );
    expect(insert?.[1]?.[0]).toBe('anna');
    expect(insert?.[1]?.[2]).toBe('verwalter');

    const audit = queryMock.mock.calls.find((c) => /INSERT INTO app\.audit_log/.test(String(c[0])));
    expect(audit?.[1]?.[0]).toBe(7);
    expect(audit?.[1]?.[1]).toBe('verwalter');
    expect(audit?.[1]?.[2]).toBe('revoke_sessions');
    expect(audit?.[1]?.[4]).toBe('anna');
  });

  it('ist Admins vorbehalten', async () => {
    const res = await request(app)
      .post('/api/admin/users/anna/revoke-sessions')
      .set('Authorization', `Bearer ${tokenFor('gast', 'morfira')}`)
      .send({});
    expect(res.status).toBe(403);
    expect(queryMock.mock.calls.some((c) => /revoked_user_session/.test(String(c[0])))).toBe(false);
  });

  it('schließt die offenen Streams des Nutzers, nicht die anderer', async () => {
    const now = nowSeconds();
    const annasStream = fakeRes();
    const berndsStream = fakeRes();
    addConnection('anna', annasStream, false, { jti: 'x1', iat: now - 60, exp: now + 3600 });
    addConnection('bernd', berndsStream, false, { jti: 'x2', iat: now - 60, exp: now + 3600 });

    const res = await request(app)
      .post('/api/admin/users/anna/revoke-sessions')
      .set('Authorization', `Bearer ${adminToken()}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.data.closedStreams).toBe(1);
    expect(annasStream.ended).toBe(true);
    expect(berndsStream.ended).toBe(false);
  });
});

describe('Logout schließt den offenen Stream des Tokens (ADR 0171)', () => {
  it('der Benachrichtigungs-Stream endet mit dem Logout', async () => {
    const server = app.listen(0);
    let frist: ReturnType<typeof setTimeout> | undefined;
    try {
      const { port } = server.address() as AddressInfo;
      const token = tokenFor('clara', 'morfira');
      const beendet = new Promise<string>((resolve, reject) => {
        let abgemeldet = false;
        const req = http.get(
          { port, path: '/api/stream', headers: { Authorization: `Bearer ${token}` } },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
              body += chunk;
              if (!abgemeldet && body.includes(': connected')) {
                abgemeldet = true;
                void request(app)
                  .post('/api/auth/logout')
                  .set('Authorization', `Bearer ${token}`)
                  .catch(reject);
              }
            });
            res.on('end', () => resolve(body));
          }
        );
        req.on('error', reject);
        frist = setTimeout(() => {
          req.destroy();
          reject(new Error('Stream blieb nach dem Logout offen'));
        }, 3000);
      });
      await expect(beendet).resolves.toContain(': connected');
    } finally {
      clearTimeout(frist);
      server.close();
    }
  });
});

describe('Widerruf überlebt den Neustart (ADR 0171)', () => {
  it('lädt Token- und Nutzer-Widerrufe aus der Datenbank und räumt Abgelaufenes weg', async () => {
    const token = tokenFor('dora', 'morfira');
    const { jti, exp } = jwt.decode(token) as { jti: string; exp: number };
    queryMock.mockImplementation(async (sql: string) => {
      if (/SELECT jti/.test(sql)) return { rows: [{ jti, exp: String(exp) }] };
      if (/SELECT username/.test(sql)) {
        return { rows: [{ username: 'emil', before_ms: String(Date.now()) }] };
      }
      return { rows: [], rowCount: 0 };
    });

    await loadRevokedTokens();

    const sqls = queryMock.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((q) => /DELETE FROM app\.revoked_token WHERE expires_at/.test(q))).toBe(true);
    expect(sqls.some((q) => /DELETE FROM app\.revoked_user_session/.test(q))).toBe(true);

    const abgemeldet = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${token}`);
    expect(abgemeldet.status).toBe(401);

    const beendet = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${tokenFor('emil', 'morfira', { iat: nowSeconds() - 10 })}`);
    expect(beendet.status).toBe(401);
  });
});

describe('Rechte-Stufe je Anfrage frisch (ADR 0171)', () => {
  // Any admin route — until ADR 0329 it was the app's old role list.
  const rollen = '/api/admin/apps/1/access-requests';

  it('ein Dev-Login-Admin verliert die Rechte, sobald der Dev-Login abgeschaltet ist', async () => {
    const token = tokenFor('admin', 'local', { isAdmin: true, isSuperAdmin: true });

    vi.stubEnv('AUTH_PROVIDER', 'local');
    vi.stubEnv('ALLOW_DEV_LOGIN', '1');
    vi.stubEnv('DEV_LOGIN_PASSWORD', 'ein-langes-testpasswort');
    const offen = await request(app).get(rollen).set('Authorization', `Bearer ${token}`);
    expect(offen.status).toBe(200);

    vi.stubEnv('ALLOW_DEV_LOGIN', '');
    const zu = await request(app).get(rollen).set('Authorization', `Bearer ${token}`);
    expect(zu.status).toBe(403);
  });

  it('ein Dev-Login-Token trägt keine Admin-Rechte, die der Name nicht hergibt', async () => {
    vi.stubEnv('AUTH_PROVIDER', 'local');
    vi.stubEnv('ALLOW_DEV_LOGIN', '1');
    vi.stubEnv('DEV_LOGIN_PASSWORD', 'ein-langes-testpasswort');
    const token = tokenFor('gerda', 'local', { isAdmin: true, isSuperAdmin: true });
    const res = await request(app).get(rollen).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('eine aus OIDC_ADMIN_GROUPS genommene Gruppe nimmt die Admin-Rechte sofort', async () => {
    vi.stubEnv('AUTH_PROVIDER', 'oidc');
    vi.stubEnv('OIDC_ISSUER', 'https://idp.example.test');
    vi.stubEnv('OIDC_CLIENT_ID', 'client');
    vi.stubEnv('OIDC_CLIENT_SECRET', 'geheim');
    vi.stubEnv('OIDC_ADMIN_GROUPS', 'plattform-admins');
    const token = tokenFor('hanna', 'oidc', { isAdmin: true, roles: ['plattform-admins'] });

    const vorher = await request(app).get(rollen).set('Authorization', `Bearer ${token}`);
    expect(vorher.status).toBe(200);

    vi.stubEnv('OIDC_ADMIN_GROUPS', 'andere-gruppe');
    const nachher = await request(app).get(rollen).set('Authorization', `Bearer ${token}`);
    expect(nachher.status).toBe(403);
  });

  it('ein abgeschalteter Provider verleiht keine Rechte mehr', async () => {
    vi.stubEnv('AUTH_PROVIDER', 'oidc');
    vi.stubEnv('LDAP_URL', 'ldap://ldap.example.test');
    vi.stubEnv('LDAP_BIND_DN', 'cn=svc');
    vi.stubEnv('LDAP_BIND_PASSWORD', 'geheim');
    vi.stubEnv('LDAP_SEARCH_BASE', 'dc=example');
    vi.stubEnv('LDAP_ADMIN_GROUPS', 'Admins');
    const token = tokenFor('ida', 'ldap', {
      isAdmin: true,
      roles: ['CN=Admins,OU=Gruppen,DC=example'],
    });
    const res = await request(app).get(rollen).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);

    vi.stubEnv('AUTH_PROVIDER', 'ldap');
    const aktiv = await request(app).get(rollen).set('Authorization', `Bearer ${token}`);
    expect(aktiv.status).toBe(200);
  });
});

describe('Signaturverfahren festgenagelt (ADR 0171)', () => {
  it('weist ein Token ab, das mit demselben Geheimnis, aber einem anderen Verfahren signiert ist', async () => {
    const fremd = jwt.sign(
      {
        userId: 1,
        username: 'jan',
        displayName: 'jan',
        domain: 'morfira',
        roles: [],
        isAdmin: false,
        isSuperAdmin: false,
      },
      config.jwtSecret,
      { algorithm: 'HS512', expiresIn: '1h', jwtid: 'hs512' }
    );
    const res = await request(app).get('/api/notifications').set('Authorization', `Bearer ${fremd}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_TOKEN');
  });
});

describe('Tokenlaufzeit ist Konfiguration (ADR 0171)', () => {
  it('Vorgabe ist ein Tag (ADR 0179)', () => {
    const { iat, exp } = jwt.decode(tokenFor('karl', 'morfira')) as { iat: number; exp: number };
    expect(exp - iat).toBe(24 * 3600);
    expect(loadConfig({}).sessionTtlHours).toBe(24);
    expect(loadConfig({ SESSION_TTL_HOURS: '' }).sessionTtlHours).toBe(24);
  });

  it('SESSION_TTL_HOURS setzt sie, in vernünftigen Grenzen', () => {
    expect(loadConfig({ SESSION_TTL_HOURS: '12' }).sessionTtlHours).toBe(12);
    expect(() => loadConfig({ SESSION_TTL_HOURS: '0' })).toThrow();
    expect(() => loadConfig({ SESSION_TTL_HOURS: '100000' })).toThrow();
  });
});
