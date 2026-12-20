import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Guard for ADR 0446 (review H1 and M1): **what an agent has run through detours follows the same
 * rule as the read tool.**
 *
 *  - H1: `debug_resolve_page` (also through MCP build) and the released views (`query_view`)
 *    run an `api` source only if it reads like the test run (GET, no body, no custom
 *    headers) — and on a connector with operations only through a reading operation. Otherwise
 *    skipped and named; the free path is in the log.
 *  - M1: a connector with `X-HTTP-Method-Override: DELETE` in the default headers turns every
 *    reading operation into a delete — the level is then strict, the read tool does not send.
 *
 * Against an in-process remote system that records what arrives.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { aktionsUebersicht, grundText } = await import('../services/ai/tools-daten.js');
const { callHttpConnectorTool } = await import('../mcp/read-tools.js');
const { SCOPE_CONNECTORS_READ } = await import('../mcp/client.js');
const { queryView } = await import('../services/assistant/query-view.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { protokollGeschrieben } = await import('../services/http-connectors/aufruf-protokoll.js');
const { assertBerichtsQuellenFuerAgent } =
  await import('../services/http-connectors/agenten-quellen.js');

const eingang: Array<{ method: string; url: string; headers: Record<string, unknown> }> = [];
let server: Server;
let basis = '';
beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      eingang.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify([{ id: 1 }]));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

const LESEN = {
  key: 'liste',
  label: 'Liste',
  effect: 'read',
  method: 'GET',
  path: '/items',
  params: [],
};

/** Connector 1 “mitops” (one reading operation), 2 “frei” (without), 3 “ueberschreiber” (M1). */
const CONNECTOREN: Record<number, { name: string; config: () => Record<string, unknown> }> = {
  1: {
    name: 'mitops',
    config: () => ({
      baseUrl: basis,
      allowPrivateHosts: ['127.0.0.1'],
      auth: { kind: 'none' },
      operations: [LESEN],
    }),
  },
  2: {
    name: 'frei',
    config: () => ({ baseUrl: basis, allowPrivateHosts: ['127.0.0.1'], auth: { kind: 'none' } }),
  },
  3: {
    name: 'ueberschreiber',
    config: () => ({
      baseUrl: basis,
      allowPrivateHosts: ['127.0.0.1'],
      auth: { kind: 'none' },
      defaultHeaders: { 'X-HTTP-Method-Override': 'DELETE' },
      operations: [LESEN],
    }),
  },
};

let elementQuelle: Record<string, unknown> = {};
let aktionen: Record<number, unknown> = {};

beforeEach(() => {
  eingang.length = 0;
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string, p: unknown[] = []) => {
    const s = String(sql);
    if (/FROM app\.application_http_connector c\b/.test(s)) {
      return {
        rows: Object.entries(CONNECTOREN).map(([id, c]) => ({
          id: Number(id),
          app_id: 1,
          name: c.name,
          config: c.config(),
          is_active: true,
          freigegeben: false,
        })),
      };
    }
    if (/SELECT id FROM app\.application_http_connector/.test(s)) {
      const id = Object.entries(CONNECTOREN).find(([, c]) => c.name === p[1])?.[0];
      return { rows: id ? [{ id: Number(id) }] : [] };
    }
    if (/application_http_connector/.test(s)) {
      const c = CONNECTOREN[Number(p[0])];
      return {
        rows: c
          ? [{ id: Number(p[0]), app_id: 1, name: c.name, config: c.config(), is_active: true }]
          : [],
      };
    }
    if (/FROM app\.application_page WHERE app_id = \$1 AND slug = \$2/.test(s))
      return { rows: [{ id: 7, app_id: 1, slug: 'home', meta: {} }] };
    if (/SELECT id, name FROM app\.application WHERE id = \$1/.test(s))
      return { rows: [{ id: 1, name: 'Demo' }] };
    if (/SELECT id FROM app\.application WHERE slug/.test(s)) return { rows: [{ id: 1 }] };
    if (/AGENT_TOOLS_ENABLED/.test(s)) return { rows: [{ value: 'true' }] };
    if (/application_page_element/.test(s))
      return {
        rows: [
          {
            id: 42,
            app_id: 1,
            page_id: 7,
            element_type: 'table',
            ref_name: 'liste',
            config: { columns: [{ field: 'id' }] },
            data_source: elementQuelle,
            sort_order: 0,
            is_active: true,
            page_active: true,
            page_slug: 'home',
            page_meta: {},
          },
        ],
      };
    if (/SELECT id, name, description, is_active, config FROM app\.application_action/.test(s))
      return {
        rows: Object.entries(aktionen).map(([id, config]) => ({
          id: Number(id),
          name: `A${id}`,
          description: null,
          is_active: true,
          config,
        })),
      };
    return { rows: [], rowCount: 0 };
  });
});

const protokoll = () =>
  queryMock.mock.calls
    .filter(([sql]) => /INSERT INTO app\.connector_aufruf/.test(String(sql)))
    .map(([, p]) => p as unknown[]);

const debugSeite = async (ds: Record<string, unknown>) => {
  elementQuelle = ds;
  const tool = AGENT_TOOLS.find((t) => t.definition.name === 'debug_resolve_page')!;
  return JSON.parse(
    await tool.handler({ slug: 'home' }, { appId: 1, username: 'admin' } as never)
  ) as { skippedSources?: Array<{ elementId: number; reason: string }> };
};

describe('H1: debug_resolve_page führt nur aus, was ein Agent lesen darf', () => {
  it.each([
    ['POST mit Körper', { method: 'POST', body: { a: 1 } }],
    ['GET mit eigener Kopfzeile', { headers: { 'X-Mandant': 'a' } }],
    ['GET mit Körper', { body: { a: 1 } }],
  ])('%s an einem Connector ohne Operationen: übersprungen, nichts gesendet', async (_n, extra) => {
    const out = await debugSeite({ type: 'api', httpConnectorId: 2, endpoint: '/items', ...extra });
    expect(out.skippedSources?.[0]?.elementId).toBe(42);
    expect(eingang).toEqual([]);
  });

  it('ein freier GET an einem Connector MIT Operationen: übersprungen und benannt', async () => {
    const out = await debugSeite({ type: 'api', httpConnectorId: 1, endpoint: '/admin/users' });
    expect(out.skippedSources?.[0]?.reason).toMatch(/declares operations/);
    expect(eingang).toEqual([]);
  });

  it('ein freier GET an einem Connector ohne Operationen läuft — und steht im Protokoll (freier Pfad, ohne Pfad)', async () => {
    const out = await debugSeite({ type: 'api', httpConnectorId: 2, endpoint: '/items?q=geheim' });
    expect(out.skippedSources).toBeUndefined();
    expect(eingang.map((e) => e.method)).toEqual(['GET']);
    await protokollGeschrieben();
    const zeile = protokoll()[0]!;
    expect(zeile).toContain('freier_pfad');
    expect(zeile).toContain('debug_resolve_page');
    expect(JSON.stringify(zeile)).not.toContain('geheim');
    expect(JSON.stringify(zeile)).not.toContain('/items');
  });

  it('eine lesende Operations-Quelle läuft', async () => {
    const out = await debugSeite({ type: 'api', httpConnectorId: 1, operation: 'liste' });
    expect(out.skippedSources).toBeUndefined();
    expect(eingang.map((e) => `${e.method} ${e.url}`)).toEqual(['GET /items']);
  });
});

describe('H1: freigegebene Ansichten (query_view) — dieselbe Regel', () => {
  const kontext = () => buildSystemContextTree({ appId: 1, username: 'anna', isAdmin: false });
  it('ein freier Pfad an einem Connector mit Operationen: die Ansicht wird nicht gelesen', async () => {
    elementQuelle = {
      type: 'api',
      httpConnectorId: 1,
      endpoint: '/admin/users',
      assistant: { enabled: true, purpose: 'Liste' },
    };
    await expect(queryView(1, { view: 'home.liste' } as never, kontext(), 'alle')).rejects.toThrow(
      /An agent cannot read the view/
    );
    expect(eingang).toEqual([]);
  });

  it('Gegenstück: an einem Connector ohne Operationen liest die Ansicht per GET', async () => {
    elementQuelle = {
      type: 'api',
      httpConnectorId: 2,
      endpoint: '/items',
      assistant: { enabled: true, purpose: 'Liste' },
    };
    await queryView(1, { view: 'home.liste' } as never, kontext(), 'alle');
    expect(eingang.map((e) => e.method)).toEqual(['GET']);
  });
});

describe('M1: Überschreiber in den Standard-Kopfzeilen des Connectors', () => {
  it('die Stufe ist streng — die Aktion mit der lesenden Operation braucht die Zustimmung', async () => {
    aktionen = {
      1: { steps: [{ type: 'connector_call', httpConnectorId: 3, operation: 'liste' }] },
    };
    const r = (await aktionsUebersicht(1)).get(1)!.risk;
    expect(r.level).toBe('confirm');
    // Invalid, and the reason names the field (follow-up acceptance check for ADR 0446) — not just “not determinable”.
    expect(r.reasons[0]?.connector).toBe('invalid');
    expect(r.reasons[0]?.ungueltig).toMatch(/^defaultHeaders/);
    expect(grundText(r.reasons[0]!)).toMatch(/descriptor is invalid \(field: defaultHeaders/);
  });

  it('das MCP-Lese-Werkzeug sendet nicht', async () => {
    const client = {
      id: 9,
      name: 'z',
      scopes: [SCOPE_CONNECTORS_READ],
      appIds: [],
      fachrolle: null,
      person: null,
      verantwortlich: 'anna',
    } as unknown as Parameters<typeof callHttpConnectorTool>[1];
    const out = await callHttpConnectorTool(
      { app: 'demo', connector: 'ueberschreiber', operation: 'liste' },
      client
    );
    expect(out.isError).toBe(true);
    expect(eingang).toEqual([]);
  });

  it('debug_resolve_page führt die Operations-Quelle nicht aus', async () => {
    const out = await debugSeite({ type: 'api', httpConnectorId: 3, operation: 'liste' });
    expect(eingang).toEqual([]);
    expect(JSON.stringify(out)).not.toContain('"rows"');
  });
});

describe('Berichtsquellen eines Agenten (ADR 0448, Klein 4) — dieselbe Regel beim Schreiben', () => {
  const quelle = (ds: Record<string, unknown>) => ({ blocks: [{ type: 'table', dataSource: ds }] });

  it('ein freier GET an einem Connector MIT Operationen wird nicht gespeichert', async () => {
    await expect(
      assertBerichtsQuellenFuerAgent(
        quelle({ type: 'api', httpConnectorId: 1, endpoint: '/admin/users' }),
        null,
        1,
        'update_report'
      )
    ).rejects.toThrow(/declares operations/);
  });

  it('ein Connector, den die App nicht sehen darf, wird beim Anlegen abgelehnt — er renderte still leer (Runde 3)', async () => {
    await expect(
      assertBerichtsQuellenFuerAgent(
        quelle({ type: 'api', httpConnectorId: 99, endpoint: '/items' }),
        null,
        1,
        'create_report'
      )
    ).rejects.toThrow(/connector 99, which app 1 cannot see/);
  });

  it('erlaubt, was ein Agent selbst lesen dürfte — und lässt eine unveränderte Quelle stehen', async () => {
    await expect(
      assertBerichtsQuellenFuerAgent(
        quelle({ type: 'api', httpConnectorId: 2, endpoint: '/items' }),
        null,
        1,
        'create_report'
      )
    ).resolves.toBeUndefined();
    const alt = quelle({ type: 'api', httpConnectorId: 1, endpoint: '/admin/users' });
    await expect(
      assertBerichtsQuellenFuerAgent(alt, alt, 1, 'update_report')
    ).resolves.toBeUndefined();
    expect(eingang).toEqual([]);
  });
});
