import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { J2_VORGANG_LESEN, J3_VORGANG_ANLEGEN } from './helpers/spike-operationen.js';
import { JIRA_AUSSCHNITT } from './helpers/openapi-ausschnitte.js';
import type { AgentToolContext } from '../services/ai/tools.js';
import type { Bestaetigungsanfrage } from '../services/ai/bestaetigung.js';

/**
 * Build assistant tools for operations (ADR 0444): read, set/remove, search in the index of a
 * description, fetch a proposal. Guard (with counter-check): if the assistant changes operations on
 * an **active** connector, the server asks the human — with each operation including method, path
 * and effect, a changed effect explicitly; anything that would break a step or a data source
 * is rejected (`OPERATION_IN_USE`); the responses never carry the description.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { operationsAenderung } = await import('../services/ai/tools-operationen.js');
const { resetOpenApiKatalog } = await import('../services/http-connectors/openapi-katalog.js');
const { connectorOperationSchema } = await import('@morfira/zod-schemas');
const { BAU_SORTIMENT, BAU_AUSGESCHLOSSEN } = await import('../mcp/build-tools.js');
const { aktivierungsBefund } = await import('../services/http-connectors/aktivierung.js');

const werkzeug = (name: string) => {
  const t = AGENT_TOOLS.find((x) => x.definition.name === name);
  if (!t) throw new Error(`kein Werkzeug ${name}`);
  return t;
};

let server: Server;
let basis = '';
beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(JIRA_AUSSCHNITT));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

let aktiv = false;
let ops: unknown[] = [];
let elemente: Array<Record<string, unknown>> = [];
let geschrieben: unknown = null;
beforeEach(() => {
  resetOpenApiKatalog();
  aktiv = false;
  ops = [J2_VORGANG_LESEN];
  elemente = [];
  geschrieben = null;
  queryMock.mockReset().mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (
      /SELECT name, config, is_active FROM app\.application_http_connector WHERE id = \$1 AND app_id = \$2/.test(
        sql
      )
    )
      return {
        rows: [
          {
            name: 'jira',
            config: { baseUrl: 'https://jira.example', operations: ops },
            is_active: aktiv,
          },
        ],
      };
    if (/SELECT c\.name, c\.config, c\.is_active FROM app\.application_http_connector c/.test(sql))
      return { rows: [{ name: 'jira', config: { operations: ops }, is_active: aktiv }] };
    if (/UPDATE app\.application_http_connector SET config/.test(sql)) {
      geschrieben = JSON.parse(String(params[0]));
      return { rows: [], rowCount: 1 };
    }
    if (/FROM app\.application_page_element e\s+JOIN app\.application_page p/.test(sql))
      return {
        rows: elemente.map((e) => ({
          is_active: true,
          seite: 'Start',
          app: 'Tickets',
          app_id: 7,
          element_type: 'table',
          config: {},
          ...e,
        })),
      };
    return { rows: [], rowCount: 0 };
  });
});
afterEach(() => vi.unstubAllEnvs());

function ctx(humanMessage?: string): AgentToolContext & {
  confirmations: Bestaetigungsanfrage[];
} {
  return {
    appId: 7,
    username: 'admin',
    confirmations: [],
    ...(humanMessage ? { humanMessage } : {}),
  };
}

describe('set_connector_operations', () => {
  it('am Entwurf (inaktiv) sofort — geprüft, auditiert', async () => {
    const out = JSON.parse(
      await werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [J3_VORGANG_ANLEGEN] },
        ctx()
      )
    ) as { updated: boolean; changes: string[] };
    expect(out.updated).toBe(true);
    expect(out.changes[0]).toContain('neu „vorgang_anlegen“ (POST /rest/api/3/issue, schreibt)');
    expect((geschrieben as { operations: unknown[] }).operations).toHaveLength(2);
    const auditEintraege = queryMock.mock.calls.filter(([s]) => /audit_log/.test(String(s)));
    expect(auditEintraege.length).toBeGreaterThan(0);
  });

  it('am aktiven Connector erst nach Zustimmung — die Rückfrage nennt Methode, Pfad und die geänderte Wirkung', async () => {
    aktiv = true;
    const schreibend = { ...J2_VORGANG_LESEN, effect: 'write' };
    const c = ctx();
    const erst = JSON.parse(
      await werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [schreibend] },
        c
      )
    ) as { executed: boolean; confirmationRequired: boolean };
    expect(erst).toMatchObject({ executed: false, confirmationRequired: true });
    expect(geschrieben).toBeNull();
    const anfrage = c.confirmations[0]!;
    expect(anfrage.wort).toBe('ÄNDERN');
    expect(anfrage.beschreibung).toContain(
      'geändert „vorgang_lesen“ (GET /rest/api/3/issue/{schluessel}, schreibt; Vorgabe: fields=summary,status,assignee,description,due…) — WIRKUNG GEÄNDERT: liest → schreibt'
    );
    // With the code in the human's next message: executed.
    const dann = JSON.parse(
      await werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [schreibend] },
        ctx(`ÄNDERN ${anfrage.code}`)
      )
    ) as { updated: boolean };
    expect(dann.updated).toBe(true);
    // Different content has a different code — the consent applies to exactly this change.
    const anders = { ...J2_VORGANG_LESEN, effect: 'write', label: 'anders' };
    const c2 = ctx(`ÄNDERN ${anfrage.code}`);
    const nein = JSON.parse(
      await werkzeug('set_connector_operations').handler({ connectorId: 11, upsert: [anders] }, c2)
    ) as { executed?: boolean };
    expect(nein.executed).toBe(false);
  });

  it('was eine Datenquelle bräche, wird abgelehnt — auch vor jeder Rückfrage', async () => {
    aktiv = true;
    elemente = [
      {
        id: 42,
        ref_name: 'vorgaenge',
        data_source: {
          type: 'api',
          httpConnectorId: 11,
          operation: 'vorgang_lesen',
          params: { schluessel: 'A' },
        },
      },
    ];
    const c = ctx();
    await expect(
      werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [{ ...J2_VORGANG_LESEN, effect: 'write' }] },
        c
      )
    ).rejects.toMatchObject({ code: 'OPERATION_IN_USE' });
    expect(c.confirmations).toHaveLength(0);
    await expect(
      werkzeug('set_connector_operations').handler(
        { connectorId: 11, remove: ['vorgang_lesen'] },
        c
      )
    ).rejects.toMatchObject({ code: 'OPERATION_IN_USE' });
  });

  it('Schlussrunde R3: auch ein Abfrage-Trigger auf die Operation ist eine Fundstelle', async () => {
    const vorher = queryMock.getMockImplementation()!;
    queryMock.mockImplementation(async (sql: string, params: unknown[] = []) =>
      /FROM app\.workflow\s+WHERE trigger_type = 'poll'/.test(sql)
        ? {
            rows: [
              {
                name: 'Neue Vorgänge',
                is_active: true,
                trigger_config: {
                  appId: 7,
                  httpConnectorId: 11,
                  operation: 'vorgang_lesen',
                  params: { schluessel: 'A' },
                  intervalSeconds: 300,
                  state: { kind: 'seen_ids', idField: 'key' },
                },
              },
            ],
          }
        : vorher(sql, params)
    );
    const fehler = await werkzeug('set_connector_operations')
      .handler({ connectorId: 11, remove: ['vorgang_lesen'] }, ctx())
      .catch((e: unknown) => e);
    expect(fehler).toMatchObject({ code: 'OPERATION_IN_USE' });
    expect((fehler as { details: { operationUsages: unknown[] } }).details.operationUsages).toEqual(
      [expect.objectContaining({ art: 'trigger', name: 'Neue Vorgänge' })]
    );
  });

  it('eine ungültige Operation wird mit dem Grund abgelehnt (DELETE muss löschen)', async () => {
    await expect(
      werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [{ ...J2_VORGANG_LESEN, key: 'weg', method: 'DELETE' }] },
        ctx()
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('die Beschreibung der Änderung nennt neu, geändert und entfernt', () => {
    const a = connectorOperationSchema.parse(J2_VORGANG_LESEN);
    const b = connectorOperationSchema.parse(J3_VORGANG_ANLEGEN);
    const r = operationsAenderung({ id: 1, name: 'x' }, [a], [b], 'de');
    expect(r.teile).toEqual([
      'neu „vorgang_anlegen“ (POST /rest/api/3/issue, schreibt)',
      'entfernt „vorgang_lesen“ (GET /rest/api/3/issue/{schluessel}, liest; Vorgabe: fields=summary,status,assignee,description,due…)',
    ]);
    // The frame follows the person's language (Mehrsprachigkeit AP9).
    const en = operationsAenderung({ id: 1, name: 'x' }, [a], [b], 'en');
    expect(en.teile[0]).toMatch(/^new /);
    expect(en.beschreibung).toMatch(/^Change the operations of the REST API "x" \(#1\): /);
  });
});

describe('list_connector_operations', () => {
  it('knapp — und eine Operation ganz', async () => {
    const liste = JSON.parse(
      await werkzeug('list_connector_operations').handler({ connectorId: 11 }, ctx())
    ) as { operations: Array<{ key: string; params: string[] }> };
    expect(liste.operations[0]).toMatchObject({
      key: 'vorgang_lesen',
      params: ['schluessel*', 'felder'],
    });
    const eine = JSON.parse(
      await werkzeug('list_connector_operations').handler(
        { connectorId: 11, operation: 'vorgang_lesen' },
        ctx()
      )
    ) as { operation: { path: string } };
    expect(eine.operation.path).toBe('/rest/api/3/issue/{schluessel}');
  });
});

describe('search_api_description → propose_connector_operation', () => {
  it('der Server holt die Beschreibung; das Modell bekommt Treffer und Vorschlag, nie die Beschreibung', async () => {
    vi.stubEnv('HTTP_STEP_ALLOW_PRIVATE', 'true');
    const roh = await werkzeug('search_api_description').handler(
      { url: `${basis}/jira.json`, query: 'create issue' },
      ctx()
    );
    const r = JSON.parse(roh) as {
      indexId: string;
      hits: Array<{ method: string; path: string; operationId: string }>;
      connectorDraft: { config: { auth: { kind: string } } };
    };
    expect(r.hits[0]).toMatchObject({ method: 'POST', path: '/rest/api/3/issue' });
    expect(r.connectorDraft.config.auth.kind).toBe('basic');
    expect(roh).not.toContain('ErrorCollection');
    expect(roh.length).toBeLessThan(8_000);

    const v = JSON.parse(
      await werkzeug('propose_connector_operation').handler(
        { indexId: r.indexId, method: 'POST', path: '/rest/api/3/issue' },
        ctx()
      )
    ) as { operation: { key: string; effect: string }; valid: boolean; gaps: string[] };
    expect(v.valid).toBe(true);
    expect(v.operation).toMatchObject({ key: 'create_issue', effect: 'write' });
    expect(v.gaps.join(' ')).toContain('effect "write" is derived from method POST');
  });

  it('die Werkzeuge sind im MCP-Bau-Sortiment eingeordnet: lesen ja, Netz nein', () => {
    expect(BAU_SORTIMENT['list_connector_operations']).toBe('lesen');
    for (const n of [
      'set_connector_operations',
      'search_api_description',
      'propose_connector_operation',
    ])
      expect(BAU_AUSGESCHLOSSEN[n]).toBeDefined();
  });
});

describe('Korrektur M1: „liest“ lässt sich nicht an den Rückfragen vorbei behaupten', () => {
  const suche = {
    key: 'suche',
    label: 'Suche',
    effect: 'read',
    method: 'POST',
    path: '/admin/purge-all',
    params: [{ key: 'q', in: 'body', type: 'text', default: 'alles' }],
    headers: { 'X-Mode': 'fast' },
  };

  it('die Bestätigung „POST liest“ verlangt auch am Entwurf den Code eines Menschen', async () => {
    const c = ctx();
    const erst = JSON.parse(
      await werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [{ ...suche, readConfirmed: true }] },
        c
      )
    ) as { executed?: boolean };
    expect(erst.executed).toBe(false);
    expect(geschrieben).toBeNull();
    const text = c.confirmations[0]!.beschreibung;
    expect(text).toContain('BESTÄTIGT, DASS DIESE POST-AUFRUFE NUR LESEN');
    // Kurzform: Methode, Pfad, Wirkung, Kopfzeilen, Vorgaben.
    expect(text).toContain(
      '(POST /admin/purge-all, liest — PER POST, von einem Menschen als lesend bestätigt; Kopfzeilen: X-Mode=fast; Vorgabe: q=alles)'
    );
    // Without confirmation on the draft: immediately — but then no data source sends the POST.
    const ohne = JSON.parse(
      await werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [suche] },
        ctx()
      )
    ) as { updated?: boolean };
    expect(ohne.updated).toBe(true);
  });

  it('die Rückfrage beim Scharfschalten nennt JEDE Operation mit Methode, Pfad und Wirkung', () => {
    const b = aktivierungsBefund(
      {
        id: 9,
        name: 'crm',
        secret_ref: null,
        config: {
          baseUrl: 'https://crm.example.org',
          auth: { kind: 'none' },
          operations: [
            { key: 'liste', effect: 'read', method: 'GET', path: '/kunden', params: [] },
            suche,
          ],
        },
      },
      new Set(),
      new Set()
    );
    expect(b.beschreibung).toContain('„liste“ (GET /kunden, liest)');
    expect(b.beschreibung).toContain(
      '„suche“ (POST /admin/purge-all, liest — PER POST, NICHT als lesend bestätigt'
    );
  });

  it('gespeicherte Operationen, die das Werkzeug nicht lesen kann, verschwinden nicht still (K2)', async () => {
    ops = [{ ...J2_VORGANG_LESEN, method: 'DELETE' }];
    await expect(
      werkzeug('set_connector_operations').handler(
        { connectorId: 11, upsert: [J3_VORGANG_ANLEGEN] },
        ctx()
      )
    ).rejects.toThrow(/stored operations .* are invalid/);
    expect(geschrieben).toBeNull();
  });
});

describe('Längen-Wächter der Werkzeugbeschreibungen (Abnahme K6)', () => {
  // Every description travels with every assistant call. Measured 2026-11-13: list 239,
  // set 747, search 496, propose 380, scaffold 1556 characters; schemas 237–968. The limits leave
  // room for a sentence, not a paragraph — anything more belongs in get_config_help.
  const GRENZEN: Record<string, { text: number; schema: number }> = {
    list_connector_operations: { text: 400, schema: 400 },
    set_connector_operations: { text: 900, schema: 500 },
    search_api_description: { text: 650, schema: 500 },
    propose_connector_operation: { text: 550, schema: 500 },
    scaffold_http_connector: { text: 1700, schema: 1100 },
    // ADR 0447: gemessen 2026-11-13 — siehe connector-vorlagen-werkzeuge.test.ts.
    list_connector_templates: { text: 300, schema: 100 },
    create_connector_from_template: { text: 450, schema: 500 },
  };
  it.each(Object.entries(GRENZEN))('%s bleibt unter seiner Grenze', (name, grenze) => {
    const d = werkzeug(name).definition;
    expect((d.description ?? '').length).toBeLessThanOrEqual(grenze.text);
    expect(JSON.stringify(d.input_schema).length).toBeLessThanOrEqual(grenze.schema);
  });
});
