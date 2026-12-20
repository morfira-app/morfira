import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import {
  KONTEN_STUFEN,
  STATUSBERICHT_FORMAT,
  statusberichtSchema,
  type Statusbericht,
} from '@morfira/zod-schemas';

/**
 * Guard for ADR 0513: the status report is a **contract**.
 *
 *  - In the schema there is not a single string without a pattern, enum or time format — a free
 *    text field would be the way by which names and error texts leave.
 *  - The build takes over field by field: free-text traps in every source (channel names, error texts,
 *    page paths, app names, user names, `detail` of the operations check) do not get through.
 *  - Small instances get a coarser report (spike V6).
 *  - The route is admin-only.
 */

const queryMock = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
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

const { baueStatusbericht, fehlerArt, fehlerBereich, kontenStufe, pluginStatusVon } =
  await import('../services/betreuung/statusbericht.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

type Quellen = Parameters<typeof baueStatusbericht>[0];

// ── Free-text traps: each is in one source, none may appear in the report ─────────────────
const FALLEN = [
  'Posteingang Kanzlei Müller',
  'mailbox mueller@kanzlei.example rejected',
  'Abmahnung Müller',
  'personal_akten',
  '/data/backups',
  'pg_dump: password authentication failed for user morfira',
  'Ubuntu 24.04.5 LTS',
  'Connector Lohnbuchhaltung (Personal)',
  '/dach/zeitkonten',
  'permission denied for schema arch',
  'Architekturbüro Hofmann & Partner',
  'meister',
  'Datensatz 4711 Herr Schmidt',
];

function bucket(key: string, label: string, calls = 10) {
  const converted = { currency: 'EUR', amount: 1.234, missing: [] };
  return {
    key,
    label,
    calls,
    inputTokens: 1000,
    outputTokens: 100,
    estimatedTokens: 0,
    costs: [{ currency: 'EUR', amount: 1.234 }],
    converted,
    sourceTokens: { provider: 1100, price_list: 0, none: 0 },
    today: { calls: 1, inputTokens: 10, outputTokens: 1, costs: [], converted },
  };
}

function quellen(teil: Partial<Quellen> = {}): Quellen {
  return {
    instanz: '3f1c2b9e-7a4d-4c1e-9b2a-5d6e7f809a1b',
    jetzt: new Date('2026-11-24T10:00:00Z'),
    software: '0e6195b2',
    ops: {
      disks: [
        {
          key: 'backups',
          path: '/data/backups',
          totalBytes: 1000,
          freeBytes: 200,
          usedPercent: 80,
        },
      ],
      dbSizeBytes: 5000,
      backup: {
        configured: true,
        dir: '/data/backups',
        running: false,
        keep: 14,
        lastSuccessAt: '2026-11-24T02:00:00Z',
        lastRun: {
          id: 1,
          started_at: '2026-11-24T02:00:00Z',
          finished_at: '2026-11-24T02:00:01Z',
          status: 'failed',
          directory: 'morfira-20261124',
          size_bytes: '1',
          started_by: 'meister',
          error: 'pg_dump: password authentication failed for user morfira',
        },
      },
      migrations: { appliedCount: 285, latestApplied: '292_agent_element.sql', pendingCount: null },
      runs24h: { actions: { total: 4, errors: 1 }, workflows: { total: 2, errors: 0 } },
      intake: {
        activeCount: 1,
        stalled: [
          {
            id: 3,
            appId: 7,
            name: 'Posteingang Kanzlei Müller',
            intakeType: 'imap',
            lastPolledAt: null,
            lastError: 'mailbox mueller@kanzlei.example rejected',
          },
        ],
      },
      retention: {
        failing: [
          {
            policyId: 5,
            target: 'personal_akten',
            error: 'Datensatz 4711 Herr Schmidt',
            finishedAt: null,
          },
        ],
      },
      auditWriteFailures: 0,
      nachweisLuecken: 0,
      offsite: {
        kind: 'da',
        ok: false,
        at: '2026-11-22T03:02:43Z',
        detail: '/data/backups',
        werte: null,
      },
      abfragen: {
        gestoert: [
          {
            workflowId: 9,
            name: 'Abmahnung Müller',
            art: 'abruf',
            fehlerInFolge: 3,
            letzterErfolg: null,
          },
        ],
      },
    } as Quellen['ops'],
    schwellen: { diskAlertPercent: 85, backupAlertHours: 50 },
    check: {
      ampel: 'rot',
      offenMuss: 1,
      offen: 2,
      geprueftAm: '2026-11-24T10:00:00Z',
      ergebnisse: [
        {
          key: 'systemUpdates',
          thema: 'updates',
          schwere: 'sollte',
          status: 'todo',
          grund: 'sicherheit',
          detail: 'Ubuntu 24.04.5 LTS',
          werte: { updates: 5, sicherheit: 4, neustart: false, autoupdates: true },
        },
        {
          key: 'connectorGueltig',
          thema: 'betrieb',
          schwere: 'muss',
          status: 'todo',
          // A reason that is not a key drops out — it would be free text.
          grund: 'Connector Lohnbuchhaltung (Personal)',
          detail: 'Connector Lohnbuchhaltung (Personal)',
          href: '/admin-global/connectors',
        },
      ],
    },
    fehler: [
      {
        source: 'client',
        code: null,
        route: '/dach/zeitkonten',
        kopf: 'unhandledrejection',
        modul: false,
        anzahl: 14,
      },
      {
        source: 'client',
        code: null,
        route: '/dach/zeitkonten',
        kopf: 'window.onerror',
        modul: false,
        anzahl: 6,
      },
      {
        source: 'client',
        code: null,
        route: '/wissen/tag',
        kopf: 'Element-Fehlergrenze',
        modul: true,
        anzahl: 1,
      },
      {
        source: 'server',
        code: 'INTERNAL_ERROR',
        route: '/api/admin/apps/447/records/shift-dates',
        kopf: 'permission denied for schema arch',
        modul: false,
        anzahl: 4,
      },
    ],
    apps: 9,
    konten: 12,
    sitzungen: 3,
    ki: {
      timezone: 'Europe/Berlin',
      currency: 'EUR',
      missingRates: [],
      days: 30,
      total: bucket('all', 'all', 30),
      byApp: [bucket('459', 'Architekturbüro Hofmann & Partner')],
      byBearer: [bucket('meister', 'meister')],
      byKind: [bucket('builder', 'builder')],
      byModel: [bucket('@anthropic-api/claude-sonnet-5-5', '@anthropic-api/claude-sonnet-5-5')],
      bySource: [],
      bySourceDetail: [],
      core: { kind: 'no-core' },
      daily: [],
      writeFailures: 0,
    } as unknown as Quellen['ki'],
    ...teil,
  };
}

/** All string schemas with their path — for the search for free text fields. */
function zeichenketten(schema: z.ZodTypeAny, pfad: string, aus: [string, z.ZodTypeAny][]): void {
  const def = schema._def as { typeName: string };
  switch (def.typeName) {
    case 'ZodString':
      aus.push([pfad, schema]);
      return;
    case 'ZodObject':
      for (const [k, v] of Object.entries((schema as z.AnyZodObject).shape)) {
        zeichenketten(v as z.ZodTypeAny, `${pfad}.${k}`, aus);
      }
      return;
    case 'ZodArray':
      zeichenketten((schema as z.ZodArray<z.ZodTypeAny>).element, `${pfad}[]`, aus);
      return;
    case 'ZodOptional':
    case 'ZodNullable':
      zeichenketten((schema as z.ZodOptional<z.ZodTypeAny>).unwrap(), pfad, aus);
      return;
    case 'ZodRecord':
      zeichenketten((schema as z.ZodRecord).keySchema, `${pfad}{key}`, aus);
      zeichenketten((schema as z.ZodRecord).valueSchema, `${pfad}{value}`, aus);
      return;
    case 'ZodUnion':
      for (const o of (schema as z.ZodUnion<[z.ZodTypeAny, ...z.ZodTypeAny[]]>).options) {
        zeichenketten(o, pfad, aus);
      }
      return;
    default:
      return;
  }
}

describe('statusbericht contract (ADR 0513)', () => {
  it('has no free text field: every string is bounded by a pattern, a time format or a uuid', () => {
    const gefunden: [string, z.ZodTypeAny][] = [];
    zeichenketten(statusberichtSchema, 'bericht', gefunden);
    expect(gefunden.length).toBeGreaterThan(5);
    const frei = gefunden
      .filter(([, s]) => {
        const checks = (s._def as { checks: { kind: string }[] }).checks;
        return !checks.some((c) => ['regex', 'datetime', 'uuid'].includes(c.kind));
      })
      .map(([p]) => p);
    expect(frei).toEqual([]);
  });

  it('rejects unknown fields instead of carrying them along', () => {
    const bericht = baueStatusbericht(quellen());
    expect(statusberichtSchema.safeParse({ ...bericht, zusatz: 1 }).success).toBe(false);
    expect(
      statusberichtSchema.safeParse({
        ...bericht,
        pruefungen: [{ ...bericht.pruefungen[0], detail: 'Ubuntu' }],
      }).success
    ).toBe(false);
  });

  it('lets none of the free-text traps through', () => {
    const bericht = baueStatusbericht(quellen());
    expect(statusberichtSchema.parse(bericht)).toEqual(bericht);
    const text = JSON.stringify(bericht);
    for (const falle of FALLEN) expect(text, falle).not.toContain(falle);
  });

  it('keeps what a caretaker needs as numbers and keys', () => {
    const b: Statusbericht = baueStatusbericht(quellen());
    expect(b.format).toBe(STATUSBERICHT_FORMAT);
    expect(b).toMatchObject({ status: 'CRITICAL', statusCode: 2 });
    expect(b.version).toEqual({
      software: '0e6195b2',
      migration: 292,
      migrationenAusstehend: null,
    });
    expect(b.pruefungen[0]).toEqual({
      key: 'systemUpdates',
      thema: 'updates',
      schwere: 'sollte',
      status: 'todo',
      grund: 'sicherheit',
      werte: { updates: 5, sicherheit: 4, neustart: false, autoupdates: true },
    });
    expect(b.pruefungen[1]).not.toHaveProperty('grund');
    expect(b.ressourcen.sicherungLokal).toEqual({
      eingerichtet: true,
      letzteAm: '2026-11-24T02:00:00.000Z',
      alterStunden: 8,
    });
    expect(b.ressourcen.sicherungExtern).toEqual({
      gemeldet: true,
      ok: false,
      letzteAm: '2026-11-22T03:02:43.000Z',
    });
    expect(b.laeufe24h).toMatchObject({
      eingangskanaeleGestaut: 1,
      abfragenGestoert: 1,
      loeschregelnGescheitert: 1,
    });
    expect(b.alarme).toEqual(expect.arrayContaining(['intake:3', 'retention:5', 'backup-extern']));
    expect(b.fehler24h).toEqual([
      { quelle: 'client', art: 'unbehandelt', bereich: 'seite', anzahl: 14 },
      { quelle: 'client', art: 'fensterFehler', bereich: 'seite', anzahl: 6 },
      { quelle: 'server', art: 'INTERNAL_ERROR', bereich: 'admin-api', anzahl: 4 },
      { quelle: 'client', art: 'modulLaden', bereich: 'seite', anzahl: 1 },
    ]);
    expect(b.nutzung).toEqual({ apps: 9, konten: '6-20', sitzungen: 3 });
    expect(b.ki.jeModell?.[0]).toMatchObject({ modell: '@anthropic-api/claude-sonnet-5-5' });
    expect(b.ki.jeArt?.[0]).toMatchObject({ art: 'builder' });
    expect(b.ki.gesamt).toEqual({
      aufrufe: 30,
      eingabeTokens: 1000,
      ausgabeTokens: 100,
      kosten: 1.23,
    });
  });

  it('coarsens a small instance: AI usage only in total (Spike V6)', () => {
    const b = baueStatusbericht(quellen({ konten: 3 }));
    expect(b.nutzung.konten).toBe('2-5');
    expect(b.ki.jeModell).toBeNull();
    expect(b.ki.jeArt).toBeNull();
    expect(b.ki.gesamt.aufrufe).toBe(30);
  });

  it('is UNKNOWN without a check and empty instead of broken without AI usage', () => {
    const b = baueStatusbericht(quellen({ check: null, ki: null }));
    expect(b).toMatchObject({ status: 'UNKNOWN', statusCode: 3, pruefungen: [] });
    expect(b.ki.gesamt.kosten).toBeNull();
    expect(statusberichtSchema.safeParse(b).success).toBe(true);
  });

  it('reports costs as unknown when an exchange rate is missing (ADR 0182)', () => {
    const q = quellen();
    const ki = q.ki as NonNullable<Quellen['ki']>;
    ki.total.converted = { currency: 'EUR', amount: 1, missing: [{ currency: 'USD', amount: 2 }] };
    expect(baueStatusbericht(q).ki.gesamt.kosten).toBeNull();
  });
});

describe('statusbericht helpers', () => {
  it('names browser errors by their source, server errors by their code', () => {
    expect(fehlerArt({ source: 'client', code: null, kopf: 'window.onerror', modul: false })).toBe(
      'fensterFehler'
    );
    expect(
      fehlerArt({ source: 'client', code: null, kopf: 'React-Fehlergrenze (App)', modul: false })
    ).toBe('appFehlergrenze');
    expect(fehlerArt({ source: 'client', code: null, kopf: 'irgendwas', modul: false })).toBe(
      'sonstige'
    );
    expect(fehlerArt({ source: 'client', code: null, kopf: 'window.onerror', modul: true })).toBe(
      'modulLaden'
    );
    expect(fehlerArt({ source: 'server', code: null, kopf: 'x', modul: false })).toBe('ohneCode');
    expect(fehlerArt({ source: 'server', code: 'bad code!', kopf: 'x', modul: false })).toBe(
      'ohneCode'
    );
  });

  it('keeps the kind of a route, never the path', () => {
    expect(fehlerBereich('/api/admin/apps/1')).toBe('admin-api');
    expect(fehlerBereich('/api/apps/1/pages')).toBe('api');
    expect(fehlerBereich('/mcp')).toBe('mcp');
    expect(fehlerBereich('/dach/zeitkonten')).toBe('seite');
    expect(fehlerBereich(null)).toBe('sonst');
  });

  it('puts every count of accounts into a step', () => {
    expect([0, 1, 2, 5, 6, 20, 21, 50, 51, 200, 201].map(kontenStufe)).toEqual([
      '0',
      '1',
      '2-5',
      '2-5',
      '6-20',
      '6-20',
      '21-50',
      '21-50',
      '51-200',
      '51-200',
      '>200',
    ]);
    expect(KONTEN_STUFEN).toContain(kontenStufe(7));
  });

  it('maps the traffic light to the monitoring-plugin status', () => {
    const stand = (ampel: 'gruen' | 'gelb' | 'rot') => ({
      ampel,
      ergebnisse: [],
      offenMuss: 0,
      offen: 0,
      geprueftAm: '',
    });
    expect(pluginStatusVon(stand('gruen'))).toBe('OK');
    expect(pluginStatusVon(stand('gelb'))).toBe('WARNING');
    expect(pluginStatusVon(stand('rot'))).toBe('CRITICAL');
    expect(pluginStatusVon(null)).toBe('UNKNOWN');
  });
});

describe('GET /api/admin/operations/statusbericht', () => {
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

  it('returns the report to an admin', async () => {
    const bericht = baueStatusbericht(quellen());
    erzeugeMock.mockResolvedValueOnce(bericht);
    const res = await request(app)
      .get('/api/admin/operations/statusbericht')
      .set('Authorization', token(true));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(bericht);
  });

  it('is closed to everyone else', async () => {
    const res = await request(app)
      .get('/api/admin/operations/statusbericht')
      .set('Authorization', token(false));
    expect(res.status).toBe(403);
    expect(erzeugeMock).not.toHaveBeenCalledTimes(2);
  });
});
