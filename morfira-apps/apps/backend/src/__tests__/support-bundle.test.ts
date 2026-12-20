import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  supportBundleNeutralSchema,
  supportBundleProtokolleSchema,
  type Statusbericht,
} from '@morfira/zod-schemas';

/**
 * Guard for ADR 0515: the support bundle.
 *
 *  - The neutral level is a contract without a free text field, like the status report; error texts,
 *    routes and user names from the error buffer do not get in.
 *  - The level “protokolle” (logs) carries the messages — and names the field by name; it does not carry
 *    user names either.
 *  - The admin downloads both levels, every retrieval is in the audit log; a caretaker gets only the
 *    neutral one and only with `bundle:read`.
 */

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const GUELTIG = 'mfb_gueltigesTokenFuerDasBundle0123456789abcd';
let scopes: string[] = ['status:read', 'bundle:read'];

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const erzeugeMock = vi.fn();
vi.mock('../services/betreuung/support-bundle.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../services/betreuung/support-bundle.js')>();
  return { ...echt, erzeugeSupportBundle: erzeugeMock };
});

const { baueNeutralesBundle, baueProtokollBundle, bundleDateiname } =
  await import('../services/betreuung/support-bundle.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

type Quellen = Parameters<typeof baueNeutralesBundle>[0];

const BERICHT: Statusbericht = {
  format: 'morfiraStatus:1',
  instanz: '3f1c2b9e-7a4d-4c1e-9b2a-5d6e7f809a1b',
  erzeugtAm: '2026-11-24T10:00:00.000Z',
  status: 'OK',
  statusCode: 0,
  version: { software: '3c2e4133', migration: 293, migrationenAusstehend: null },
  pruefungen: [],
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
  alarme: [],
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

const RID = 'a64d383d-2167-42e9-82d1-71b8dee6c76c';
const FALLEN = ['permission denied for schema arch', '/dach/zeitkonten', 'meister', 'Herr Schmidt'];

function quellen(): Quellen {
  return {
    jetzt: new Date('2026-11-24T10:00:00Z'),
    bericht: BERICHT,
    module: { ai: true, betreuung: true, 'kein schluessel': false },
    anmeldung: ['konten', 'local'],
    https: true,
    mailVersand: false,
    sicherungEingerichtet: true,
    alarmEmpfaenger: 0,
    schwellen: { diskAlertPercent: 85, backupAlertHours: 50 },
    langsameQuelleMs: 2000,
    fehler: [
      {
        at: new Date('2026-11-24T09:00:00Z'),
        source: 'server',
        code: 'INTERNAL_ERROR',
        route: '/api/admin/apps/447/records/shift-dates',
        kopf: 'permission denied for schema arch',
        modul: false,
        request_id: RID,
        status: 500,
        message: 'permission denied for schema arch',
        stack_head: null,
      },
      {
        at: new Date('2026-11-23T17:00:00Z'),
        source: 'client',
        code: null,
        route: '/dach/zeitkonten',
        kopf: 'unhandledrejection',
        modul: false,
        request_id: 'keine-uuid',
        status: null,
        message: 'unhandledrejection: Datensatz von Herr Schmidt nicht gefunden',
        stack_head: 'at x (https://[ip]/assets/index.js:1:2)',
      },
      {
        at: new Date('2026-11-23T16:00:00Z'),
        source: 'client',
        code: null,
        route: '/dach/zeitkonten',
        kopf: 'unhandledrejection',
        modul: false,
        request_id: null,
        status: null,
        message: 'unhandledrejection: noch einmal',
        stack_head: null,
      },
    ],
  };
}

/** Every string in the schema with its path — as in the status report's guard. */
function freieTexte(schema: z.ZodTypeAny, pfad: string, aus: string[]): void {
  const def = schema._def as { typeName: string; checks?: { kind: string }[] };
  switch (def.typeName) {
    case 'ZodString':
      if (!(def.checks ?? []).some((c) => ['regex', 'datetime', 'uuid'].includes(c.kind))) {
        aus.push(pfad);
      }
      return;
    case 'ZodObject':
      for (const [k, v] of Object.entries((schema as z.AnyZodObject).shape)) {
        freieTexte(v as z.ZodTypeAny, `${pfad}.${k}`, aus);
      }
      return;
    case 'ZodArray':
      freieTexte((schema as z.ZodArray<z.ZodTypeAny>).element, `${pfad}[]`, aus);
      return;
    case 'ZodOptional':
    case 'ZodNullable':
      freieTexte((schema as z.ZodOptional<z.ZodTypeAny>).unwrap(), pfad, aus);
      return;
    case 'ZodRecord':
      freieTexte((schema as z.ZodRecord).keySchema, `${pfad}{key}`, aus);
      freieTexte((schema as z.ZodRecord).valueSchema, `${pfad}{value}`, aus);
      return;
    case 'ZodUnion':
      for (const o of (schema as z.ZodUnion<[z.ZodTypeAny, ...z.ZodTypeAny[]]>).options) {
        freieTexte(o, pfad, aus);
      }
      return;
    default:
      return;
  }
}

describe('support bundle contract (ADR 0515)', () => {
  it('neutral: no free text field; protokolle: exactly the named log fields are free', () => {
    const neutral: string[] = [];
    freieTexte(supportBundleNeutralSchema, 'b', neutral);
    expect(neutral).toEqual([]);
    const protokolle: string[] = [];
    freieTexte(supportBundleProtokolleSchema, 'b', protokolle);
    expect(protokolle.sort()).toEqual(
      ['b.protokolle[].meldung', 'b.protokolle[].route', 'b.protokolle[].stack'].sort()
    );
  });

  it('neutral: counts per day, kind and area, keeps request ids, lets no text through', () => {
    const b = baueNeutralesBundle(quellen());
    expect(supportBundleNeutralSchema.parse(b)).toEqual(b);
    expect(b.fehler7Tage).toEqual([
      {
        tag: '2026-11-24',
        quelle: 'server',
        art: 'INTERNAL_ERROR',
        bereich: 'admin-api',
        anzahl: 1,
      },
      { tag: '2026-11-23', quelle: 'client', art: 'unbehandelt', bereich: 'seite', anzahl: 2 },
    ]);
    expect(b.letzteFehler.map((f) => f.requestId)).toEqual([RID, null, null]);
    expect(b.module).toEqual({ ai: true, betreuung: true });
    expect(b.konfiguration).toMatchObject({ anmeldung: ['konten', 'local'], https: true });
    const text = JSON.stringify(b);
    for (const falle of FALLEN) expect(text, falle).not.toContain(falle);
  });

  it('protokolle: carries the messages, but no user names', () => {
    const b = baueProtokollBundle(quellen());
    expect(supportBundleProtokolleSchema.parse(b)).toEqual(b);
    expect(b.stufe).toBe('protokolle');
    const text = JSON.stringify(b);
    expect(text).toContain('permission denied for schema arch');
    expect(text).not.toContain('meister');
    // The neutral level does not accept the field.
    expect(supportBundleNeutralSchema.safeParse({ ...b, stufe: 'neutral' }).success).toBe(false);
  });

  it('names the file after instance, stage and time only', () => {
    expect(bundleDateiname(baueNeutralesBundle(quellen()))).toBe(
      'morfira-support-3f1c2b9e-neutral-2026-11-24T1000.json'
    );
  });
});

describe('routes', () => {
  const app = createApp();
  const admin = `Bearer ${signToken({
    userId: 1,
    username: 'verwalterin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: true,
    isSuperAdmin: false,
  })}`;
  const nutzer = `Bearer ${signToken({
    userId: 2,
    username: 'nutzerin',
    displayName: 'x',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  })}`;

  beforeEach(() => {
    scopes = ['status:read', 'bundle:read'];
    erzeugeMock
      .mockReset()
      .mockImplementation((stufe: string) =>
        Promise.resolve(
          stufe === 'protokolle' ? baueProtokollBundle(quellen()) : baueNeutralesBundle(quellen())
        )
      );
    queryMock.mockReset().mockImplementation((sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM app.betreuer') && sql.includes('token_hash = $1')) {
        const passt = params[0] === sha(GUELTIG);
        return Promise.resolve({
          rows: passt
            ? [
                {
                  id: 7,
                  name: 'Systemhaus',
                  kontakt: null,
                  scopes,
                  expires_at: null,
                  angelegt_von: 'verwalterin',
                  created_at: new Date(),
                  last_used_at: null,
                  abrufe: '0',
                  revoked_at: null,
                },
              ]
            : [],
          rowCount: passt ? 1 : 0,
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
  });

  it('gives the admin both stages as a download and audits each', async () => {
    for (const stufe of ['neutral', 'protokolle']) {
      const r = await request(app)
        .get(`/api/admin/support-bundle?stufe=${stufe}`)
        .set('Authorization', admin);
      expect(r.status).toBe(200);
      expect(r.body.stufe).toBe(stufe);
      expect(r.headers['content-disposition']).toContain(`-${stufe}-`);
    }
    const audits = queryMock.mock.calls.filter(([sql]) => String(sql).includes('audit_log'));
    expect(JSON.stringify(audits)).toContain('support_bundle');
    expect(
      (await request(app).get('/api/admin/support-bundle?stufe=alles').set('Authorization', admin))
        .status
    ).toBe(400);
    expect(
      (await request(app).get('/api/admin/support-bundle').set('Authorization', nutzer)).status
    ).toBe(403);
  });

  it('gives a caretaker only the neutral stage, and only with bundle:read', async () => {
    const r = await request(app)
      .get('/api/betreuung/bundle')
      .set('Authorization', `Bearer ${GUELTIG}`);
    expect(r.status).toBe(200);
    expect(r.body.stufe).toBe('neutral');
    expect(erzeugeMock).toHaveBeenCalledWith('neutral');
    // `?stufe=protokolle` does not exist on this path.
    const r2 = await request(app)
      .get('/api/betreuung/bundle?stufe=protokolle')
      .set('Authorization', `Bearer ${GUELTIG}`);
    expect(r2.body.stufe).toBe('neutral');
    scopes = ['status:read'];
    expect(
      (await request(app).get('/api/betreuung/bundle').set('Authorization', `Bearer ${GUELTIG}`))
        .status
    ).toBe(403);
    expect((await request(app).get('/api/betreuung/bundle')).status).toBe(401);
  });
});
