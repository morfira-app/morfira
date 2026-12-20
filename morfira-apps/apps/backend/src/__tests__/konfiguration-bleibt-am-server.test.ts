import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { alsMitglied } from './helpers/rolle.js';

/**
 * The configuration stays on the server (ADR 0175).
 *
 * The page load used to hand every viewer — anonymous on public pages — the data sources raw:
 * SQL text, addresses, headers with secret references, connector identifiers, plus **every**
 * app variable in the `contextSnapshot`. What is tested is the response itself, from three angles:
 * viewer, anonymous public, admin (who still gets everything). Also that reloading the reduced
 * elements still runs from the **stored** source.
 */

const queryMock = vi.fn();
const readOnlyMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: (...args: unknown[]) => readOnlyMock(...args),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/feature-flags.js', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  assertFeatureEnabled: vi.fn().mockResolvedValue(undefined),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const nutzer = (isAdmin: boolean) =>
  signToken({
    userId: isAdmin ? 1 : 2,
    username: isAdmin ? 'verwalterin' : 'betrachter',
    displayName: 'Testperson',
    domain: 'morfira',
    roles: ['user'],
    isAdmin,
    isSuperAdmin: false,
  });

// With fallback values: without them the source waits for selection and parameters at page load (ADR 0498)
// and would not run — what is tested here is which text runs, not whether it waits.
const KUNDEN_SQL =
  "SELECT name FROM kunden WHERE region = ${page.elements.region.value|} AND id = ${params.kid|0} AND mandant = '${app.MANDANT}'";

/** The stored page — all kinds of server knowledge that sit in an element configuration. */
const ELEMENTE = [
  {
    id: 11,
    element_type: 'input',
    ref_name: 'region',
    config: { label: 'Region' },
    data_source: null,
  },
  {
    id: 12,
    element_type: 'table',
    ref_name: 'kunden',
    config: {},
    data_source: { type: 'sql', query: KUNDEN_SQL },
  },
  {
    // A source via a connector: the identifier belongs just as little in the browser.
    id: 17,
    element_type: 'chart',
    ref_name: 'umsatz',
    config: {},
    data_source: { type: 'sql', connectionId: 5, query: 'SELECT umsatz FROM erp' },
  },
  {
    id: 13,
    element_type: 'table',
    ref_name: 'filme',
    config: {},
    data_source: {
      type: 'api',
      endpoint: 'https://dienst.example/v1/filme?q=${page.elements.region.value}',
      httpConnectorId: 7,
      headers: { 'X-Api-Key': '${secret:filmdienst}' },
      rootPath: 'data.items',
    },
  },
  {
    id: 14,
    element_type: 'record-form',
    ref_name: 'formular',
    config: {
      collection: 'agenten',
      fields: [
        {
          name: 'modell',
          type: 'select',
          optionsSource: {
            valueField: 'id',
            source: { type: 'api', endpoint: '/intern/modelle', httpConnectorId: 9 },
          },
        },
      ],
    },
    data_source: null,
  },
  {
    id: 15,
    element_type: 'ai-chat',
    ref_name: 'chat',
    config: { contextSources: [{ type: 'sql', query: 'SELECT * FROM gehaltsliste' }] },
    data_source: null,
  },
  {
    id: 16,
    element_type: 'knowledge',
    ref_name: 'wissen',
    config: { knowledgeBase: '${app.WISSENS_SETUP}' },
    data_source: null,
  },
].map((e, i) => ({ app_id: 3, page_id: 70, sort_order: i, is_active: true, ...e }));

const VARIABLEN = [
  { key: 'MANDANT', value: 'mandant-wert' },
  { key: 'WISSENS_SETUP', value: 'setup-wert' },
  { key: 'BASIS_URL', value: 'http://intern.example:8000' },
];

function db() {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_user_role/.test(sql)) {
      return alsMitglied();
    }
    if (
      /FROM app\.application\s+WHERE id = \$1 AND is_active = true AND is_public = true/.test(sql)
    ) {
      return Promise.resolve({ rows: [{ id: 3, slug: 'offen', name: 'Offen', meta: {} }] });
    }
    if (/FROM app\.application_page WHERE app_id = \$1 AND slug = \$2/.test(sql)) {
      return Promise.resolve({
        rows: [{ id: 70, app_id: 3, slug: 'start', meta: { title: 'Start' } }],
      });
    }
    if (/SELECT id, name FROM app\.application WHERE id = \$1/.test(sql)) {
      return Promise.resolve({ rows: [{ id: 3, name: 'Offen' }] });
    }
    if (/SELECT \* FROM app\.application_page_element WHERE page_id = \$1/.test(sql)) {
      return Promise.resolve({ rows: structuredClone(ELEMENTE) });
    }
    if (/FROM app\.application_variable/.test(sql)) {
      return Promise.resolve({ rows: VARIABLEN });
    }
    // The reload path loads the page's elements against the app (`scopedPageElements`).
    if (/application_page_element/.test(sql) && Array.isArray(params)) {
      const ids = params.find((p) => Array.isArray(p)) as number[] | undefined;
      const rows = ELEMENTE.filter((e) => !ids || ids.includes(e.id));
      return Promise.resolve({ rows: structuredClone(rows) });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => {
  queryMock.mockReset();
  readOnlyMock.mockReset().mockResolvedValue({ rows: [{ name: 'Muster GmbH' }] });
  db();
});

type Seite = {
  elements: Array<{ id: number; config: Record<string, unknown>; data_source: unknown }>;
  contextSnapshot: { app: Record<string, unknown> };
  initialData: Record<number, unknown[]>;
  deferredElementIds?: number[];
};

const alsBetrachter = () =>
  request(app)
    .get('/api/apps/3/pages/start')
    .set('Authorization', `Bearer ${nutzer(false)}`);
const oeffentlich = () => request(app).get('/api/public/apps/3/pages/start');
const alsAdmin = () =>
  request(app)
    .get('/api/apps/3/pages/start')
    .set('Authorization', `Bearer ${nutzer(true)}`);

/** What must not appear in any response to a non-admin. */
const SERVERWISSEN = [
  'SELECT',
  'kunden WHERE',
  'dienst.example',
  'X-Api-Key',
  'secret:',
  'filmdienst',
  'httpConnectorId',
  'connectionId',
  '/intern/modelle',
  'gehaltsliste',
  'MANDANT',
  'mandant-wert',
  'BASIS_URL',
  'intern.example',
];

describe.each([
  ['als Betrachter', alsBetrachter],
  ['öffentlich, anonym', oeffentlich],
])('Seiten-Load %s: die Konfiguration bleibt am Server', (_name, laden) => {
  it('die Antwort trägt keinen SQL-Text, keine Adressen, Kopfzeilen oder Connector-Verweise', async () => {
    const res = await laden();
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body);
    for (const verboten of SERVERWISSEN) expect(text).not.toContain(verboten);
  });

  it('die Datenquellen reisen als Client-Sicht: Typ und Abhängigkeiten', async () => {
    const seite = (await laden()).body.data as Seite;
    const quelle = (id: number) => seite.elements.find((e) => e.id === id)?.data_source;
    expect(quelle(11)).toBeNull();
    expect(quelle(12)).toEqual({
      type: 'sql',
      dependsOn: ['${page.elements.region}', '${params.kid}'],
    });
    expect(quelle(13)).toEqual({ type: 'api', dependsOn: ['${page.elements.region}'] });
    expect(quelle(17)).toEqual({ type: 'sql' });
  });

  it('Formular- und KI-Quellen bleiben als „vorhanden“ erkennbar, ohne Inhalt', async () => {
    const seite = (await laden()).body.data as Seite;
    const cfg = (id: number) => seite.elements.find((e) => e.id === id)!.config;
    const feld = (cfg(14)['fields'] as Array<Record<string, unknown>>)[0]!;
    expect(feld['optionsSource']).toEqual({ valueField: 'id', source: { type: 'api' } });
    expect(cfg(15)['contextSources']).toEqual([{ type: 'sql' }]);
  });

  it('der app-Bereich trägt nur die Variablen, die die Seite im Browser nennt', async () => {
    const seite = (await laden()).body.data as Seite;
    expect(seite.contextSnapshot.app).toEqual({
      APP_ID: 3,
      APP_NAME: 'Offen',
      WISSENS_SETUP: 'setup-wert',
    });
  });

  it('der Server hat die Quellen trotzdem ausgeführt — mit dem vollen Text', async () => {
    const seite = (await laden()).body.data as Seite;
    expect(readOnlyMock).toHaveBeenCalledWith(
      expect.stringContaining('FROM kunden'),
      expect.anything(),
      undefined,
      expect.objectContaining({ appId: expect.anything() })
    );
    expect(seite.initialData[12]).toEqual([{ name: 'Muster GmbH' }]);
    // The api source is deferred as before (ADR 0097) — the reduction changes nothing about that.
    expect(seite.deferredElementIds).toEqual([13]);
  });
});

describe('der Nachlade-Weg liest die gespeicherte Quelle, nicht die ausgelieferte', () => {
  it('/resolve eines reduzierten Elements führt den gespeicherten SQL-Text aus', async () => {
    const res = await request(app)
      .post('/api/apps/3/pages/70/resolve')
      .set('Authorization', `Bearer ${nutzer(false)}`)
      .send({ elementIds: [12], elements: { region: { value: 'Nord', _type: 'input' } } });
    expect(res.status).toBe(200);
    expect(res.body.data[12]).toEqual([{ name: 'Muster GmbH' }]);
    expect(readOnlyMock).toHaveBeenCalledWith(
      expect.stringContaining('FROM kunden'),
      expect.anything(),
      undefined,
      expect.objectContaining({ appId: expect.anything() })
    );
  });

  it('dasselbe öffentlich', async () => {
    const res = await request(app)
      .post('/api/public/apps/3/pages/70/resolve')
      .send({ elementIds: [12] });
    expect(res.status).toBe(200);
    expect(res.body.data[12]).toEqual([{ name: 'Muster GmbH' }]);
  });
});

describe('Admins bekommen weiter alles (Inspektionsmodus, Element-Blick)', () => {
  it('volle Quelle, volle Konfiguration, alle Variablen', async () => {
    const res = await alsAdmin();
    expect(res.status).toBe(200);
    const seite = res.body.data as Seite;
    expect(seite.elements.find((e) => e.id === 12)?.data_source).toEqual({
      type: 'sql',
      query: KUNDEN_SQL,
    });
    expect(seite.elements.find((e) => e.id === 17)?.data_source).toMatchObject({ connectionId: 5 });
    expect(JSON.stringify(seite.elements.find((e) => e.id === 13))).toContain(
      '${secret:filmdienst}'
    );
    expect(seite.elements.find((e) => e.id === 15)?.config['contextSources']).toEqual([
      { type: 'sql', query: 'SELECT * FROM gehaltsliste' },
    ]);
    expect(seite.contextSnapshot.app).toMatchObject({
      MANDANT: 'mandant-wert',
      WISSENS_SETUP: 'setup-wert',
      BASIS_URL: 'http://intern.example:8000',
    });
  });
});
