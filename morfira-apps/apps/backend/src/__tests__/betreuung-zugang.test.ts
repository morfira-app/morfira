import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createHash } from 'node:crypto';
import type { Statusbericht } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0514: access for caretakers.
 *
 *  - Three hurdles at the entrance, in this order: main switch `betreuung`, valid token,
 *    permission. Unknown, revoked, expired: the same answer.
 *  - What is delivered is the report from ADR 0513, as JSON or as a plugin line; the status is in the
 *    report and in the header, not in the HTTP status.
 *  - The token leaves the server exactly once and is stored only as a hash — even the
 *    audit log never sees it.
 */

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const GUELTIG = 'mfb_gueltigesTokenFuerDenTest0123456789abcdef';

let modulAus = false;
let gespeicherterHash: string | null = sha(GUELTIG);
let scopes: string[] = ['status:read'];
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const erzeugeMock = vi.fn();
vi.mock('../services/betreuung/statusbericht.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../services/betreuung/statusbericht.js')>();
  return { ...echt, erzeugeStatusbericht: erzeugeMock };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { alsPluginText } = await import('../services/betreuung/plugin-text.js');

const ZEILE = {
  id: 7,
  name: 'Systemhaus Muster',
  kontakt: 'Hotline 0800',
  scopes: ['status:read'],
  expires_at: null,
  angelegt_von: 'verwalterin',
  created_at: new Date('2026-11-24T08:00:00Z'),
  last_used_at: null,
  abrufe: '0',
  revoked_at: null,
};

function bericht(teil: Partial<Statusbericht> = {}): Statusbericht {
  return {
    format: 'morfiraStatus:1',
    instanz: '3f1c2b9e-7a4d-4c1e-9b2a-5d6e7f809a1b',
    erzeugtAm: '2026-11-24T10:00:00.000Z',
    status: 'CRITICAL',
    statusCode: 2,
    version: { software: '0e6195b2', migration: 293, migrationenAusstehend: null },
    pruefungen: [
      {
        key: 'systemUpdates',
        thema: 'updates',
        schwere: 'sollte',
        status: 'todo',
        grund: 'sicherheit',
        werte: { sicherheit: 4 },
      },
      {
        key: 'sicherungExtern',
        thema: 'sicherung',
        schwere: 'muss',
        status: 'todo',
        grund: 'gestoert',
      },
      { key: 'zertifikat', thema: 'sicherheit', schwere: 'muss', status: 'ok' },
      { key: 'inbetriebnahme', thema: 'betrieb', schwere: 'info', status: 'warn' },
    ],
    ressourcen: {
      platten: [{ key: 'backups', gesamtBytes: 100, freiBytes: 19, belegtProzent: 81.1 }],
      datenbankBytes: 1,
      sicherungLokal: { eingerichtet: true, letzteAm: '2026-11-24T02:00:00.000Z', alterStunden: 8 },
      sicherungExtern: { gemeldet: true, ok: false, letzteAm: null },
    },
    laeufe24h: {
      aktionen: { gesamt: 0, fehler: 0 },
      workflows: { gesamt: 0, fehler: 0 },
      eingangskanaeleGestaut: 0,
      abfragenGestoert: 0,
      loeschregelnGescheitert: 0,
      auditLuecken: 0,
      nachweisLuecken: 0,
    },
    fehler24h: [
      { quelle: 'client', art: 'unbehandelt', bereich: 'seite', anzahl: 14 },
      { quelle: 'server', art: 'INTERNAL_ERROR', bereich: 'api', anzahl: 2 },
    ],
    alarme: ['backup-extern'],
    nutzung: { apps: 3, konten: '6-20', sitzungen: 1 },
    ki: {
      zeitraumTage: 30,
      waehrung: 'EUR',
      gesamt: { aufrufe: 0, eingabeTokens: 0, ausgabeTokens: 0, kosten: 0 },
      heute: { aufrufe: 0, eingabeTokens: 0, ausgabeTokens: 0, kosten: 0 },
      jeModell: [],
      jeArt: [],
    },
    ...teil,
  };
}

beforeEach(() => {
  modulAus = false;
  gespeicherterHash = sha(GUELTIG);
  scopes = ['status:read'];
  erzeugeMock.mockReset().mockResolvedValue(bericht());
  queryMock.mockReset().mockImplementation((sql: string, params: unknown[] = []) => {
    if (sql.includes('FROM app.instance_setting')) {
      return Promise.resolve({
        rows: params[0] === 'features.betreuung' && modulAus ? [{ value: 'false' }] : [],
        rowCount: 0,
      });
    }
    if (sql.includes('FROM app.betreuer') && sql.includes('token_hash = $1')) {
      const passt = params[0] === gespeicherterHash;
      return Promise.resolve({
        rows: passt ? [{ ...ZEILE, scopes }] : [],
        rowCount: passt ? 1 : 0,
      });
    }
    if (sql.includes('INSERT INTO app.betreuer')) {
      return Promise.resolve({
        rows: [{ ...ZEILE, expires_at: params[4] ? new Date(params[4] as string) : null }],
        rowCount: 1,
      });
    }
    if (sql.includes('UPDATE app.betreuer') && sql.includes('revoked_at = now()')) {
      return Promise.resolve(
        params[0] === 7
          ? { rows: [{ ...ZEILE, revoked_at: new Date() }], rowCount: 1 }
          : { rows: [], rowCount: 0 }
      );
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const app = createApp();
const status = (token?: string, format?: string) => {
  const r = request(app).get(`/api/betreuung/status${format ? `?format=${format}` : ''}`);
  return token ? r.set('Authorization', `Bearer ${token}`) : r;
};

describe('plugin line (ADR 0514)', () => {
  it('names the open points by key, must-points first, and carries numbers as perfdata', () => {
    const zeile = alsPluginText(bericht());
    expect(zeile).toBe(
      "MORFIRA CRITICAL - offen: sicherungExtern, systemUpdates | 'offen_muss'=1;;;0 'offen'=2;;;0 " +
        "'platte_backups'=81.1%;;;0 'sicherung_alter_h'=8;;;0 'fehler_24h'=16;;;0 'alarme'=1;;;0 " +
        "'sicherheitsupdates'=4;;;0\n"
    );
  });

  it('says so when everything is in order and counts the rest beyond five', () => {
    expect(alsPluginText(bericht({ status: 'OK', statusCode: 0, pruefungen: [] }))).toMatch(
      /^MORFIRA OK - alles in Ordnung \| /
    );
    const viele = Array.from({ length: 7 }, (_, i) => ({
      key: `p${i}`,
      thema: 'betrieb' as const,
      schwere: 'sollte' as const,
      status: 'warn' as const,
    }));
    expect(alsPluginText(bericht({ pruefungen: viele }))).toContain(
      'offen: p0, p1, p2, p3, p4 (+2)'
    );
  });
});

describe('GET /api/betreuung/status', () => {
  it('answers 401 without, with a foreign or with an unknown token — always the same', async () => {
    for (const r of [await status(), await status('irgendwas'), await status('mfb_unbekannt')]) {
      expect(r.status).toBe(401);
      expect(r.body.code).toBe('INVALID_TOKEN');
    }
    expect(erzeugeMock).not.toHaveBeenCalled();
  });

  it('answers 401 once the token is revoked or expired (the lookup finds nothing)', async () => {
    gespeicherterHash = `revoked:7:${sha(GUELTIG)}`;
    expect((await status(GUELTIG)).status).toBe(401);
  });

  it('is closed while the main switch is off, even with a valid token', async () => {
    modulAus = true;
    const r = await status(GUELTIG);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('FEATURE_DISABLED');
    expect(erzeugeMock).not.toHaveBeenCalled();
  });

  it('refuses a token without status:read', async () => {
    scopes = [];
    expect((await status(GUELTIG)).status).toBe(403);
  });

  it('delivers the report, the status code in a header, and counts the request', async () => {
    const r = await status(GUELTIG);
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual(bericht());
    expect(r.headers['x-morfira-status-code']).toBe('2');
    expect(r.headers['cache-control']).toBe('no-store');
    await new Promise((ok) => setTimeout(ok, 0));
    expect(
      queryMock.mock.calls.some(
        ([sql, p]) => String(sql).includes('abrufe = abrufe + 1') && (p as unknown[])[0] === 7
      )
    ).toBe(true);
  });

  it('delivers the plugin line as text on request — still 200 when CRITICAL', async () => {
    const r = await status(GUELTIG, 'plugin');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/plain/);
    expect(r.text).toMatch(/^MORFIRA CRITICAL - /);
  });
});

describe('admin: caretakers', () => {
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
  const admin = token(true);

  it('creates a caretaker and shows the token exactly once — stored and audited only as hash', async () => {
    const r = await request(app)
      .post('/api/admin/betreuer')
      .set('Authorization', admin)
      .send({ name: 'Systemhaus Muster', kontakt: 'Hotline 0800' });
    expect(r.status).toBe(201);
    const klartext = r.body.data.token as string;
    expect(klartext).toMatch(/^mfb_[A-Za-z0-9_-]{43}$/);
    const insert = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO app.betreuer')
    );
    expect((insert?.[1] as unknown[])[2]).toBe(sha(klartext));
    const alles = JSON.stringify(queryMock.mock.calls);
    expect(alles).not.toContain(klartext);
    // Creating is in the audit log — with name, without token (checked above).
    expect(queryMock.mock.calls.some(([sql]) => String(sql).includes('audit_log'))).toBe(true);
  });

  it('refuses an expiry in the past or more than two years ahead', async () => {
    const tage = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
    for (const expiresAt of [tage(-1), tage(731)]) {
      const r = await request(app)
        .post('/api/admin/betreuer')
        .set('Authorization', admin)
        .send({ name: 'X', expiresAt });
      expect(r.status).toBe(400);
    }
    expect(
      (
        await request(app)
          .post('/api/admin/betreuer')
          .set('Authorization', admin)
          .send({ name: 'X', expiresAt: tage(30) })
      ).status
    ).toBe(201);
  });

  it('revokes, and says 404 for one that is gone', async () => {
    expect(
      (await request(app).delete('/api/admin/betreuer/7').set('Authorization', admin)).status
    ).toBe(200);
    expect(
      (await request(app).delete('/api/admin/betreuer/8').set('Authorization', admin)).status
    ).toBe(404);
  });

  it('is closed to everyone but admins', async () => {
    const nutzer = token(false);
    expect(
      (await request(app).get('/api/admin/betreuer').set('Authorization', nutzer)).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/admin/betreuer')
          .set('Authorization', nutzer)
          .send({ name: 'X' })
      ).status
    ).toBe(403);
  });
});
