import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createHash } from 'node:crypto';
import type { Statusbericht } from '@morfira/zod-schemas';

/**
 * Guard for ADR 0517: the control room (Leitstand).
 *
 * A report must clear six hurdles — token, signature per entry, contract, time window,
 * replay, binding to an instance —, and every rejection is recorded as the reason on the entry.
 * Silence weighs as much as a critical finding. Creating hands out address and secret exactly once.
 */

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const TOKEN = 'mfl_leitstandTokenFuerDenTest0123456789abcdefgh';
const GEHEIMNIS = 'leitstand-geheimnis-fuer-den-test-0123456789';
const INSTANZ = '3f1c2b9e-7a4d-4c1e-9b2a-5d6e7f809a1b';

// ── a small state model of the table ──────────────────────────────────────────────────────────
interface Zeile {
  id: number;
  token_hash: string;
  revoked_at: Date | null;
  instanz_kennung: string | null;
  zuletzt_gesendet_am: Date | null;
  alarme: string[];
  status: string | null;
  bericht: unknown;
  abgelehnt_grund: string | null;
  meldungen: number;
}
let zeile: Zeile;
const queryMock = vi.fn((sql: string, p: unknown[] = []) => {
  const leer = Promise.resolve({ rows: [], rowCount: 0 });
  if (sql.includes('FROM app.leitstand_instanz') && sql.includes('token_hash = $1')) {
    const passt = p[0] === zeile.token_hash && !zeile.revoked_at;
    return Promise.resolve({ rows: passt ? [{ ...zeile }] : [], rowCount: passt ? 1 : 0 });
  }
  if (sql.includes('abgelehnt_grund = $2')) {
    zeile.abgelehnt_grund = p[1] as string;
    return leer;
  }
  if (sql.includes('UPDATE app.leitstand_instanz') && sql.includes('alarme = $4::jsonb')) {
    Object.assign(zeile, {
      instanz_kennung: p[1],
      zuletzt_gesendet_am: new Date(p[2] as string),
      alarme: JSON.parse(p[3] as string),
      meldungen: zeile.meldungen + 1,
    });
    return leer;
  }
  if (sql.includes('UPDATE app.leitstand_instanz') && sql.includes('bericht = $6::jsonb')) {
    Object.assign(zeile, {
      instanz_kennung: p[1],
      zuletzt_gesendet_am: new Date(p[2] as string),
      status: p[3],
      bericht: JSON.parse(p[5] as string),
      alarme: [],
      meldungen: zeile.meldungen + 1,
    });
    return leer;
  }
  if (sql.includes('INSERT INTO app.leitstand_instanz')) {
    return Promise.resolve({
      rows: [
        {
          id: 3,
          name: p[0],
          kontakt: p[1],
          angelegt_von: p[3],
          created_at: new Date(),
          revoked_at: null,
          alarme: [],
          meldungen: '0',
        },
      ],
      rowCount: 1,
    });
  }
  return leer;
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const setSecretMock = vi.fn().mockResolvedValue(undefined);
vi.mock('../services/secrets/service.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../services/secrets/service.js')>();
  return {
    ...echt,
    setSecret: setSecretMock,
    deleteSecret: vi.fn().mockResolvedValue(true),
    resolveSecret: vi.fn().mockResolvedValue(GEHEIMNIS),
  };
});

const { pushSignatur } = await import('../services/betreuung/push.js');
const { leitstandZustand, pruefeZeit, offenePunkte } =
  await import('../services/betreuung/leitstand.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const BERICHT: Statusbericht = {
  format: 'morfiraStatus:1',
  instanz: INSTANZ,
  erzeugtAm: new Date().toISOString(),
  status: 'CRITICAL',
  statusCode: 2,
  version: { software: '52ace10c', migration: 295, migrationenAusstehend: null },
  pruefungen: [
    { key: 'systemUpdates', thema: 'updates', schwere: 'sollte', status: 'warn', grund: 'updates' },
    {
      key: 'sicherungExtern',
      thema: 'sicherung',
      schwere: 'muss',
      status: 'todo',
      grund: 'gestoert',
    },
    { key: 'inbetriebnahme', thema: 'betrieb', schwere: 'info', status: 'warn' },
  ],
  ressourcen: {
    platten: [],
    datenbankBytes: 1,
    sicherungLokal: { eingerichtet: true, letzteAm: null, alterStunden: null },
    sicherungExtern: { gemeldet: false, ok: null, letzteAm: null },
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
  fehler24h: [],
  alarme: ['backup-extern'],
  nutzung: { apps: 1, konten: '6-20', sitzungen: 0 },
  ki: {
    zeitraumTage: 30,
    waehrung: 'EUR',
    gesamt: { aufrufe: 0, eingabeTokens: 0, ausgabeTokens: 0, kosten: 0 },
    heute: { aufrufe: 0, eingabeTokens: 0, ausgabeTokens: 0, kosten: 0 },
    jeModell: [],
    jeArt: [],
  },
};

const app = createApp();
let uhr = Date.now();
const kopf = (instanz = INSTANZ) => {
  uhr += 1000;
  return { format: 'morfiraPush:1', instanz, gesendetAm: new Date(uhr).toISOString() };
};
function sende(nutzlast: unknown, opts: { geheimnis?: string; token?: string } = {}) {
  const roh = JSON.stringify(nutzlast);
  return request(app)
    .post(`/api/leitstand/eingang/${opts.token ?? TOKEN}`)
    .set('Content-Type', 'application/json')
    .set('X-Hub-Signature-256', pushSignatur(opts.geheimnis ?? GEHEIMNIS, roh))
    .send(roh);
}

beforeEach(() => {
  uhr = Date.now();
  zeile = {
    id: 3,
    token_hash: sha(TOKEN),
    revoked_at: null,
    instanz_kennung: null,
    zuletzt_gesendet_am: null,
    alarme: [],
    status: null,
    bericht: null,
    abgelehnt_grund: null,
    meldungen: 0,
  };
});

describe('pure rules', () => {
  it('weighs silence like a critical finding', () => {
    const jetzt = Date.parse('2026-11-24T12:00:00Z');
    expect(leitstandZustand({ revokedAt: null, zuletztAm: null, status: null }, jetzt)).toBe(
      'wartet'
    );
    expect(
      leitstandZustand({ revokedAt: null, zuletztAm: '2026-11-24T11:00:00Z', status: 'OK' }, jetzt)
    ).toBe('veraltet');
    expect(
      leitstandZustand(
        { revokedAt: null, zuletztAm: '2026-11-24T11:50:00Z', status: 'WARNING' },
        jetzt
      )
    ).toBe('WARNING');
    expect(
      leitstandZustand({ revokedAt: '2026-11-24T11:00:00Z', zuletztAm: null, status: 'OK' }, jetzt)
    ).toBe('widerrufen');
  });

  it('accepts only fresh, newer messages', () => {
    const jetzt = Date.parse('2026-11-24T12:00:00Z');
    expect(pruefeZeit('2026-11-24T11:59:00Z', null, jetzt)).toBeNull();
    expect(pruefeZeit('2026-11-24T11:40:00Z', null, jetzt)).toBe('zeitfenster');
    expect(pruefeZeit('2026-11-24T12:30:00Z', null, jetzt)).toBe('zeitfenster');
    expect(pruefeZeit('2026-11-24T11:59:00Z', '2026-11-24T11:59:00Z', jetzt)).toBe('wiederholung');
  });

  it('lists open points with must-points first, info never', () => {
    expect(offenePunkte(BERICHT)).toEqual(['sicherungExtern', 'systemUpdates']);
  });
});

describe('POST /api/leitstand/eingang/:token', () => {
  it('takes a signed status report, binds the instance and keeps the report', async () => {
    const r = await sende({ ...kopf(), art: 'status', bericht: BERICHT });
    expect(r.status).toBe(204);
    expect(zeile).toMatchObject({ instanz_kennung: INSTANZ, status: 'CRITICAL', meldungen: 1 });
    expect(zeile.bericht).toEqual(BERICHT);
  });

  it('keeps alarm keys: active adds, resolved removes', async () => {
    await sende({ ...kopf(), art: 'alarm', alarm: { key: 'disk:backups', zustand: 'aktiv' } });
    await sende({ ...kopf(), art: 'alarm', alarm: { key: 'core', zustand: 'aktiv' } });
    expect(zeile.alarme).toEqual(['disk:backups', 'core']);
    await sende({ ...kopf(), art: 'alarm', alarm: { key: 'disk:backups', zustand: 'behoben' } });
    expect(zeile.alarme).toEqual(['core']);
  });

  it('rejects a wrong signature and notes why at the entry', async () => {
    const r = await sende(
      { ...kopf(), art: 'status', bericht: BERICHT },
      { geheimnis: 'falsch-falsch-falsch' }
    );
    expect(r.status).toBe(401);
    expect(zeile.abgelehnt_grund).toBe('signatur');
    expect(zeile.meldungen).toBe(0);
  });

  it('rejects an old message and a replay', async () => {
    const alt = {
      format: 'morfiraPush:1',
      instanz: INSTANZ,
      gesendetAm: new Date(Date.now() - 3_600_000).toISOString(),
    };
    expect((await sende({ ...alt, art: 'status', bericht: BERICHT })).status).toBe(409);
    expect(zeile.abgelehnt_grund).toBe('zeitfenster');
    const m = { ...kopf(), art: 'status', bericht: BERICHT };
    expect((await sende(m)).status).toBe(204);
    expect((await sende(m)).status).toBe(409);
    expect(zeile.abgelehnt_grund).toBe('wiederholung');
  });

  it('rejects another instance once the token is bound', async () => {
    await sende({ ...kopf(), art: 'status', bericht: BERICHT });
    const fremd = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const r = await sende({
      ...kopf(fremd),
      art: 'status',
      bericht: { ...BERICHT, instanz: fremd },
    });
    expect(r.status).toBe(409);
    expect(zeile.abgelehnt_grund).toBe('andere_instanz');
    expect(zeile.instanz_kennung).toBe(INSTANZ);
  });

  it('rejects what breaks the contract — an alarm with its text', async () => {
    const r = await sende({
      ...kopf(),
      art: 'alarm',
      alarm: { key: 'disk:backups', zustand: 'aktiv', message: 'Platte voll' },
    });
    expect(r.status).toBe(422);
    expect(zeile.abgelehnt_grund).toBe('vertrag');
  });

  it('answers 404 for an unknown or revoked token', async () => {
    expect(
      (await sende({ ...kopf(), art: 'status', bericht: BERICHT }, { token: 'mfl_unbekannt' }))
        .status
    ).toBe(404);
    zeile.revoked_at = new Date();
    expect((await sende({ ...kopf(), art: 'status', bericht: BERICHT })).status).toBe(404);
  });
});

describe('admin: entries', () => {
  const admin = `Bearer ${signToken({
    userId: 1,
    username: 'verwalterin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: true,
    isSuperAdmin: false,
  })}`;

  it('creates an entry and hands out address and secret exactly once — never into the audit', async () => {
    const r = await request(app)
      .post('/api/admin/leitstand')
      .set('Authorization', admin)
      .send({ name: 'Kunde Muster' });
    expect(r.status).toBe(201);
    const { eingangsPfad, geheimnis } = r.body.data as { eingangsPfad: string; geheimnis: string };
    expect(eingangsPfad).toMatch(/^\/api\/leitstand\/eingang\/mfl_[A-Za-z0-9_-]{43}$/);
    expect(geheimnis).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const token = eingangsPfad.split('/').pop()!;
    const insert = queryMock.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO app.leitstand_instanz')
    );
    expect((insert?.[1] as unknown[])[2]).toBe(sha(token));
    expect(setSecretMock).toHaveBeenCalledWith(null, 'leitstand.3', geheimnis, 'verwalterin');
    const alles = JSON.stringify(queryMock.mock.calls);
    expect(alles).not.toContain(token);
    expect(alles).not.toContain(geheimnis);
  });
});
