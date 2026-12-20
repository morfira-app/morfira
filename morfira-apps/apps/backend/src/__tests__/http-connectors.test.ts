import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { httpConnectorConfigSchema } from '@morfira/zod-schemas';

const queryMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { applyAuth } = await import('../services/http-connectors/auth.js');
const { response } = await import('./helpers/http-response.js');
const { buildHttpRequest, joinUrl } = await import('../services/http-connectors/build.js');
const { descriptorFromOpenApi } = await import('../services/http-connectors/openapi.js');
const { testHttpConnector, queryHttpConnector } =
  await import('../services/http-connectors/service.js');

// A stub resolver: passes ${secret:…}-style refs straight through to a fixed value, tokens verbatim.
const echo = async (raw: string): Promise<string> => raw.replace(/\$\{secret:[^}]+\}/g, 'SECRET');

describe('applyAuth', () => {
  it('none → no headers/query', async () => {
    expect(await applyAuth({ kind: 'none' }, echo)).toEqual({
      headers: {},
      query: {},
      credentials: [],
    });
  });
  it('bearer → Authorization: Bearer', async () => {
    const r = await applyAuth({ kind: 'bearer', tokenRef: '${secret:db:t}' }, echo);
    expect(r.headers['Authorization']).toBe('Bearer SECRET');
  });
  it('header → custom header', async () => {
    const r = await applyAuth(
      { kind: 'header', name: 'X-Api-Key', valueRef: '${secret:db:k}' },
      echo
    );
    expect(r.headers['X-Api-Key']).toBe('SECRET');
  });
  it('query → query param', async () => {
    const r = await applyAuth({ kind: 'query', name: 'api_key', valueRef: '${secret:db:k}' }, echo);
    expect(r.query['api_key']).toBe('SECRET');
    // The credentials also travel as a list — the build erases them from every display (ADR 0437).
    expect(r.credentials).toEqual(['SECRET']);
  });
  it('basic → base64(user:password)', async () => {
    const r = await applyAuth(
      { kind: 'basic', userRef: 'alice', passwordRef: 'pw' },
      async (v) => v
    );
    expect(r.headers['Authorization']).toBe(`Basic ${Buffer.from('alice:pw').toString('base64')}`);
  });
});

describe('joinUrl', () => {
  it('joins base + relative path, tolerating slashes', () => {
    expect(joinUrl('https://api.x.com', 'v1/items')).toBe('https://api.x.com/v1/items');
    expect(joinUrl('https://api.x.com/', '/v1/items')).toBe('https://api.x.com/v1/items');
    expect(joinUrl('https://api.x.com', '')).toBe('https://api.x.com');
  });
  it('an absolute path overrides the base only on the same origin (ADR 0164)', () => {
    expect(joinUrl('https://api.x.com/v1', 'https://api.x.com/v1/items?page=2')).toBe(
      'https://api.x.com/v1/items?page=2'
    );
    expect(() => joinUrl('https://api.x.com', 'https://other.com/y')).toThrow(/own host/);
    expect(() => joinUrl('https://api.x.com', 'http://api.x.com/y')).toThrow(/own host/);
  });
});

describe('buildHttpRequest', () => {
  const cfg: HttpConnectorConfig = {
    baseUrl: 'https://api.x.com',
    defaultHeaders: { Accept: 'application/json' },
    auth: { kind: 'bearer', tokenRef: '${secret:db:t}' },
  };

  it('merges base URL, default headers and auth; auth wins', async () => {
    const req = await buildHttpRequest(cfg, { path: '/items' }, echo);
    expect(req.url).toBe('https://api.x.com/items');
    expect(req.method).toBe('GET');
    expect(req.headers['Accept']).toBe('application/json');
    expect(req.headers['Authorization']).toBe('Bearer SECRET');
  });

  it('forwardEndUser: Identität nur mit Schalter und nur mit angemeldetem Nutzer', async () => {
    // Core enforces its permissions on Knowledge fail-closed — without
    // these headers a call sees only public content. The switch is opt-in per connector, because
    // the name and groups of one's own users do not belong on a third-party host.
    const { runWithEndUser } = await import('../services/ai/end-user-context.js');
    const an: HttpConnectorConfig = {
      baseUrl: 'http://core-backend:8000',
      auth: { kind: 'none' },
      forwardEndUser: true,
    };

    const mit = await runWithEndUser(
      { username: 'anna', groups: ['finance', 'hr'], language: 'en' },
      () => buildHttpRequest(an, { path: '/api/v1/notes' }, echo)
    );
    expect(mit.headers['X-End-User']).toBe('anna');
    expect(mit.headers['X-End-User-Groups']).toBe('finance,hr');
    // The person's language travels along (AP9, Core ADR-112); old Cores ignore it.
    expect(mit.headers['X-End-User-Language']).toBe('en');

    // Without a signed-in user, Apps claims no identity (instead of speaking with server permissions).
    const ohneNutzer = await buildHttpRequest(an, { path: '/api/v1/notes' }, echo);
    expect(ohneNutzer.headers['X-End-User']).toBeUndefined();

    // And without the switch it stays silent, even when someone is signed in.
    const aus: HttpConnectorConfig = { ...an, forwardEndUser: false };
    const stumm = await runWithEndUser({ username: 'anna', groups: [] }, () =>
      buildHttpRequest(aus, { path: '/api/v1/notes' }, echo)
    );
    expect(stumm.headers['X-End-User']).toBeUndefined();
  });

  it('appends auth query params and serializes a POST body', async () => {
    const qcfg: HttpConnectorConfig = {
      baseUrl: 'https://api.x.com',
      auth: { kind: 'query', name: 'key', valueRef: '${secret:db:k}' },
    };
    const req = await buildHttpRequest(
      qcfg,
      { path: 'search', method: 'POST', body: { q: 1 } },
      echo
    );
    expect(req.url).toBe('https://api.x.com/search?key=SECRET');
    expect(req.method).toBe('POST');
    expect(req.body).toBe('{"q":1}');
    expect(req.headers['Content-Type']).toBe('application/json');
  });

  it('resolves templates in the POST body, not just in URL and headers', async () => {
    // The body was the only part of the request that was serialized literally. A POST data
    // source with `{"collection": "${app.COLLECTION}"}` sent the token as text — and the error
    // only arose at the receiver, far away from its cause.
    const req = await buildHttpRequest(
      { baseUrl: 'https://api.x.com', auth: { kind: 'none' } },
      {
        path: 'notes/daily',
        method: 'POST',
        body: { collection: '${secret:db:c}', tief: { liste: ['${secret:db:c}', 7, null] } },
      },
      echo
    );
    expect(req.body).toBe('{"collection":"SECRET","tief":{"liste":["SECRET",7,null]}}');
  });
});

describe('descriptorFromOpenApi', () => {
  it('derives baseUrl, bearer auth and a test path', () => {
    const { config } = descriptorFromOpenApi({
      servers: [{ url: 'https://api.x.com' }],
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
      paths: { '/health': { get: {} }, '/items/{id}': { get: {} } },
    });
    expect(config.baseUrl).toBe('https://api.x.com');
    expect(config.auth).toEqual({ kind: 'bearer', tokenRef: '${secret:db:bearerauth_token}' });
    expect(config.test).toEqual({ path: '/health', method: 'GET' });
  });

  it('maps apiKey (header/query) and basic; secrets are placeholders only', () => {
    const header = descriptorFromOpenApi({
      components: { securitySchemes: { k: { type: 'apiKey', in: 'header', name: 'X-Api-Key' } } },
    }).config.auth;
    expect(header).toEqual({ kind: 'header', name: 'X-Api-Key', valueRef: '${secret:db:k_key}' });

    const basic = descriptorFromOpenApi({
      components: { securitySchemes: { b: { type: 'http', scheme: 'basic' } } },
    }).config.auth;
    expect(basic).toEqual({
      kind: 'basic',
      userRef: '${secret:db:b_user}',
      passwordRef: '${secret:db:b_password}',
    });
  });

  it('warns when the base URL is missing and on unsupported (OAuth2) schemes', () => {
    const r = descriptorFromOpenApi({
      components: { securitySchemes: { o: { type: 'oauth2' } } },
    });
    expect(r.config.baseUrl).toBe('');
    expect(r.warnings.length).toBeGreaterThanOrEqual(2);
    expect(r.config.auth).toEqual({ kind: 'none' });
  });

  it('oauth2 mit clientCredentials ergibt oauth2_client: Token-Adresse und Scopes aus der Spec (ADR 0435)', () => {
    const r = descriptorFromOpenApi({
      servers: [{ url: 'https://graph.example/v1.0' }],
      components: {
        securitySchemes: {
          'Azure AD': {
            type: 'oauth2',
            flows: {
              clientCredentials: {
                tokenUrl: 'https://login.example/tenant/oauth2/v2.0/token',
                scopes: { 'https://graph.example/.default': 'alles', 'mail.read': 'Mail' },
              },
            },
          },
        },
      },
    });
    expect(r.config.auth).toEqual({
      kind: 'oauth2_client',
      tokenUrl: 'https://login.example/tenant/oauth2/v2.0/token',
      clientIdRef: '${secret:db:azure_ad_client_id}',
      clientSecretRef: '${secret:db:azure_ad_client_secret}',
      scope: 'https://graph.example/.default mail.read',
    });
    expect(r.warnings).toEqual([]);
    // The draft is a valid descriptor — the human only adds the secrets.
    expect(httpConnectorConfigSchema.safeParse(r.config).success).toBe(true);
  });

  it('eine relative Token-Adresse gilt gegen servers[0].url', () => {
    const r = descriptorFromOpenApi({
      servers: [{ url: 'https://api.example/v2/' }],
      components: {
        securitySchemes: {
          o: {
            type: 'oauth2',
            flows: { clientCredentials: { tokenUrl: 'oauth/token', scopes: {} } },
          },
        },
      },
    });
    expect(r.config.auth).toMatchObject({ tokenUrl: 'https://api.example/v2/oauth/token' });
    expect(r.config.auth).not.toHaveProperty('scope');
  });

  it('andere Flows bleiben eine Warnung, die den Flow beim Namen nennt', () => {
    const nurCode = descriptorFromOpenApi({
      servers: [{ url: 'https://x.example' }],
      components: {
        securitySchemes: {
          o: {
            type: 'oauth2',
            flows: { authorizationCode: { authorizationUrl: 'a', tokenUrl: 'b', scopes: {} } },
          },
        },
      },
    });
    // Since ADR 0442: Authorization Code becomes `oauth2_user` (connecting is done by a human).
    expect(nurCode.config.auth).toEqual({
      kind: 'oauth2_user',
      authorizeUrl: 'https://x.example/a',
      tokenUrl: 'https://x.example/b',
      clientIdRef: '${app.o_client_id}',
      clientSecretRef: '${secret:db:o_client_secret}',
    });
    expect(nurCode.warnings.join(' ')).toMatch(/Authorization Code taken over/);
    expect(httpConnectorConfigSchema.safeParse(nurCode.config).success).toBe(true);

    const nurImplicit = descriptorFromOpenApi({
      servers: [{ url: 'https://x.example' }],
      components: {
        securitySchemes: { o: { type: 'oauth2', flows: { implicit: { authorizationUrl: 'a' } } } },
      },
    });
    expect(nurImplicit.config.auth).toEqual({ kind: 'none' });
    expect(nurImplicit.warnings.join(' ')).toMatch(/Implicit \(implicit\)/);

    const gemischt = descriptorFromOpenApi({
      servers: [{ url: 'https://x.example' }],
      components: {
        securitySchemes: {
          o: {
            type: 'oauth2',
            flows: {
              implicit: { authorizationUrl: 'a', scopes: {} },
              clientCredentials: { tokenUrl: 'https://x.example/token', scopes: {} },
            },
          },
        },
      },
    });
    expect(gemischt.config.auth.kind).toBe('oauth2_client');
    expect(gemischt.warnings.join(' ')).toMatch(/Implicit \(implicit\)/);
  });
});

describe('testHttpConnector', () => {
  beforeEach(() => {
    queryMock.mockReset();
    vi.restoreAllMocks();
  });

  function mockConnector(config: HttpConnectorConfig, vars: Record<string, string> = {}) {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 1, app_id: 1, name: 'c', config, is_active: true }],
    });
    // F3: the test additionally loads the app variables for the token resolution of the base URL.
    queryMock.mockResolvedValueOnce({
      rows: Object.entries(vars).map(([key, value]) => ({ key, value })),
    });
  }

  it('reports ok when the response matches (2xx by default)', async () => {
    mockConnector({ baseUrl: 'https://93.184.216.34/health', auth: { kind: 'none' } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200, ok: true }));
    const res = await testHttpConnector(1, 1);
    expect(res).toEqual({ ok: true, status: 200, stage: 'request' });
  });

  it('reports not ok when the status differs from expectStatus', async () => {
    mockConnector({
      baseUrl: 'https://93.184.216.34/',
      auth: { kind: 'none' },
      test: { expectStatus: 204 },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200, ok: true }));
    const res = await testHttpConnector(1, 1);
    expect(res).toEqual({ ok: false, status: 200, stage: 'request' });
  });

  it('throws a 404 when the connector does not exist', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    await expect(testHttpConnector(1, 999)).rejects.toThrow();
  });

  it('resolves a tokenized base URL from app variables (F3)', async () => {
    mockConnector(
      { baseUrl: '${app.core_base_url}/health', auth: { kind: 'none' } },
      { core_base_url: 'https://93.184.216.34' }
    );
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, ok: true });
    vi.stubGlobal('fetch', fetchMock);
    const res = await testHttpConnector(1, 1);
    expect(res).toEqual({ ok: true, status: 200, stage: 'request' });
    expect(fetchMock).toHaveBeenCalledWith('https://93.184.216.34/health', expect.anything());
  });
});

describe('queryHttpConnector (read-only GET)', () => {
  beforeEach(() => {
    queryMock.mockReset();
    vi.restoreAllMocks();
  });

  function mockConnector(config: HttpConnectorConfig) {
    queryMock.mockResolvedValueOnce({
      rows: [{ id: 1, app_id: 1, name: 'c', config, is_active: true }],
    });
  }

  it('performs a GET at base+path with query params and returns rows', async () => {
    mockConnector({ baseUrl: 'https://93.184.216.34', auth: { kind: 'none' } });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(response({ status: 200, body: JSON.stringify([{ id: 1 }]) }));
    vi.stubGlobal('fetch', fetchMock);
    const rows = await queryHttpConnector(1, 1, { path: '/items', query: { q: 'x' } });
    expect(rows).toEqual([{ id: 1 }]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://93.184.216.34/items?q=x');
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('GET');
  });

  it('extracts a nested array via rootPath and caps huge responses', async () => {
    mockConnector({ baseUrl: 'https://93.184.216.34', auth: { kind: 'none' } });
    const many = Array.from({ length: 500 }, (_, i) => ({ i }));
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response({ status: 200, body: JSON.stringify({ data: { items: many } }) })
        )
    );
    const rows = await queryHttpConnector(1, 1, { rootPath: 'data.items' });
    expect(rows.length).toBe(200); // MAX_HTTP_ROWS cap
    expect(rows[0]).toEqual({ i: 0 });
  });

  it('errors on a non-2xx response', async () => {
    mockConnector({ baseUrl: 'https://93.184.216.34', auth: { kind: 'none' } });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    );
    await expect(queryHttpConnector(1, 1, {})).rejects.toThrow();
  });
});
