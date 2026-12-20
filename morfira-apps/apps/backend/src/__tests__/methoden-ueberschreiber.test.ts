import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Method overrides (ADR 0444, second round N2): **one** list, **one** helper, blocked everywhere
 * that headers or parameters of a request are declared — operation, default headers of the
 * connector, free `api` source (saving **and** runtime), `http_request` (new and changed
 * steps; existing data as a warning). Plus control and bidi characters in the path and in header values,
 * and the follow-up question when switching on: default headers with a value, sensitive ones first and always one by one.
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

const zs = await import('@morfira/zod-schemas');
const bs = await import('@morfira/builder-shared');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { buildApiRequest } = await import('../services/data-sources/sources/api-request.js');
const { assertKeineNeuenMethodenUeberschreiber } =
  await import('../services/http-connectors/operation-refs.js');
const { aktivierungsBefund } = await import('../services/http-connectors/aktivierung.js');
const { buildSystemContextTree } = await import('../services/context.js');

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

let gespeicherteAktion: unknown = null;
let connectorZeile: Record<string, unknown> | null = null;
function db(sql: string): { rows: unknown[]; rowCount: number } {
  if (
    connectorZeile &&
    /SELECT id, app_id, name, config, is_active FROM app\.application_http_connector/.test(sql)
  )
    return { rows: [connectorZeile], rowCount: 1 };
  if (/SELECT config FROM app\.application_action WHERE id = \$1/.test(sql))
    return { rows: [{ config: gespeicherteAktion }], rowCount: 1 };
  if (/SELECT app_id, config FROM app\.application_action WHERE id = \$1/.test(sql))
    return { rows: [{ app_id: 7, config: gespeicherteAktion }], rowCount: 1 };
  if (/SELECT updated_at FROM app\.application_action/.test(sql))
    return { rows: [{ updated_at: new Date('2026-11-13T10:00:00Z') }], rowCount: 1 };
  if (/UPDATE app\.application_action SET|INSERT INTO app\.application_action/.test(sql))
    return { rows: [{ id: 5, name: 'x', config: {}, is_active: true }], rowCount: 1 };
  if (/SELECT app_id, updated_at FROM app\.application_page WHERE id = \$1 FOR UPDATE/.test(sql))
    return { rows: [{ app_id: 7, updated_at: new Date('2026-11-13T10:00:00Z') }], rowCount: 1 };
  if (/UPDATE app\.application_page SET meta/.test(sql))
    return { rows: [{ updated_at: new Date('2026-11-13T10:01:00Z') }], rowCount: 1 };
  if (/INSERT INTO app\.application_page_element/.test(sql))
    return { rows: [{ id: 501 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}
beforeEach(() => {
  gespeicherteAktion = null;
  connectorZeile = null;
  poolQuery.mockReset().mockImplementation(async (sql: string) => db(String(sql)));
  clientQuery.mockReset().mockImplementation(async (sql: string) => db(String(sql)));
});

const UEBERSCHREIBER = ['X-HTTP-Method-Override', 'x-http-method', 'X-Method-Override'];

describe('eine Liste, ein Helfer', () => {
  it('erkennt alle drei Kopfzeilen und `_method` in Query, Körper (JSON und Formular)', () => {
    for (const h of UEBERSCHREIBER)
      expect(zs.methodenUeberschreiberIn({ headers: { [h]: 'DELETE' } })).toEqual([h]);
    expect(zs.methodenUeberschreiberIn({ query: { _method: 'DELETE' } })).toEqual(['_method']);
    expect(zs.methodenUeberschreiberIn({ body: { _METHOD: 'DELETE' } })).toEqual(['_METHOD']);
    expect(zs.methodenUeberschreiberIn({ body: '{"_method":"DELETE"}' })).toEqual(['_method']);
    expect(zs.methodenUeberschreiberIn({ body: 'a=1&_method=DELETE' })).toEqual(['_method']);
    expect(zs.methodenUeberschreiberIn({ headers: { Accept: 'x' }, query: { q: '1' } })).toEqual(
      []
    );
  });
});

describe('Stelle 1 und 2: Operation und Standard-Kopfzeilen des Connectors (Schema)', () => {
  const basis = { baseUrl: 'https://x.example.org', auth: { kind: 'none' } };
  it('der Connector lehnt jede Überschreiber-Kopfzeile ab', () => {
    for (const h of UEBERSCHREIBER) {
      const r = zs.httpConnectorConfigSchema.safeParse({
        ...basis,
        defaultHeaders: { [h]: 'DELETE' },
      });
      expect(r.success, h).toBe(false);
    }
    expect(
      zs.httpConnectorConfigSchema.safeParse({ ...basis, defaultHeaders: { Accept: 'a' } }).success
    ).toBe(true);
  });

  it('die Operation lehnt Kopfzeile und `_method` ab (bestand seit M1, hier mitgeführt)', () => {
    const op = { key: 'k', label: 'k', effect: 'read', method: 'GET', path: '/x', params: [] };
    for (const h of UEBERSCHREIBER)
      expect(
        zs.connectorOperationSchema.safeParse({ ...op, headers: { [h]: 'DELETE' } }).success
      ).toBe(false);
    expect(zs.connectorOperationSchema.safeParse({ ...op, query: { _method: 'x' } }).success).toBe(
      false
    );
  });

  it('Steuer- und Bidi-Zeichen in Pfad und Kopfzeilenwert werden abgelehnt; Feld-Pfade begrenzt', () => {
    const op = { key: 'k', label: 'k', effect: 'read', method: 'GET', path: '/x', params: [] };
    expect(zs.connectorOperationSchema.safeParse({ ...op, path: '/x/‮etirw/' }).success).toBe(
      false
    );
    expect(
      zs.connectorOperationSchema.safeParse({ ...op, headers: { 'X-A': 'ok‮' } }).success
    ).toBe(false);
    expect(
      zs.httpConnectorConfigSchema.safeParse({
        baseUrl: 'https://x.example.org',
        defaultHeaders: { 'X-A': 'ok\u0007' },
      }).success
    ).toBe(false);
    expect(
      zs.connectorOperationSchema.safeParse({ ...op, fields: ['a.b.c.d.e.f.g.h.i'] }).success
    ).toBe(false);
    expect(zs.connectorOperationSchema.safeParse({ ...op, fields: ['a..b'] }).success).toBe(false);
    expect(
      zs.connectorOperationSchema.safeParse({ ...op, fields: ['fields.status.name'] }).success
    ).toBe(true);
  });
});

describe('Stelle 3: freie `api`-Quelle — Laufzeit und Speichern', () => {
  const ctx = () => buildSystemContextTree({ appId: 7, username: 't', isAdmin: true });
  const quellen = [
    { headers: { 'X-HTTP-Method-Override': 'DELETE' } },
    { queryParams: { _method: 'DELETE' } },
    { body: { _method: 'DELETE' } },
    { endpoint: 'https://x.example.org/ding?_method=DELETE' },
  ];

  it('die Laufzeit sendet eine gespeicherte Quelle mit Überschreiber nicht', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const q of quellen) {
      const ds = { type: 'api', endpoint: 'https://x.example.org/ding', method: 'GET', ...q };
      await expect(buildApiRequest(ds, ctx(), true)).rejects.toThrow(/overrides the method/);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('Schlussrunde R2: kodiert (`%5Fmethod`) und erst durch einen Wert in der aufgelösten Adresse', async () => {
    // Static: the encoded spelling.
    expect(
      bs.ueberschreiberDerFreienQuelle({
        type: 'api',
        endpoint: 'https://x.example.org/x?%5Fmethod=DELETE',
      })
    ).toEqual(['_method']);
    // At runtime: the endpoint is resolved raw — a viewer value writes `_method` into it.
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const c = ctx();
    (c.params as Record<string, unknown>)['q'] = 'a&_method=DELETE';
    await expect(
      buildApiRequest(
        { type: 'api', endpoint: 'https://x.example.org/suche?q=${params.q}', method: 'POST' },
        c,
        false
      )
    ).rejects.toThrow(/resolved address carries "_method"/);
    (c.params as Record<string, unknown>)['q'] = 'a%26%5Fmethod%3DDELETE';
    // Encoded in the value it stays part of the value — not a parameter of its own, so it is allowed.
    await expect(
      buildApiRequest(
        { type: 'api', endpoint: 'https://x.example.org/suche?q=${params.q}', method: 'POST' },
        c,
        false
      )
    ).resolves.not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('der Linter: Überschreiber ist ein Fehler, POST ein Hinweis', () => {
    const befunde = (ds: Record<string, unknown>) =>
      bs
        .collectOperationSourceProblems(
          bs.findApiSources(ds).map((dataSource) => ({ name: 'liste', dataSource })),
          () => undefined
        )
        .map((p) => `${p.severity}:${p.messageKey}`);
    for (const q of quellen)
      expect(befunde({ type: 'api', endpoint: '/ding', ...q })).toEqual([
        'error:problems.freeSourceMethodOverride',
      ]);
    expect(befunde({ type: 'api', endpoint: '/ding', method: 'POST' })).toEqual([
      'warning:problems.freeSourcePost',
    ]);
    expect(befunde({ type: 'api', endpoint: '/ding', method: 'GET' })).toEqual([]);
  });

  it('der Seiten-PUT lehnt die Quelle mit Überschreiber ab; eine POST-Quelle speichert (nur Hinweis)', async () => {
    const seite = (data_source: Record<string, unknown>) => ({
      meta: { title: 'Start' },
      layout: { items: [] },
      elements: [
        {
          id: -1,
          element_type: 'table',
          ref_name: 'liste',
          config: {},
          data_source,
          sort_order: 0,
        },
      ],
    });
    const nein = await request(app)
      .put('/api/admin/pages/3')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(
        seite({
          type: 'api',
          endpoint: 'https://x.example.org/ding',
          headers: { 'X-HTTP-Method-Override': 'DELETE' },
        })
      );
    expect(nein.status).toBe(400);
    expect(nein.body.message).toMatch(/overrides the method/);
    const ja = await request(app)
      .put('/api/admin/pages/3')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(seite({ type: 'api', endpoint: 'https://x.example.org/ding', method: 'POST' }));
    expect(ja.status).toBe(200);
  });
});

describe('Stelle 4: `http_request` — neue und geänderte Schritte abgelehnt, Bestand als Warnung', () => {
  const aktion = (headers: Record<string, string>, url = 'https://x.example.org/ding') => ({
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      {
        type: 'http_request',
        id: 'n1',
        name: 'Ding holen',
        position: { x: 0, y: 100 },
        method: 'GET',
        url,
        headers,
      },
    ],
    edges: [{ id: 'e', source: 'start', target: 'n1', sourceHandle: 'out' }],
  });

  it('neu angelegt: abgelehnt — für jede der drei Kopfzeilen und `?_method=`', async () => {
    for (const h of UEBERSCHREIBER) {
      const res = await request(app)
        .post('/api/admin/apps/7/actions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'a', config: aktion({ [h]: 'DELETE' }) });
      expect(res.status, h).toBe(400);
      expect(res.body.message).toMatch(/"Ding holen".*overrides the method/);
    }
    const url = await request(app)
      .post('/api/admin/apps/7/actions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'a', config: aktion({}, 'https://x.example.org/ding?_method=DELETE') });
    expect(url.status).toBe(400);
  });

  it('unverändert gespeichert: erlaubt — auch mit anderer Knoten-Kennung; geändert: abgelehnt', async () => {
    gespeicherteAktion = aktion({ 'X-HTTP-Method-Override': 'DELETE' });
    const gleich = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: aktion({ 'X-HTTP-Method-Override': 'DELETE' }) });
    expect(gleich.status).toBe(200);
    const anders = await request(app)
      .put('/api/admin/actions/5')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: aktion({ 'X-HTTP-Method-Override': 'PUT' }) });
    expect(anders.status).toBe(400);
    // New identifier, same request (the assistant rebuilds the graph) — not a “new” step.
    const neuGebaut = aktion({ 'X-HTTP-Method-Override': 'DELETE' });
    neuGebaut.nodes[1]!.id = 'n7';
    expect(() =>
      assertKeineNeuenMethodenUeberschreiber(neuGebaut, gespeicherteAktion)
    ).not.toThrow();
  });

  it('das Panel zeigt den Bestand als Warnung — auch verschachtelt', () => {
    const verschachtelt = {
      nodes: [
        {
          type: 'for_each',
          id: 'f',
          steps: [{ type: 'http_request', id: 'i', url: '/x', headers: { 'X-HTTP-Method': 'X' } }],
        },
      ],
    };
    expect(
      bs.collectHttpRequestOverrideProblems(verschachtelt).map((p) => `${p.severity}:${p.targetId}`)
    ).toEqual(['warning:i']);
  });
});

describe('Rückfrage beim Einschalten (N2, N3, N4)', () => {
  const ziel = (config: Record<string, unknown>) => ({
    id: 1,
    name: 'x',
    secret_ref: null,
    config: { baseUrl: 'https://x.example.org', auth: { kind: 'none' }, ...config },
  });

  it('nennt die Standard-Kopfzeilen mit Wert — ein Geheimnis nur als Verweis', () => {
    const b = aktivierungsBefund(
      ziel({ defaultHeaders: { Accept: 'application/json', 'X-Key': '${secret:db:x_key}' } }),
      new Set(['x_key']),
      new Set()
    );
    expect(b.beschreibung).toContain(
      'Standard-Kopfzeilen bei jedem Abruf: Accept=application/json, X-Key=${secret:db:x_key}'
    );
  });

  it('Heikles steht immer einzeln und zuerst; nur lesende GET verschwinden hinter „weitere“', () => {
    const ops: Array<Record<string, unknown>> = Array.from({ length: 35 }, (_, i) => ({
      key: `l${i}`,
      effect: 'read',
      method: 'GET',
      path: `/l${i}`,
      params: [],
    }));
    ops.push({ key: 'alles_loeschen', effect: 'delete', method: 'DELETE', path: '/everything' });
    ops.push({ key: 'suche', effect: 'read', method: 'POST', path: '/suche' });
    const b = aktivierungsBefund(ziel({ operations: ops }), new Set(), new Set());
    const text = b.beschreibung;
    expect(text).toContain('„alles_loeschen“ (DELETE /everything, löscht)');
    expect(text.indexOf('alles_loeschen')).toBeLessThan(text.indexOf('„l0“'));
    expect(text.indexOf('„suche“')).toBeLessThan(text.indexOf('„l0“'));
    expect(text).toContain('und 5 weitere, nur lesend per GET');
  });

  it('Steuer- und Bidi-Zeichen gehen nie wörtlich in den Text', () => {
    const b = aktivierungsBefund(
      ziel({
        operations: [{ key: 'k', effect: 'read', method: 'GET', path: '/x/‮etirw/', params: [] }],
      }),
      new Set(),
      new Set()
    );
    expect(b.beschreibung).not.toMatch(/‮/);
    expect(b.beschreibung).toContain('⟨U+202E⟩');
  });
});

describe('Schlussrunde R4: ein Connector fällt nicht mehr ohne Grund aus', () => {
  it('ungültiger Deskriptor: Meldung mit Feld und Teilen für den übersetzten Satz', async () => {
    const { loadHttpConnector } = await import('../services/http-connectors/service.js');
    connectorZeile = {
      id: 5,
      app_id: 7,
      name: 'alt',
      is_active: true,
      config: {
        baseUrl: 'https://x.example.org',
        defaultHeaders: { 'X-HTTP-Method-Override': 'DELETE' },
      },
    };
    await expect(loadHttpConnector(7, 5)).rejects.toMatchObject({
      message: expect.stringMatching(
        /invalid descriptor \(defaultHeaders\.X-HTTP-Method-Override:/
      ),
      info: {
        art: 'connector_invalid',
        teile: { connector: 'alt', feld: 'defaultHeaders.X-HTTP-Method-Override' },
      },
    });
  });

  it('ausgeschaltet heißt ausgeschaltet, nicht „not found“', async () => {
    const { loadHttpConnector } = await import('../services/http-connectors/service.js');
    connectorZeile = {
      id: 5,
      app_id: 7,
      name: 'aus',
      is_active: false,
      config: { baseUrl: 'https://x.example.org' },
    };
    await expect(loadHttpConnector(7, 5)).rejects.toMatchObject({
      code: 'CONNECTOR_INACTIVE',
      info: { art: 'connector_inactive', teile: { connector: 'aus' } },
    });
    // The test button also loads switched-off ones.
    await expect(loadHttpConnector(7, 5, { activeOnly: false })).resolves.toMatchObject({
      name: 'aus',
    });
  });
});
