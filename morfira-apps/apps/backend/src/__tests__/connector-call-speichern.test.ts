import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { AppBundle } from '@morfira/zod-schemas';

import { J2_VORGANG_LESEN, J3_VORGANG_ANLEGEN } from './helpers/spike-operationen.js';

/**
 * Whoever points to an operation points to something that exists (ADR 0440): saving an action or
 * a workflow, importing a bundle and removing an operation from the connector check
 * the references of the `connector_call` steps — with the same linter as the "Probleme" (problems) panel.
 */

const clientQuery = vi.fn();
const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: vi.fn(async () => ({ query: clientQuery, release: vi.fn() })),
    on: vi.fn(),
  },
  ddlPool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  grantOwnerRole: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { importApp } = await import('../services/app-transfer.js');
const { actionConnectorsToNames, actionConnectorsToIds } =
  await import('../services/app-transfer.js');
const { connectorCallProblems } = await import('../services/http-connectors/operation-refs.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: true,
} as never);

const JIRA_BASIS = {
  id: 11,
  app_id: 7 as number | null,
  name: 'jira',
  is_active: true,
  // A public address as a literal — the test run would otherwise resolve a name.
  config: { baseUrl: 'https://93.184.216.34', operations: [J2_VORGANG_LESEN, J3_VORGANG_ANLEGEN] },
};
let JIRA = { ...JIRA_BASIS };
/** Releases of instance-wide connectors: `app_id:connector`. */
let freigaben: Array<{ app_id: number; id: number }> = [];

/** The faked database: a connector `jira` (app 7) and existing data for the usage search. */
let bestand: Array<{ name: string; config: unknown; is_active?: boolean }> = [];
let gespeicherteAktion: unknown = null;
function db(sql: string): { rows: unknown[]; rowCount: number } {
  if (/SELECT id, app_id, name, is_active FROM app\.application_http_connector/.test(sql))
    return { rows: [JIRA], rowCount: 1 };
  if (
    /SELECT id, app_id, name, config, is_active FROM app\.application_http_connector\s+WHERE id = \$1/.test(
      sql
    )
  )
    return { rows: [JIRA], rowCount: 1 };
  if (/FROM app\.application_http_connector WHERE id = ANY/.test(sql))
    return { rows: [JIRA], rowCount: 1 };
  if (/FROM app\.application_connector_grant/.test(sql))
    return { rows: freigaben, rowCount: freigaben.length };
  if (/SELECT app_id, name, config FROM app\.application_http_connector WHERE id = \$1/.test(sql))
    return { rows: [{ app_id: JIRA.app_id, name: JIRA.name, config: JIRA.config }], rowCount: 1 };
  if (/FROM app\.application_action x\s+JOIN app\.application a/.test(sql))
    return {
      rows: bestand.map((b) => ({ is_active: true, app: 'Tickets', app_id: 7, ...b })),
      rowCount: bestand.length,
    };
  if (/SELECT app_id, config FROM app\.application_action WHERE id = \$1/.test(sql))
    return { rows: [{ app_id: 7, config: gespeicherteAktion }], rowCount: 1 };
  if (/SELECT updated_at FROM app\.application_action/.test(sql))
    return { rows: [{ updated_at: new Date('2026-11-12T10:00:00Z') }], rowCount: 1 };
  if (/UPDATE app\.application_action SET/.test(sql))
    return { rows: [{ id: 5, name: 'x', config: {}, is_active: true }], rowCount: 1 };
  if (/UPDATE app\.application_http_connector/.test(sql))
    return { rows: [{ id: 11, name: 'jira', config: {}, is_active: true }], rowCount: 1 };
  if (/INSERT INTO app\.application_action/.test(sql))
    return { rows: [{ id: 5, name: 'x', config: {}, is_active: true }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}

beforeEach(() => {
  bestand = [];
  JIRA = { ...JIRA_BASIS };
  freigaben = [];
  gespeicherteAktion = null;
  poolQuery.mockReset().mockImplementation(async (sql: string) => db(String(sql)));
  clientQuery.mockReset().mockImplementation(async (sql: string) => db(String(sql)));
});

const schritt = (extra: Record<string, unknown>) => ({
  nodes: [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
    {
      type: 'connector_call',
      id: 'n1',
      name: 'Ticket lesen',
      position: { x: 0, y: 100 },
      httpConnectorId: 11,
      ...extra,
    },
  ],
  edges: [{ id: 'e', source: 'start', target: 'n1', sourceHandle: 'out' }],
});

describe('Speichern einer Aktion', () => {
  it('eine fehlende Operation wird abgelehnt — mit Schritt, Connector und Operation', async () => {
    const res = await request(app)
      .post('/api/admin/apps/7/actions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'a', config: schritt({ operation: 'gibts_nicht' }) });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(
      'Step "Ticket lesen": connector "jira" has no operation "gibts_nicht"'
    );
  });

  it('ein Pflicht-Parameter ohne Wert wird abgelehnt', async () => {
    const res = await request(app)
      .post('/api/admin/apps/7/actions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'a', config: schritt({ operation: 'vorgang_lesen', params: {} }) });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/needs a value for "schluessel"/);
  });

  it('ein vollständiger Schritt wird gespeichert', async () => {
    const res = await request(app)
      .post('/api/admin/apps/7/actions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'a',
        config: schritt({ operation: 'vorgang_lesen', params: { schluessel: '${params.k}' } }),
      });
    expect(res.status).toBe(201);
  });

  it('ein Connector einer fremden App ist für diese App keiner', async () => {
    const p = await connectorCallProblems(
      schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1' } }),
      () => 8
    );
    expect(p.map((x) => x.messageKey)).toEqual(['problems.connectorCallUnknownConnector']);
  });
});

describe('Speichern eines Workflows', () => {
  it('ohne Ziel-App sieht der Schritt nur instanzweite Connectoren', async () => {
    const res = await request(app)
      .post('/api/admin/workflows')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'w',
        triggerType: 'manual',
        config: schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1' } }),
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/connector 11 does not exist for this app/);
  });
});

describe('Operation am Connector entfernen', () => {
  it('eine noch genutzte Operation: 409 mit Fundstellen', async () => {
    bestand = [
      { name: 'Ticket holen', config: schritt({ operation: 'vorgang_lesen', params: {} }) },
    ];
    const res = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: { baseUrl: 'https://jira.example', operations: [J3_VORGANG_ANLEGEN] } });
    expect(res.status).toBe(409);
    // Own code instead of CONFLICT — the interface would otherwise show "gleichzeitig geändert" (changed concurrently).
    expect(res.body.code).toBe('OPERATION_IN_USE');
    expect(res.body.details.operationUsages).toEqual([
      expect.objectContaining({
        art: 'action',
        name: 'Ticket holen',
        active: true,
        operation: 'vorgang_lesen',
        problem: 'problems.connectorCallMissingOperation',
      }),
    ]);
  });

  it('M4: ein umbenannter Parameter, den ein Schritt setzt — 409, auch bei ausgeschalteter Aktion', async () => {
    bestand = [
      {
        name: 'Ticket holen (aus)',
        is_active: false,
        config: schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1' } }),
      },
    ];
    const umbenannt = {
      ...J2_VORGANG_LESEN,
      path: '/rest/api/3/issue/{vorgang}',
      params: [{ key: 'vorgang', in: 'path', type: 'text', required: true }],
    };
    const res = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        config: { baseUrl: 'https://jira.example', operations: [umbenannt, J3_VORGANG_ANLEGEN] },
      });
    expect(res.status).toBe(409);
    const funde = res.body.details.operationUsages as Array<Record<string, unknown>>;
    // The search covers all — not only switched-on ones (switching off and on would otherwise bypass it).
    const suche = [...poolQuery.mock.calls, ...clientQuery.mock.calls]
      .map((c) => String(c[0]))
      .filter((s) => /FROM app\.(application_action x|workflow)\b[\s\S]*LIKE ANY/.test(s));
    // Actions, workflow steps and query triggers of the workflows (ADR 0445).
    expect(suche).toHaveLength(3);
    for (const s of suche) expect(s).not.toMatch(/is_active\s*=\s*true/);
    expect(funde.map((f) => [f['problem'], f['param'], f['active']])).toEqual([
      ['problems.connectorCallMissingParam', 'vorgang', false],
      ['problems.connectorCallUnknownParam', 'schluessel', false],
    ]);
  });

  it('M4: ein neuer Pflicht-Parameter ohne Vorgabe — 409; mit Vorgabe darf er kommen', async () => {
    bestand = [
      {
        name: 'Ticket holen',
        config: schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1' } }),
      },
    ];
    const mit = (extra: object) => ({
      ...J2_VORGANG_LESEN,
      params: [
        ...(J2_VORGANG_LESEN.params ?? []),
        { key: 'neu', in: 'query', required: true, ...extra },
      ],
    });
    const nein = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        config: { baseUrl: 'https://jira.example', operations: [mit({}), J3_VORGANG_ANLEGEN] },
      });
    expect(nein.status).toBe(409);
    const ja = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        config: {
          baseUrl: 'https://jira.example',
          operations: [mit({ default: 'x' }), J3_VORGANG_ANLEGEN],
        },
      });
    expect(ja.status).toBe(200);
  });

  it('ein Befund, den es schon vorher gab, hält das Speichern des Connectors nicht auf', async () => {
    bestand = [{ name: 'schon kaputt', config: schritt({ operation: 'gibts_nicht' }) }];
    const res = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: { baseUrl: 'https://jira.example', operations: [J2_VORGANG_LESEN] } });
    expect(res.status).toBe(200);
  });

  it('eine ungenutzte Operation darf gehen', async () => {
    bestand = [
      { name: 'Ticket holen', config: schritt({ operation: 'vorgang_lesen', params: {} }) },
    ];
    const res = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: { baseUrl: 'https://jira.example', operations: [J2_VORGANG_LESEN] } });
    expect(res.status).toBe(200);
  });
});

describe('Bündel: Verweis per Name, Prüfung am Ziel', () => {
  it('der Transfer übersetzt die Kennung in den Namen und zurück, die Operation reist als Schlüssel', () => {
    const cfg = schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1' } });
    const raus = actionConnectorsToNames(
      cfg,
      () => undefined,
      (id) => (id === 11 ? 'jira' : undefined)
    );
    const node = (raus['nodes'] as Array<Record<string, unknown>>)[1]!;
    expect(node['_httpConnectorName']).toBe('jira');
    expect(node['httpConnectorId']).toBeUndefined();
    expect(node['operation']).toBe('vorgang_lesen');
    const rein = actionConnectorsToIds(
      raus,
      () => undefined,
      (n) => (n === 'jira' ? 42 : undefined)
    );
    expect((rein['nodes'] as Array<Record<string, unknown>>)[1]!['httpConnectorId']).toBe(42);
  });

  const buendel = (operation: string, ops: unknown[] = [J2_VORGANG_LESEN]) =>
    ({
      morfiraExport: 1,
      application: { slug: 'tickets', name: 'Tickets' },
      httpConnectors: [
        { name: 'jira', config: { baseUrl: 'https://jira.example', operations: ops } },
      ],
      actions: [
        {
          name: 'lesen',
          config: {
            steps: [
              {
                type: 'connector_call',
                _httpConnectorName: 'jira',
                operation,
                params: { schluessel: 'A-1' },
              },
            ],
          },
        },
      ],
      pages: [{ slug: 'start', meta: { title: 'Start' }, elements: [] }],
    }) as unknown as AppBundle;

  /** The import creates the connector; the check then reads it via the ID. */
  function importDb() {
    let angelegt: unknown = null;
    clientQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
      const s = String(sql);
      if (s.includes('INSERT INTO app.application_http_connector')) {
        angelegt = JSON.parse(String(values[2]));
        return { rows: [{ id: 21 }], rowCount: 1 };
      }
      if (/FROM app\.application_http_connector WHERE id = ANY/.test(s))
        return { rows: [{ id: 21, app_id: 7, name: 'jira', config: angelegt }], rowCount: 1 };
      if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
      if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
        return { rows: [{ id: 7 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  }

  it('mit vorhandener Operation gelingt der Import', async () => {
    importDb();
    await expect(importApp(buendel('vorgang_lesen'), { username: 'admin' })).resolves.toBeDefined();
  });

  it('fehlt die Operation am Ziel, scheitert der Import mit der Fundstelle', async () => {
    importDb();
    await expect(
      importApp(buendel('vorgang_anlegen'), { username: 'admin' })
    ).rejects.toMatchObject({
      code: 'IMPORT_FAILED',
      message: expect.stringMatching(/connector "jira" has no operation "vorgang_anlegen"/),
    });
  });

  it('eine ungültige Operation im Bündel kommt nicht an', async () => {
    importDb();
    const kaputt = { ...J2_VORGANG_LESEN, path: 'https://fremd.example/x' };
    await expect(
      importApp(buendel('vorgang_lesen', [kaputt]), { username: 'admin' })
    ).rejects.toMatchObject({
      code: 'IMPORT_FAILED',
      message: expect.stringMatching(/invalid operation/),
    });
  });
});

describe('Korrekturrunde: Verweise (Review M4, K6)', () => {
  it('ein unbekannter oder fester Parameter im Schritt ist beim Speichern ein Fehler', async () => {
    const unbekannt = await request(app)
      .post('/api/admin/apps/7/actions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'a',
        config: schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1', titel: 'x' } }),
      });
    expect(unbekannt.status).toBe(400);
    expect(unbekannt.body.message).toMatch(/has no parameter "titel"/);
  });

  it('Einschalten prüft die Verweise — Aus- und Wiedereinschalten umgeht nichts', async () => {
    gespeicherteAktion = schritt({ operation: 'gibts_nicht' });
    const res = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: true });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/has no operation "gibts_nicht"/);
    const aus = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(aus.status).toBe(200);
  });

  it('ein ausgeschalteter Connector ist ein benannter Befund (Warnung), kein unbekannter', async () => {
    JIRA = { ...JIRA_BASIS, is_active: false };
    const p = await connectorCallProblems(
      schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1' } }),
      () => 7
    );
    expect(p.map((x) => `${x.severity}:${x.messageKey}`)).toEqual([
      'warning:problems.connectorCallInactive',
    ]);
  });

  it('ein instanzweiter Connector zählt nur mit Freigabe für die App — wie beim Laden', async () => {
    JIRA = { ...JIRA_BASIS, app_id: null };
    const cfg = schritt({ operation: 'vorgang_lesen', params: { schluessel: 'A-1' } });
    expect((await connectorCallProblems(cfg, () => 7)).map((x) => x.messageKey)).toEqual([
      'problems.connectorCallUnknownConnector',
    ]);
    freigaben = [{ app_id: 7, id: 11 }];
    expect(await connectorCallProblems(cfg, () => 7)).toEqual([]);
    // Without an app (workflow without a target app) no release boundary applies.
    freigaben = [];
    expect(await connectorCallProblems(cfg, () => null)).toEqual([]);
  });
});

describe('Probelauf der Verwaltung (Review M1)', () => {
  const suche = {
    key: 'suchen',
    label: 'Suchen',
    effect: 'read',
    method: 'POST',
    path: '/rest/api/3/search/jql',
    params: [],
  };
  const audits = () =>
    poolQuery.mock.calls.filter((c) => String(c[0]).includes('INSERT INTO app.audit_log'));

  it('ein lesendes POST sendet ohne Bestätigung nicht — und steht nicht im Audit', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(app)
      .post('/api/admin/http-connectors/11/operation-test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ operation: suche });
    vi.unstubAllGlobals();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ ok: true, sent: false, reason: 'needsConfirm' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(audits()).toHaveLength(0);
  });

  it('bestätigt sendet es — und der Versand steht im Admin-Audit', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('{"issues":[]}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    const res = await request(app)
      .post('/api/admin/http-connectors/11/operation-test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ operation: suche, confirmSend: true });
    vi.unstubAllGlobals();
    expect(res.body.data, JSON.stringify(res.body.data)).toMatchObject({
      ok: true,
      sent: true,
      status: 200,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(audits())).toContain('probe_send');
  });

  it('eine Operation mit DELETE und effect read lässt das Schema gar nicht erst zu', async () => {
    const res = await request(app)
      .post('/api/admin/http-connectors/11/operation-test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ operation: { ...suche, method: 'DELETE' }, confirmSend: true });
    expect(res.status).toBe(400);
  });
});
