import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * A version from `versions/from-bundle` is **foreign** (ADR 0444 § 11, final round R1): restoring it
 * follows the rules of an import — `readConfirmed` removed, connector with operations
 * or internal network inactive, references checked. Before, `from-bundle` stored a foreign bundle unchecked,
 * and the subsequent `restore` ran like an own state: every page view then sent the author's
 * “confirmed” POST. The decision is made on the origin of the version (also for versions from
 * before the rule), not on cleaning up at storage time alone.
 */

const poolQuery = vi.fn();
const clientQuery = vi.fn();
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
vi.mock('../services/records/ddl.js', async (orig) => ({
  ...(await orig<typeof import('../services/records/ddl.js')>()),
  applyCollectionSchemas: vi.fn(async () => ({})),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { restoreAppVersion, herkunftVon, FREMD_BESCHREIBUNG_ALT } =
  await import('../services/app-versioning.js');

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

const SUCHE = {
  key: 'suche',
  label: 'Suche',
  effect: 'read',
  method: 'POST',
  path: '/suche',
  readConfirmed: true,
  params: [],
};
const BUENDEL = {
  morfiraExport: 1,
  application: { slug: 'abn', name: 'Abnahme' },
  pages: [
    {
      slug: 'start',
      meta: { title: 'Start' },
      elements: [
        {
          element_type: 'table',
          ref_name: 'treffer',
          config: {},
          data_source: { type: 'api', _httpConnectorName: 'dienst', operation: 'suche' },
        },
      ],
    },
  ],
  httpConnectors: [
    {
      name: 'dienst',
      is_active: true,
      config: {
        baseUrl: 'https://api.example.org',
        allowPrivateHosts: ['10.0.0.5'],
        operations: [SUCHE],
      },
    },
  ],
};

let gespeicherteFassung: { snapshot: unknown; description: string | null } | null = null;
let connector: { config: Record<string, unknown>; aktiv: unknown } | null = null;
beforeEach(() => {
  gespeicherteFassung = null;
  connector = null;
  poolQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
    const s = String(sql);
    if (s.includes('COALESCE(MAX(version), 0) + 1')) return { rows: [{ n: 7 }], rowCount: 1 };
    if (s.includes('INSERT INTO app.application_version')) {
      gespeicherteFassung = {
        snapshot: JSON.parse(String(values[4])),
        description: values[3] as string,
      };
      return {
        rows: [{ id: 70, version: 7, title: 't', description: values[3], created_by: 'admin' }],
        rowCount: 1,
      };
    }
    if (s.includes('SELECT version, snapshot, description FROM app.application_version'))
      return { rows: [{ version: 7, ...gespeicherteFassung }], rowCount: 1 };
    if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  const angelegt: Array<Record<string, unknown>> = [];
  clientQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
    const s = String(sql);
    if (s.includes('INSERT INTO app.application_http_connector (')) {
      connector = { config: JSON.parse(String(values[2])), aktiv: values[4] };
      return { rows: [{ id: 21 }], rowCount: 1 };
    }
    if (s.includes('INSERT INTO app.application_page_element')) {
      angelegt.push({
        id: 600,
        element_type: values[2],
        ref_name: values[3],
        config: JSON.parse(String(values[4])),
        data_source: values[5] ? JSON.parse(String(values[5])) : null,
        seite: 'start',
      });
      return { rows: [{ id: 600 }], rowCount: 1 };
    }
    if (/FROM app\.application_page_element e\s+LEFT JOIN app\.application_page p/.test(s))
      return { rows: angelegt, rowCount: angelegt.length };
    if (/FROM app\.application_http_connector WHERE id = ANY/.test(s))
      return {
        rows: [
          {
            id: 21,
            app_id: 7,
            name: 'dienst',
            config: connector?.config,
            is_active: connector?.aktiv,
          },
        ],
        rowCount: 1,
      };
    if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
      return { rows: [{ id: 99 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

const ablegen = (body: object, origin = '') =>
  request(app)
    .post(`/api/admin/apps/7/versions/from-bundle?title=Fremd${origin}`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send(body);

describe('from-bundle → restore', () => {
  it('fremd: Bestätigung gestrichen, Connector inaktiv (Operationen, Hausnetz), Quelle angenommen', async () => {
    expect((await ablegen(BUENDEL)).status).toBe(201);
    const r = await restoreAppVersion(7, 70, 'admin');
    expect(r.herkunft).toBe('fremd');
    const op = (connector!.config['operations'] as Array<Record<string, unknown>>)[0]!;
    expect(op).not.toHaveProperty('readConfirmed');
    expect(connector!.aktiv).toBe(false);
    expect(r.deactivated).toEqual([
      { kind: 'http_connector', name: 'dienst', reasons: ['private_hosts', 'operations'] },
    ]);
  });

  it('eine Fassung von vor der Regel (nur die feste Beschreibung) gilt ebenso als fremd', async () => {
    gespeicherteFassung = { snapshot: BUENDEL, description: FREMD_BESCHREIBUNG_ALT };
    const r = await restoreAppVersion(7, 70, 'admin');
    expect(r.herkunft).toBe('fremd');
    expect(connector!.aktiv).toBe(false);
  });

  it('eigen (Sicherung, Checkpoint): kommt zurück, wie es war', async () => {
    gespeicherteFassung = { snapshot: BUENDEL, description: 'Sicherung vor dem Umbau' };
    const r = await restoreAppVersion(7, 70, 'admin');
    expect(r.herkunft).toBe('eigen');
    expect(connector!.aktiv).toBe(true);
    expect(
      (connector!.config['operations'] as Array<Record<string, unknown>>)[0]!['readConfirmed']
    ).toBe(true);
  });

  it('Auslieferung der Betriebsskripte (`origin=factory`): geprüft und ohne Bestätigung, aber nicht abgeschaltet', async () => {
    expect((await ablegen(BUENDEL, '&origin=factory')).status).toBe(201);
    const r = await restoreAppVersion(7, 70, 'admin');
    expect(r.herkunft).toBe('werk');
    expect(connector!.aktiv).toBe(true);
    expect(
      (connector!.config['operations'] as Array<Record<string, unknown>>)[0]
    ).not.toHaveProperty('readConfirmed');
  });

  it('ein Bündel, das der Import ablehnte, wird gar nicht erst abgelegt (Abnahme M-a)', async () => {
    const boese = structuredClone(BUENDEL) as typeof BUENDEL & {
      httpConnectors: Array<{ config: Record<string, unknown> }>;
    };
    boese.httpConnectors[0]!.config['defaultHeaders'] = { 'X-HTTP-Method-Override': 'DELETE' };
    const res = await ablegen(boese);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IMPORT_FAILED');
    expect(res.body.details.connectorFehler).toMatchObject({
      connector: 'dienst',
      path: ['defaultHeaders', 'X-HTTP-Method-Override'],
    });
    expect(gespeicherteFassung).toBeNull();
  });

  it('Schlussrunde K1: alle ungültigen Connectoren auf einmal, nicht nur der erste', async () => {
    const boese = structuredClone(BUENDEL) as unknown as {
      httpConnectors: Array<{ name: string; config: Record<string, unknown> }>;
    };
    boese.httpConnectors[0]!.config['defaultHeaders'] = { 'X-HTTP-Method': 'DELETE' };
    boese.httpConnectors.push({
      name: 'zweiter',
      config: { baseUrl: 'https://y.example.org', defaultHeaders: { 'X-Method-Override': 'PUT' } },
    });
    const res = await ablegen(boese);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/"dienst".*; HTTP connector "zweiter"/);
    expect(res.body.details.connectorFehlerAlle).toHaveLength(2);
  });

  it('herkunftVon: Angabe im Snapshot, sonst die alte feste Beschreibung, sonst eigen', () => {
    expect(herkunftVon({ _herkunft: 'werk' }, null)).toBe('werk');
    expect(herkunftVon({}, FREMD_BESCHREIBUNG_ALT)).toBe('fremd');
    expect(herkunftVon({ _herkunft: 'eigen?' }, 'x')).toBe('eigen');
  });
});
