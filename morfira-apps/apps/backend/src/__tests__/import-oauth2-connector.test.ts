import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AppBundle, HttpConnectorConfig } from '@morfira/zod-schemas';
import { appBundleSchema, httpConnectorConfigSchema } from '@morfira/zod-schemas';

/**
 * An imported connector with OAuth2 (ADR 0435) follows the same rules as any other (ADR 0174): a
 * secret outside the app ⇒ inactive. New is the **second destination** a secret goes to — the
 * token address; preview and follow-up question name it. And the connector travels completely
 * through the bundle: export and import return the same descriptor, without the secret.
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
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../middleware/rbac.js', async (orig) => ({
  ...(await orig<typeof import('../middleware/rbac.js')>()),
  grantOwnerRole: vi.fn(),
}));

const { importApp, exportApp } = await import('../services/app-transfer.js');
const { planImportDeactivations, buildImportPreview } =
  await import('../services/import-vertrauen.js');
const { aktivierungsBefund } = await import('../services/http-connectors/aktivierung.js');

const GLOBAL_KEY = 'GRAPH_SECRET';
const TOKEN_URL = 'https://login.example/tenant/oauth2/v2.0/token';

const oauth = (secret: string): HttpConnectorConfig => ({
  baseUrl: 'https://graph.example/v1.0',
  auth: {
    kind: 'oauth2_client',
    tokenUrl: TOKEN_URL,
    clientIdRef: 'client-123',
    clientSecretRef: secret,
    scope: 'https://graph.example/.default',
    tokenParams: { resource: 'https://graph.example' },
    clientAuth: 'client_secret_basic',
  },
});

const BUENDEL = {
  morfiraExport: 1,
  application: { slug: 'graph', name: 'Graph' },
  httpConnectors: [
    { name: 'graph-env', config: oauth('${secret:env:APP_SECRET_GRAPH}') },
    { name: 'graph-global', config: oauth(`\${secret:db:${GLOBAL_KEY}}`) },
    { name: 'graph-eigen', config: oauth('${secret:db:NUR_IN_DER_APP}') },
  ],
  pages: [{ slug: 'start', meta: { title: 'Start' }, elements: [] }],
} as unknown as AppBundle;

let inserts: Array<{ sql: string; values: unknown[] }> = [];

beforeEach(() => {
  inserts = [];
  clientQuery.mockReset().mockImplementation(async (sql: string, values: unknown[] = []) => {
    const s = String(sql);
    if (s.includes('INSERT INTO')) inserts.push({ sql: s, values });
    if (s.includes('FROM app.application_secret WHERE app_id IS NULL')) {
      return { rows: [{ key: GLOBAL_KEY }], rowCount: 1 };
    }
    if (s.includes('SELECT 1 FROM app.application')) return { rows: [{ x: 1 }], rowCount: 1 };
    if (s.includes('INSERT INTO') && s.includes('RETURNING id'))
      return { rows: [{ id: 7 }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  poolQuery.mockReset().mockImplementation(async (sql: string) => {
    if (String(sql).includes('FROM app.application_secret WHERE app_id IS NULL')) {
      return { rows: [{ key: GLOBAL_KEY }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
});

function connectorInsert(name: string): { config: unknown; isActive: unknown } {
  const i = inserts.find(
    (a) => a.sql.includes('INSERT INTO app.application_http_connector') && a.values.includes(name)
  );
  expect(i, `${name} nicht angelegt`).toBeDefined();
  return { config: JSON.parse(String(i!.values[2])), isActive: i!.values[4] };
}

describe('Import-Vertrauen für oauth2_client', () => {
  it('ein Client-Geheimnis der Instanz (env: oder globaler db:-Schlüssel) ⇒ inaktiv', () => {
    const plan = planImportDeactivations(BUENDEL, 'file', new Set([GLOBAL_KEY]));
    expect(plan.map((d) => `${d.name}:${d.reasons.join('+')}`).sort()).toEqual([
      'graph-env:instance_secret',
      'graph-global:instance_secret',
    ]);
  });

  it('der Import legt sie so an — und den mit eigenem Geheimnis aktiv', async () => {
    await importApp(BUENDEL, { username: 'admin' });
    expect(connectorInsert('graph-env').isActive).toBe(false);
    expect(connectorInsert('graph-global').isActive).toBe(false);
    expect(connectorInsert('graph-eigen').isActive).toBe(true);
  });

  it('die Vorschau nennt die Token-Adresse als zweites Ziel des Geheimnisses', () => {
    const p = buildImportPreview(BUENDEL, 'file', new Set([GLOBAL_KEY]));
    const http = p.connectors.filter((c) => c.kind === 'http');
    expect(http.map((c) => c.tokenUrl)).toEqual([TOKEN_URL, TOKEN_URL, TOKEN_URL]);
    expect(http[0]!.target).toBe('https://graph.example/v1.0');
  });

  it('die Rückfrage beim Aktivieren nennt die Token-Adresse', () => {
    const b = aktivierungsBefund(
      {
        id: 3,
        name: 'graph-eigen',
        config: oauth('${secret:db:NUR_IN_DER_APP}'),
        secret_ref: null,
      },
      new Set(['NUR_IN_DER_APP']),
      new Set()
    );
    expect(b.beschreibung).toContain('Anmeldung: oauth2_client');
    expect(b.beschreibung).toContain(`Token-Adresse ${TOKEN_URL}`);
  });
});

describe('Bündel-Rundreise eines OAuth2-Connectors', () => {
  it('Export → Datei → Import gibt denselben Deskriptor zurück, ohne Geheimnis', async () => {
    const config = oauth('${secret:db:NUR_IN_DER_APP}');
    poolQuery.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM app.application WHERE id')) {
        return { rows: [{ slug: 'graph', name: 'Graph', meta: {}, db_schema: 'app_graph' }] };
      }
      if (s.includes('FROM app.application_http_connector WHERE app_id')) {
        return {
          rows: [{ id: 5, name: 'graph', config, secret_ref: null, is_active: true }],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const exportiert = await exportApp(1);
    const datei = JSON.stringify(exportiert);
    expect(datei).toContain('oauth2_client');
    expect(datei).not.toMatch(/client_secret=/);

    const wieder = appBundleSchema.parse(JSON.parse(datei));
    await importApp(wieder, { username: 'admin' });
    const angelegt = connectorInsert('graph');
    expect(angelegt.config).toEqual(config);
    expect(httpConnectorConfigSchema.parse(angelegt.config)).toEqual(config);
  });
});

describe('Verbundenes Konto (oauth2_user, ADR 0442): reist ohne Verbindung, kommt inaktiv an', () => {
  const AUTHORIZE_URL = 'https://login.example/tenant/oauth2/v2.0/authorize';
  const user: HttpConnectorConfig = {
    baseUrl: 'https://graph.example/v1.0',
    auth: {
      kind: 'oauth2_user',
      authorizeUrl: AUTHORIZE_URL,
      tokenUrl: TOKEN_URL,
      clientIdRef: 'client-123',
      clientSecretRef: '${secret:db:NUR_IN_DER_APP}',
      scope: 'openid offline_access Mail.Read',
    },
  };
  const BUENDEL_USER = {
    morfiraExport: 1,
    application: { slug: 'konto', name: 'Konto' },
    httpConnectors: [{ name: 'postfach', config: user }],
    pages: [{ slug: 'start', meta: { title: 'Start' }, elements: [] }],
  } as unknown as AppBundle;

  it('auch mit eigenem Geheimnis ⇒ inaktiv (Grund: verbundenes Konto)', async () => {
    const plan = planImportDeactivations(BUENDEL_USER, 'file', new Set());
    expect(plan).toEqual([{ kind: 'http_connector', name: 'postfach', reasons: ['oauth2_user'] }]);
    await importApp(BUENDEL_USER, { username: 'admin' });
    expect(connectorInsert('postfach').isActive).toBe(false);
    // Nothing about a connection is created — the import does not know it.
    expect(inserts.some((i) => i.sql.includes('application_http_connector_oauth'))).toBe(false);
  });

  it('die Vorschau nennt Autorisierungs- und Token-Adresse; die Rückfrage das Verbinden im Browser', () => {
    const p = buildImportPreview(BUENDEL_USER, 'file', new Set());
    expect(p.connectors[0]).toMatchObject({ authorizeUrl: AUTHORIZE_URL, tokenUrl: TOKEN_URL });
    const b = aktivierungsBefund(
      { id: 3, name: 'postfach', config: user, secret_ref: null },
      new Set(['NUR_IN_DER_APP']),
      new Set()
    );
    expect(b.beschreibung).toContain('Anmeldung: oauth2_user');
    expect(b.beschreibung).toContain(`Token-Adresse ${TOKEN_URL}`);
    expect(b.beschreibung).toContain(AUTHORIZE_URL);
  });

  it('Widerrufs-Adresse und Aussteller werden genannt; ein öffentlicher Client schickt kein Geheimnis (K9)', () => {
    const oeffentlich: HttpConnectorConfig = {
      ...user,
      auth: {
        kind: 'oauth2_user',
        authorizeUrl: AUTHORIZE_URL,
        tokenUrl: TOKEN_URL,
        revocationUrl: 'https://login.example/revoke',
        issuer: 'https://login.example',
        clientIdRef: 'client-123',
      },
    };
    const bundle = {
      ...BUENDEL_USER,
      httpConnectors: [{ name: 'postfach', config: oeffentlich }],
    } as unknown as AppBundle;
    const p = buildImportPreview(bundle, 'file', new Set());
    expect(p.connectors[0]).toMatchObject({ revocationUrl: 'https://login.example/revoke' });
    expect(p.connectors[0]).not.toHaveProperty('tokenUrl');
    // N8: the token address of the public client and the issuer are still there.
    expect(p.connectors[0]).toMatchObject({
      publicTokenUrl: TOKEN_URL,
      issuer: 'https://login.example',
    });
    const b = aktivierungsBefund(
      { id: 3, name: 'postfach', config: oeffentlich, secret_ref: null },
      new Set(),
      new Set()
    );
    expect(b.beschreibung).toContain('öffentlicher Client, kein Geheimnis');
    expect(b.beschreibung).toContain('Widerrufs-Adresse https://login.example/revoke');
    expect(b.beschreibung).toContain('erwarteter Aussteller https://login.example');
    expect(b.beschreibung).not.toContain('Geheimnis geht an die Token-Adresse');
  });

  it('eine ungültige Deklaration (Widerrufs-Adresse auf fremdem Host) lehnt der Import mit Fundstelle ab', async () => {
    const fremd = {
      ...BUENDEL_USER,
      httpConnectors: [
        {
          name: 'postfach',
          config: {
            ...user,
            auth: {
              ...(user.auth as Record<string, unknown>),
              revocationUrl: 'https://boese.example/revoke',
            },
          },
        },
      ],
    } as unknown as AppBundle;
    const p = buildImportPreview(fremd, 'file', new Set());
    expect(p.kontoFehler).toEqual({ connector: 'postfach', path: ['auth', 'revocationUrl'] });
    await expect(importApp(fremd, { username: 'admin' })).rejects.toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      details: { kontoFehler: { connector: 'postfach' } },
    });
    expect(inserts.some((i) => i.sql.includes('INSERT INTO app.application_http_connector'))).toBe(
      false
    );
  });

  it('der Export liest die Verbindung nie', async () => {
    poolQuery.mockImplementation(async (sql: string) => {
      const s = String(sql);
      if (s.includes('FROM app.application WHERE id')) {
        return { rows: [{ slug: 'konto', name: 'Konto', meta: {}, db_schema: 'app_konto' }] };
      }
      if (s.includes('FROM app.application_http_connector WHERE app_id')) {
        return {
          rows: [{ id: 5, name: 'postfach', config: user, secret_ref: null, is_active: true }],
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const datei = JSON.stringify(await exportApp(1));
    expect(datei).toContain('oauth2_user');
    const gelesen = poolQuery.mock.calls.map((c) => String(c[0])).join('\n');
    expect(gelesen).not.toContain('application_http_connector_oauth');
    expect(datei).not.toMatch(/refresh_token|ciphertext/);
  });
});
