import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { AppBundle } from '@morfira/zod-schemas';

import { J2_VORGANG_LESEN, J3_VORGANG_ANLEGEN } from './helpers/spike-operationen.js';

/**
 * Data sources on operations at **save** time (ADR 0443): a page whose `api` source points to a
 * missing or not read-only operation is not saved; whoever removes, renames or changes to “writes” an operation that is in use
 * on the connector gets `OPERATION_IN_USE` with the
 * places of use; the real import fails with the place of use; the transfer travels by name.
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
const { importApp, dataSourceToTransfer, dataSourceFromTransfer } =
  await import('../services/app-transfer.js');
const { operationSourceProblems, quellenDerElemente } =
  await import('../services/http-connectors/operation-refs.js');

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
  config: { baseUrl: 'https://93.184.216.34', operations: [J2_VORGANG_LESEN, J3_VORGANG_ANLEGEN] },
};
let JIRA = { ...JIRA_BASIS };
/** Existing data for the usage search: page elements with a data source. */
let elemente: Array<Record<string, unknown>> = [];

function db(sql: string): { rows: unknown[]; rowCount: number } {
  if (/FROM app\.application_http_connector WHERE id = ANY/.test(sql))
    return { rows: [JIRA], rowCount: 1 };
  if (/FROM app\.application_connector_grant/.test(sql)) return { rows: [], rowCount: 0 };
  if (/SELECT id, name FROM app\.application_http_connector WHERE app_id = \$1/.test(sql))
    return { rows: [{ id: 11, name: 'jira' }], rowCount: 1 };
  if (/SELECT app_id, name, config FROM app\.application_http_connector WHERE id = \$1/.test(sql))
    return { rows: [{ app_id: JIRA.app_id, name: JIRA.name, config: JIRA.config }], rowCount: 1 };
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
      rowCount: elemente.length,
    };
  if (/SELECT app_id, updated_at FROM app\.application_page WHERE id = \$1 FOR UPDATE/.test(sql))
    return { rows: [{ app_id: 7, updated_at: new Date('2026-11-12T10:00:00Z') }], rowCount: 1 };
  if (/UPDATE app\.application_page SET meta/.test(sql))
    return { rows: [{ updated_at: new Date('2026-11-12T10:01:00Z') }], rowCount: 1 };
  if (/UPDATE app\.application_http_connector/.test(sql))
    return { rows: [{ id: 11, name: 'jira', config: {}, is_active: true }], rowCount: 1 };
  if (/INSERT INTO app\.application_page_element/.test(sql))
    return { rows: [{ id: 501 }], rowCount: 1 };
  if (
    /SELECT config, data_source, ref_name, page_id, element_type FROM app\.application_page_element/.test(
      sql
    )
  )
    return {
      rows: [
        { config: {}, data_source: null, ref_name: 'formular', page_id: 3, element_type: 'form' },
      ],
      rowCount: 1,
    };
  if (/SELECT app_id, name FROM app\.application_report WHERE id = \$1/.test(sql))
    return { rows: [{ app_id: 7, name: 'Monatsbericht' }], rowCount: 1 };
  if (/INSERT INTO app\.application_report|UPDATE app\.application_report/.test(sql))
    return { rows: [{ id: 31, name: 'Monatsbericht', config: {}, is_active: true }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}

beforeEach(() => {
  JIRA = { ...JIRA_BASIS };
  elemente = [];
  poolQuery.mockReset().mockImplementation(async (sql: string) => db(String(sql)));
  clientQuery.mockReset().mockImplementation(async (sql: string) => db(String(sql)));
});

const quelle = (operation: string, params: Record<string, string> = {}) => ({
  type: 'api',
  httpConnectorId: 11,
  operation,
  params,
});

const seite = (data_source: Record<string, unknown>) => ({
  meta: { title: 'Start' },
  layout: { items: [] },
  elements: [
    {
      id: -1,
      element_type: 'table',
      ref_name: 'vorgaenge',
      config: {},
      data_source,
      sort_order: 0,
    },
  ],
});

describe('Seite speichern', () => {
  it('eine schreibende Operation als Quelle wird abgelehnt — mit eigenem Code', async () => {
    const res = await request(app)
      .put('/api/admin/pages/3')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(seite(quelle('vorgang_anlegen', { projekt: '1', typ: '2', titel: 'x' })));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('OPERATION_NOT_READ');
    expect(res.body.message).toMatch(/operation "vorgang_anlegen" is not read-only/);
    // Nothing was inserted.
    const inserts = clientQuery.mock.calls.filter(([s]) =>
      /INSERT INTO app\.application_page_element/.test(String(s))
    );
    expect(inserts).toHaveLength(0);
  });

  it('eine fehlende Operation und ein fehlender Pflichtwert werden abgelehnt', async () => {
    const fehlt = await request(app)
      .put('/api/admin/pages/3')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(seite(quelle('gibts_nicht')));
    expect(fehlt.status).toBe(400);
    expect(fehlt.body.message).toMatch(/connector "jira" has no operation "gibts_nicht"/);
    const ohneWert = await request(app)
      .put('/api/admin/pages/3')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(seite(quelle('vorgang_lesen')));
    expect(ohneWert.status).toBe(400);
    expect(ohneWert.body.message).toMatch(/needs a value for "schluessel"/);
  });

  it('eine lesende Operation mit Werten wird gespeichert', async () => {
    const res = await request(app)
      .put('/api/admin/pages/3')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(seite(quelle('vorgang_lesen', { schluessel: '${params.vorgang}' })));
    expect(res.status).toBe(200);
  });

  it('auch eine verschachtelte Quelle (Auswahlwerte eines Formularfelds) wird gefunden', async () => {
    const entries = quellenDerElemente([
      {
        id: 9,
        ref_name: 'formular',
        config: { fields: [{ optionsSource: { source: quelle('vorgang_anlegen') } }] },
        data_source: null,
      },
    ]);
    const p = await operationSourceProblems(entries, 7);
    expect(p.map((x) => x.messageKey)).toContain('problems.operationSourceNotRead');
  });
});

describe('Weitere Speicherwege prüfen dieselbe Regel (Abnahme K1)', () => {
  /** A report block whose source points to the writing operation. */
  const bericht = (operation: string) => ({
    blocks: [
      {
        id: 'b1',
        type: 'table',
        dataSource: quelle(
          operation,
          operation === 'vorgang_anlegen'
            ? { projekt: '1', typ: '2', titel: 'x' }
            : { schluessel: 'A' }
        ),
      },
    ],
  });
  const schreibendeQuelle = {
    source: quelle('vorgang_anlegen', { projekt: '1', typ: '2', titel: 'x' }),
  };

  it('Bericht anlegen und ändern (Verwaltung): eine schreibende Operation wird abgelehnt', async () => {
    const neu = await request(app)
      .post('/api/admin/apps/7/reports')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Monatsbericht', config: bericht('vorgang_anlegen') });
    expect(neu.status).toBe(400);
    expect(neu.body.code).toBe('OPERATION_NOT_READ');
    const geaendert = await request(app)
      .put('/api/admin/reports/31')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: bericht('vorgang_anlegen') });
    expect(geaendert.status).toBe(400);
    expect(geaendert.body.code).toBe('OPERATION_NOT_READ');
    const lesend = await request(app)
      .put('/api/admin/reports/31')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: bericht('vorgang_lesen') });
    expect(lesend.status).toBe(200);
  });

  it('update_element: eine Quelle in der Config (Auswahlwerte) wird geprüft, der Bestand nicht', async () => {
    const { AGENT_TOOLS } = await import('../services/ai/tools.js');
    const t = AGENT_TOOLS.find((x) => x.definition.name === 'update_element')!;
    const c = { appId: 7, username: 'admin' } as never;
    await expect(
      t.handler(
        { elementId: 9, config: { fields: [{ name: 'v', optionsSource: schreibendeQuelle }] } },
        c
      )
    ).rejects.toMatchObject({ code: 'OPERATION_NOT_READ' });
    // A patch without a source remains possible — even if the existing data had an old one.
    await expect(t.handler({ elementId: 9, config: { title: 'Neu' } }, c)).resolves.toBeDefined();
  });

  it('create_report und update_report (Assistent): eine schreibende Operation wird abgelehnt', async () => {
    const { AGENT_TOOLS } = await import('../services/ai/tools.js');
    const c = { appId: 7, username: 'admin' } as never;
    const anlegen = AGENT_TOOLS.find((x) => x.definition.name === 'create_report')!;
    await expect(
      anlegen.handler({ name: 'Monatsbericht', config: bericht('vorgang_anlegen') }, c)
    ).rejects.toMatchObject({ code: 'OPERATION_NOT_READ' });
    const aendern = AGENT_TOOLS.find((x) => x.definition.name === 'update_report')!;
    poolQuery.mockImplementation(async (sql: string) =>
      /SELECT name, description, config, is_active FROM app\.application_report/.test(String(sql))
        ? { rows: [{ name: 'Monatsbericht', description: null, config: {}, is_active: true }] }
        : db(String(sql))
    );
    await expect(
      aendern.handler({ reportId: 31, config: bericht('vorgang_anlegen') }, c)
    ).rejects.toMatchObject({ code: 'OPERATION_NOT_READ' });
  });
});

describe('Freie Quelle per POST setzt der Assistent nur mit dem Menschen (zweite Runde N4)', () => {
  const frei = (method: string) => ({
    type: 'api',
    httpConnectorId: 11,
    endpoint: '/rest/api/3/issue/ABC-1',
    method,
  });
  it('update_element und create_report: Rückfrage mit Code „SENDEN“; GET ohne', async () => {
    const { AGENT_TOOLS } = await import('../services/ai/tools.js');
    const werkzeug = (n: string) => AGENT_TOOLS.find((x) => x.definition.name === n)!;
    const c = {
      appId: 7,
      username: 'admin',
      confirmations: [] as Array<{ wort?: string; beschreibung: string; code: string }>,
    };
    const erst = JSON.parse(
      String(
        await werkzeug('update_element').handler(
          { elementId: 9, dataSource: frei('POST') },
          c as never
        )
      )
    );
    expect(erst.confirmationRequired).toBe(true);
    expect(c.confirmations[0]).toMatchObject({ wort: 'SENDEN' });
    expect(c.confirmations[0]!.beschreibung).toContain('POST /rest/api/3/issue/ABC-1');
    // With the human's code it goes through.
    const mitCode = { ...c, confirmations: [], humanMessage: `ok ${c.confirmations[0]!.code}` };
    const dann = JSON.parse(
      String(
        await werkzeug('update_element').handler(
          { elementId: 9, dataSource: frei('POST') },
          mitCode as never
        )
      )
    );
    expect(dann.confirmationRequired).toBeUndefined();
    // GET needs no follow-up question.
    const get = JSON.parse(
      String(
        await werkzeug('update_element').handler({ elementId: 9, dataSource: frei('GET') }, {
          appId: 7,
          username: 'admin',
          confirmations: [],
        } as never)
      )
    );
    expect(get.confirmationRequired).toBeUndefined();
    // Berichte ebenso.
    const bericht = JSON.parse(
      String(
        await werkzeug('create_report').handler(
          {
            name: 'B',
            config: { blocks: [{ id: 'b1', type: 'table', dataSource: frei('POST') }] },
          },
          { appId: 7, username: 'admin', confirmations: [] } as never
        )
      )
    );
    expect(bericht.confirmationRequired).toBe(true);
  });

  it('eine unverändert gespeicherte POST-Quelle bleibt ohne Rückfrage bearbeitbar', async () => {
    poolQuery.mockImplementation(async (sql: string) =>
      /SELECT config, data_source, ref_name, page_id, element_type FROM app\.application_page_element/.test(
        String(sql)
      )
        ? {
            rows: [
              {
                config: {},
                data_source: frei('POST'),
                ref_name: 'f',
                page_id: 3,
                element_type: 'table',
              },
            ],
          }
        : db(String(sql))
    );
    const { AGENT_TOOLS } = await import('../services/ai/tools.js');
    const t = AGENT_TOOLS.find((x) => x.definition.name === 'update_element')!;
    const r = JSON.parse(
      String(
        await t.handler({ elementId: 9, config: { title: 'Neu' } }, {
          appId: 7,
          username: 'admin',
          confirmations: [],
        } as never)
      )
    );
    expect(r.confirmationRequired).toBeUndefined();
  });
});

describe('Operation am Connector ändern (Fundstellen in Datenquellen)', () => {
  it('von „liest“ auf „schreibt“ — 409 OPERATION_IN_USE mit der Seite', async () => {
    elemente = [
      {
        id: 42,
        ref_name: 'vorgaenge',
        data_source: quelle('vorgang_lesen', { schluessel: 'A-1' }),
      },
    ];
    const schreibend = { ...J2_VORGANG_LESEN, effect: 'write', method: 'POST' };
    const res = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: { baseUrl: 'https://jira.example', operations: [schreibend] } });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('OPERATION_IN_USE');
    expect(res.body.details.operationUsages).toEqual([
      expect.objectContaining({
        art: 'element',
        name: 'vorgaenge',
        seite: 'Start',
        operation: 'vorgang_lesen',
        problem: 'problems.operationSourceNotRead',
      }),
    ]);
  });

  it('entfernt — 409; eine andere Operation ändern stört die Quelle nicht', async () => {
    elemente = [
      { id: 42, ref_name: 'vorgaenge', data_source: quelle('vorgang_lesen', { schluessel: 'A' }) },
    ];
    const weg = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ config: { baseUrl: 'https://jira.example', operations: [J3_VORGANG_ANLEGEN] } });
    expect(weg.status).toBe(409);
    expect(weg.body.details.operationUsages[0]).toMatchObject({
      problem: 'problems.operationSourceMissingOperation',
    });
    const anders = await request(app)
      .put('/api/admin/http-connectors/11')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        config: {
          baseUrl: 'https://jira.example',
          operations: [J2_VORGANG_LESEN, { ...J3_VORGANG_ANLEGEN, label: 'Neu anlegen' }],
        },
      });
    expect(anders.status).toBe(200);
  });
});

describe('Bündel: Verweis per Name, Prüfung am Ziel', () => {
  it('der Transfer übersetzt die Kennung in den Namen und zurück; Operation und Werte reisen', () => {
    const raus = dataSourceToTransfer(
      quelle('vorgang_lesen', { schluessel: '${params.k}' }),
      () => undefined,
      (id) => (id === 11 ? 'jira' : undefined)
    );
    expect(raus).toEqual({
      type: 'api',
      _httpConnectorName: 'jira',
      operation: 'vorgang_lesen',
      params: { schluessel: '${params.k}' },
    });
    const rein = dataSourceFromTransfer(
      raus,
      () => undefined,
      (n) => (n === 'jira' ? 42 : undefined)
    );
    expect(rein?.['httpConnectorId']).toBe(42);
  });

  const buendel = (operation: string) =>
    ({
      morfiraExport: 1,
      application: { slug: 'tickets', name: 'Tickets' },
      httpConnectors: [
        {
          name: 'jira',
          config: {
            baseUrl: 'https://jira.example',
            operations: [J2_VORGANG_LESEN, J3_VORGANG_ANLEGEN],
          },
        },
      ],
      pages: [
        {
          slug: 'start',
          meta: { title: 'Start' },
          elements: [
            {
              element_type: 'table',
              ref_name: 'vorgaenge',
              config: {},
              data_source: {
                type: 'api',
                _httpConnectorName: 'jira',
                operation,
                params:
                  operation === 'vorgang_anlegen'
                    ? { projekt: '1', typ: '2', titel: 'x' }
                    : { schluessel: 'A-1' },
              },
            },
          ],
        },
      ],
    }) as unknown as AppBundle;

  /** The import creates connector and element; the check reads both back afterwards. */
  function importDb() {
    let connector: unknown = null;
    const angelegt: Array<Record<string, unknown>> = [];
    clientQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
      const s = String(sql);
      if (s.includes('INSERT INTO app.application_http_connector')) {
        connector = JSON.parse(String(values[2]));
        return { rows: [{ id: 21 }], rowCount: 1 };
      }
      if (s.includes('INSERT INTO app.application_page_element')) {
        angelegt.push({
          id: 600 + angelegt.length,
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
          rows: [{ id: 21, app_id: 7, name: 'jira', config: connector, is_active: true }],
          rowCount: 1,
        };
      if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
      if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
        return { rows: [{ id: 7 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    return angelegt;
  }

  it('mit vorhandener, lesender Operation gelingt der Import — die Kennung ist übersetzt', async () => {
    const angelegt = importDb();
    await expect(importApp(buendel('vorgang_lesen'), { username: 'admin' })).resolves.toBeDefined();
    expect(angelegt[0]?.['data_source']).toMatchObject({ httpConnectorId: 21 });
  });

  it('eine schreibende Operation als Quelle: der Import scheitert mit der Fundstelle', async () => {
    importDb();
    await expect(
      importApp(buendel('vorgang_anlegen'), { username: 'admin' })
    ).rejects.toMatchObject({
      code: 'IMPORT_FAILED',
      // The place of use with its page — the element name alone is not unique (acceptance).
      message: expect.stringMatching(/"vorgaenge" \(page "start"\).*not read-only/),
    });
  });

  it('eine fehlende Operation: der Import scheitert mit der Fundstelle', async () => {
    importDb();
    await expect(importApp(buendel('gibts_nicht'), { username: 'admin' })).rejects.toMatchObject({
      code: 'IMPORT_FAILED',
      message: expect.stringMatching(/has no operation "gibts_nicht"/),
    });
  });
});
