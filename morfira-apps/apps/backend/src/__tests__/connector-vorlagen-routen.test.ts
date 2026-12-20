import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Connector templates in the administration (ADR 0447): selection from the factory, preview with everything ADR 0444
 * § 10 demands for an import, creating **always inactive** and without confirmation, file = external (even
 * with the ID of a factory template), export without secrets.
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    on: vi.fn(),
  },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

const WERK_JIRA = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../services/http-connectors/vorlagen/werk/jira-cloud.json'),
    'utf8'
  )
) as Record<string, unknown>;
const JIRA_WERTE = { site: 'meinefirma', email: 'jira@firma.de', api_token: 'JIRA_API_TOKEN' };

const VORHANDEN = {
  name: 'Jira alt',
  config: {
    baseUrl: 'https://meinefirma.atlassian.net/rest/api/3',
    auth: { kind: 'basic', userRef: 'max@firma.de', passwordRef: '${secret:db:JIRA_TOKEN}' },
    operations: [
      // Taken over unchanged from the template …
      (
        WERK_JIRA as { connector: { config: { operations: Array<{ key: string }> } } }
      ).connector.config.operations.find((o) => o.key === 'eigener_benutzer')!,
      {
        key: 'alt_suche',
        label: 'Suche',
        effect: 'read',
        method: 'POST',
        path: '/search',
        readConfirmed: true,
      },
    ],
  },
};

const sqls = () => query.mock.calls.map((c) => [String(c[0]), c[1] as unknown[]] as const);
const inserts = () => sqls().filter(([s]) => /INSERT INTO app\.application_http_connector/.test(s));
const audits = () => sqls().filter(([s]) => /INSERT INTO app\.audit_log/.test(s));

beforeEach(() => {
  query.mockReset();
  query.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/SELECT 1 FROM app\.application WHERE id = \$1/.test(sql))
      return Promise.resolve({ rows: [{}], rowCount: 1 });
    if (/INSERT INTO app\.application_http_connector/.test(sql))
      return Promise.resolve({ rows: [{ id: 77 }], rowCount: 1 });
    if (
      /SELECT name, config(, herkunft)? FROM app\.application_http_connector WHERE id = \$1/.test(
        sql
      )
    )
      return Promise.resolve({ rows: params[0] === 9 ? [VORHANDEN] : [] });
    if (/SELECT 1 FROM app\.application_http_connector WHERE app_id = \$2 AND name = \$1/.test(sql))
      return Promise.resolve({
        rows: params[0] === 'Jira alt' ? [{}] : [],
        rowCount: params[0] === 'Jira alt' ? 1 : 0,
      });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const post = (pfad: string, body: unknown) =>
  request(app)
    .post(pfad)
    .set('Authorization', `Bearer ${token}`)
    .send(body as object);

describe('Auswahl ab Werk', () => {
  it('nennt jede Vorlage mit Prüfstand, Quellen, Platzhaltern — ohne Deskriptor', async () => {
    const res = await request(app)
      .get('/api/admin/connector-templates')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const keys = (res.body.data as Array<{ key: string }>).map((t) => t.key).sort();
    expect(keys).toEqual(['jira-cloud', 'microsoft-graph']);
    for (const t of res.body.data as Array<Record<string, unknown>>) {
      expect(t['verification']).toMatchObject({ status: 'unverified' });
      expect((t['sources'] as unknown[]).length).toBeGreaterThan(0);
      expect(t['connector']).toBeUndefined();
    }
  });
});

describe('Vorschau', () => {
  it('ohne Werte: nennt die fehlenden Platzhalter und trotzdem jede Operation mit Methode, Pfad, Wirkung', async () => {
    const res = await post('/api/admin/apps/5/http-connectors/from-template/preview', {
      werk: 'jira-cloud',
    });
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.herkunft).toBe('werk');
    expect(d.fill.ok).toBe(false);
    expect(d.fill.missing).toEqual(['site', 'email', 'api_token']);
    expect(d.connector.operations).toHaveLength(12);
    expect(d.connector.operations[0]).toMatchObject({
      method: 'GET',
      path: '/search/jql',
      effect: 'read',
    });
    expect(d.reasons).toContain('operations');
    expect(inserts()).toHaveLength(0);
  });

  it('mit Werten: das Ziel steht wörtlich da; Graph nennt die Token-Adresse', async () => {
    const j = await post('/api/admin/apps/5/http-connectors/from-template/preview', {
      werk: 'jira-cloud',
      values: JIRA_WERTE,
    });
    expect(j.body.data.fill.ok).toBe(true);
    expect(j.body.data.connector.target).toBe('https://meinefirma.atlassian.net/rest/api/3');
    const g = await post('/api/admin/global/http-connectors/from-template/preview', {
      werk: 'microsoft-graph',
      variant: 'konto',
      values: {
        tenant: 'firma.onmicrosoft.com',
        client_id: '11111111-2222-3333-4444-555555555555',
        client_secret: 'GRAPH_CLIENT_SECRET',
        test_postfach: 'info@firma.de',
      },
    });
    expect(g.body.data.fill.ok).toBe(true);
    expect(g.body.data.connector.authorizeUrl).toBe(
      'https://login.microsoftonline.com/firma.onmicrosoft.com/oauth2/v2.0/authorize'
    );
    expect(g.body.data.connector.tokenUrl).toContain('/oauth2/v2.0/token');
    // Connected account: arrives without a connection (reason as with the bundle).
    expect(g.body.data.reasons).toEqual(expect.arrayContaining(['oauth2_user', 'operations']));
  });

  it('Vergleich mit einem vorhandenen Connector: neu, geändert, entfallen', async () => {
    const res = await post('/api/admin/apps/5/http-connectors/from-template/preview', {
      werk: 'jira-cloud',
      values: JIRA_WERTE,
      vergleichMit: 9,
    });
    const v = res.body.data.vergleich;
    expect(v.mit).toBe('Jira alt');
    expect(v.gleich).toEqual(['eigener_benutzer']);
    expect(v.entfallen).toEqual(['alt_suche']);
    expect(v.neu).toContain('vorgaenge_suchen');
  });

  it('ein vergebener Name fällt vorher auf', async () => {
    const res = await post('/api/admin/apps/5/http-connectors/from-template/preview', {
      werk: 'jira-cloud',
      values: JIRA_WERTE,
      name: 'Jira alt',
    });
    expect(res.body.data.nameTaken).toBe(true);
  });
});

describe('Anlegen', () => {
  it('ab Werk: inaktiv, ohne Bestätigung, Audit mit Vorlage, Stand und Herkunft', async () => {
    const res = await post('/api/admin/apps/5/http-connectors/from-template', {
      werk: 'jira-cloud',
      values: JIRA_WERTE,
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ id: 77, name: 'Jira Cloud', herkunft: 'werk' });
    const [sql, params] = inserts()[0]!;
    expect(sql).toMatch(/VALUES \(\$1, \$2, \$3, NULL, false, \$4, \$5\)/);
    // Origin on the connector (ADR 0449): kind, template, version — without a skill.
    expect(JSON.parse(String(params[4]))).toEqual({
      art: 'werk',
      vorlage: 'jira-cloud',
      titel: 'Jira Cloud — Vorgänge, Kommentare, Statuswechsel',
      stand: '2026-11-13',
    });
    const config = JSON.parse(String(params[2])) as Record<string, unknown>;
    expect(JSON.stringify(config)).not.toContain('readConfirmed');
    expect(config['auth']).toEqual({
      kind: 'basic',
      userRef: 'jira@firma.de',
      passwordRef: '${secret:db:JIRA_API_TOKEN}',
    });
    const audit = JSON.stringify(audits()[0]![1]);
    expect(audit).toContain('jira-cloud');
    expect(audit).toContain('2026-11-13');
    expect(audit).toContain('werk');
  });

  it('fehlende Werte: nichts wird angelegt', async () => {
    const res = await post('/api/admin/apps/5/http-connectors/from-template', {
      werk: 'jira-cloud',
    });
    expect(res.status).toBe(400);
    expect(res.body.details.missing).toEqual(['site', 'email', 'api_token']);
    expect(inserts()).toHaveLength(0);
  });

  it('eine Datei ist fremd — auch mit der Kennung einer Werksvorlage', async () => {
    const res = await post('/api/admin/apps/5/http-connectors/from-template', {
      template: { ...WERK_JIRA, title: 'Jira (angeblich ab Werk)' },
      values: JIRA_WERTE,
    });
    expect(res.status).toBe(201);
    expect(res.body.data.herkunft).toBe('fremd');
    expect(inserts()[0]![0]).toMatch(/false/);
    expect(JSON.stringify(audits()[0]![1])).toContain('fremd');
  });

  it('eine Empfehlung für den Abruf aus einer Datei heißt „laut Datei“ — ab Werk nicht (N3)', async () => {
    await post('/api/admin/apps/5/http-connectors/from-template', {
      template: WERK_JIRA,
      values: JIRA_WERTE,
    });
    const fremd = JSON.parse(String(inserts()[0]![1][2])) as {
      operations: Array<Record<string, unknown>>;
    };
    expect(
      fremd.operations.find((o) => o['key'] === 'vorgaenge_geaendert_seit')!['pollHintLautDatei']
    ).toBe(true);
    query.mockClear();
    await post('/api/admin/apps/5/http-connectors/from-template', {
      werk: 'jira-cloud',
      values: JIRA_WERTE,
    });
    const werk = JSON.parse(String(inserts()[0]![1][2])) as {
      operations: Array<Record<string, unknown>>;
    };
    expect(
      werk.operations.find((o) => o['key'] === 'vorgaenge_geaendert_seit')!['pollHintLautDatei']
    ).toBeUndefined();
  });

  it('eine Datei mit Lese-Bestätigung oder Geheimnis-Verweis wird abgelehnt, mit Fundstelle', async () => {
    const mitBestaetigung = JSON.parse(JSON.stringify(WERK_JIRA)) as {
      connector: { config: { operations: Array<Record<string, unknown>> } };
    };
    mitBestaetigung.connector.config.operations[0]!['readConfirmed'] = true;
    const a = await post('/api/admin/apps/5/http-connectors/from-template', {
      template: mitBestaetigung,
      values: JIRA_WERTE,
    });
    expect(a.status).toBe(400);
    expect(a.body.code).toBe('IMPORT_FAILED');
    expect(JSON.stringify(a.body.details.vorlageFehler)).toContain('readConfirmed');

    const mitGeheimnis = JSON.parse(JSON.stringify(WERK_JIRA)) as {
      connector: { config: { auth: Record<string, unknown> } };
    };
    mitGeheimnis.connector.config.auth['passwordRef'] = '${secret:db:FREMD}';
    const b = await post('/api/admin/apps/5/http-connectors/from-template', {
      template: mitGeheimnis,
      values: JIRA_WERTE,
    });
    expect(b.status).toBe(400);
    expect(inserts()).toHaveLength(0);
  });

  it('keine Vorlage: klare Meldung', async () => {
    const res = await post('/api/admin/apps/5/http-connectors/from-template/preview', {
      template: { morfiraExport: 1 },
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Not a Morfira connector template/);
  });
});

describe('Export', () => {
  it('aus einer Werksvorlage: Mandant, Postfach, Geheimnis und Hausnetz werden wieder Platzhalter, Quellen reisen mit', async () => {
    const graph = JSON.parse(
      readFileSync(
        join(import.meta.dirname, '../services/http-connectors/vorlagen/werk/microsoft-graph.json'),
        'utf8'
      )
    ) as Record<string, unknown>;
    const { fillConnectorTemplate, connectorTemplateSchema } = await import('@morfira/zod-schemas');
    const t = connectorTemplateSchema.parse(graph);
    const gefuellt = fillConnectorTemplate(t, {
      variant: 'anwendung',
      values: {
        tenant: 'meinbetrieb.onmicrosoft.com',
        client_id: '11111111-2222-3333-4444-555555555555',
        client_secret: 'MEIN_GRAPH_GEHEIMNIS',
        test_postfach: 'buchhaltung@meinbetrieb.de',
      },
    }).config!;
    query.mockImplementation((sql: string) =>
      /SELECT name, config(, herkunft)? FROM app\.application_http_connector WHERE id = \$1/.test(
        sql
      )
        ? Promise.resolve({
            rows: [
              { name: 'Graph Büro', config: { ...gefuellt, allowPrivateHosts: ['10.0.0.5'] } },
            ],
          })
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
    const res = await request(app)
      .get('/api/admin/http-connectors/9/template')
      .set('Authorization', `Bearer ${token}`);
    const text = JSON.stringify(res.body.data.template);
    for (const verboten of [
      'buchhaltung@meinbetrieb.de',
      'meinbetrieb',
      '11111111-2222',
      'MEIN_GRAPH_GEHEIMNIS',
      '10.0.0.5',
    ])
      expect(text, verboten).not.toContain(verboten);
    const tpl = res.body.data.template as {
      connector: { config: Record<string, unknown> };
      sources: unknown[];
      description: string;
    };
    expect(tpl.connector.config['test']).toEqual({
      path: '/users/{{test_postfach}}/mailFolders/inbox',
      method: 'GET',
    });
    expect((tpl.connector.config['auth'] as { tokenUrl: string }).tokenUrl).toBe(
      'https://login.microsoftonline.com/{{tenant}}/oauth2/v2.0/token'
    );
    expect(tpl.sources.length).toBeGreaterThan(0);
    expect(tpl.description).toContain('microsoft-graph');
    expect(res.body.data.befunde).toEqual([]);
  });

  it('ein Connector als Vorlage: Geheimnis und Benutzer als Platzhalter, keine Bestätigung, wieder einlesbar', async () => {
    const res = await request(app)
      .get('/api/admin/http-connectors/9/template')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const text = JSON.stringify(res.body.data.template);
    expect(text).not.toContain('${secret:');
    expect(text).not.toContain('max@firma.de');
    expect(text).not.toContain('readConfirmed');
    expect(res.body.data.befunde).toEqual([]);
    // The file goes through the same import.
    const zurueck = await post('/api/admin/apps/5/http-connectors/from-template/preview', {
      template: res.body.data.template,
      values: {
        api_token: 'JIRA_TOKEN',
        email: 'neu@firma.de',
        site: 'meinefirma',
      },
      name: 'Jira neu',
    });
    expect(zurueck.status).toBe(200);
    expect(zurueck.body.data.herkunft).toBe('fremd');
    expect(zurueck.body.data.fill.ok).toBe(true);
  });
});
