import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import {
  connectorCallStepSchema,
  httpRequestStepSchema,
  workflowConnectorCallStepSchema,
  workflowHttpRequestStepSchema,
} from '@morfira/zod-schemas';

/**
 * **Every entry point that uses a connector can do OAuth2** (ADR 0435).
 *
 * The core pattern of earlier security findings in this repo was "protection armed at only one entry point"
 * (ADR 0170): one path was hardened, the others called past it. A sign-in type that
 * only the test button masters would be the same mistake with the opposite sign — at every other
 * entry point the request would go out without sign-in (or break off).
 *
 * Two halves:
 *  1. **Behavior** — every known entry point sends the fetched token as a bearer with an `oauth2_client`
 *     connector, and the client secret goes only to the token address.
 *  2. **Construction** — `applyAuth` is called only in `build.ts`, `buildHttpRequest` only from the files
 *     checked here, and the connector service sends only via `sendViaConnector`. A new
 *     entry point that builds past `buildHttpRequest` shows up here — and must go into the list.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const service = await import('../services/http-connectors/service.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const { runDataSourceQuery } = await import('../services/data-source.js');
const { runPagedApiQuery } = await import('../services/data-source-api-page.js');
const { buildApiRequest } = await import('../services/data-sources/sources/api-request.js');
const { callHttpConnectorTool } = await import('../mcp/read-tools.js');
await import('../services/actions/steps-io.js');
await import('../services/workflows/steps.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { response } = await import('./helpers/http-response.js');

const BASIS = 'https://93.184.216.34';
const TOKEN_URL = 'https://93.184.216.35/oauth2/token';
const GEHEIMNIS = 'client-geheimnis-xyz';
const TOKEN = 'zugriffstoken-abc';

const config: HttpConnectorConfig = {
  baseUrl: BASIS,
  // An operation for `connector_call` (ADR 0440) — the step builds via `runHttpStep`.
  operations: [
    {
      key: 'items_lesen',
      label: 'Items',
      effect: 'read',
      method: 'GET',
      path: '/items',
      params: [{ key: 'q', in: 'query', type: 'text' }],
    },
  ],
  auth: {
    kind: 'oauth2_client',
    tokenUrl: TOKEN_URL,
    clientIdRef: 'morfira-client',
    clientSecretRef: '${secret:env:APP_SECRET_OAUTH_CLIENT}',
    scope: 'api.read',
  },
};

/** The connector that the database returns — `oauth2_client`, in the second block `oauth2_user`. */
let aktuelleConfig: HttpConnectorConfig = config;

const saved = process.env['APP_SECRET_OAUTH_CLIENT'];
beforeEach(() => {
  process.env['APP_SECRET_OAUTH_CLIENT'] = GEHEIMNIS;
  aktuelleConfig = config;
  resetOAuth2TokenCache();
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string) =>
    Promise.resolve(
      /application_http_connector/.test(sql)
        ? { rows: [{ id: 5, app_id: 1, name: 'graph', config: aktuelleConfig, is_active: true }] }
        : { rows: [], rowCount: 0 }
    )
  );
});
afterEach(() => {
  if (saved === undefined) delete process.env['APP_SECRET_OAUTH_CLIENT'];
  else process.env['APP_SECRET_OAUTH_CLIENT'] = saved;
  vi.unstubAllGlobals();
});

type Init = { headers?: Record<string, string>; body?: unknown };

/** Token address answers with a token, everything else with `[]`. */
function fetchStub() {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(
      String(url) === TOKEN_URL
        ? response({
            status: 200,
            body: JSON.stringify({ access_token: TOKEN, token_type: 'Bearer', expires_in: 3600 }),
            contentType: 'application/json',
          })
        : response({ status: 200, body: '[]', contentType: 'application/json' })
    )
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Checks what went to the interface and what went to the token address. */
function pruefe(fetchMock: ReturnType<typeof fetchStub>) {
  const calls = fetchMock.mock.calls as unknown as Array<[string, Init]>;
  const tokenCalls = calls.filter(([u]) => String(u) === TOKEN_URL);
  const apiCalls = calls.filter(([u]) => String(u).startsWith(BASIS));
  expect(tokenCalls, 'genau ein Token-Abruf').toHaveLength(1);
  expect(apiCalls.length, 'die Schnittstelle wurde gefragt').toBeGreaterThan(0);
  for (const [, init] of apiCalls) {
    expect(init.headers?.['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(JSON.stringify(init)).not.toContain(GEHEIMNIS);
  }
  expect(String(tokenCalls[0]![1].body)).toContain(`client_secret=${GEHEIMNIS}`);
  expect(JSON.stringify(tokenCalls[0]![1])).not.toContain(TOKEN);
}

function ctx() {
  const context = buildSystemContextTree({ appId: 1, username: 'tester', isAdmin: true });
  context.vars = {};
  return context;
}

describe('Jeder Connector-Eingang schickt den geholten Token (ADR 0435)', () => {
  it('api-Datenquelle (Seiten-Load, Probelauf, Assistent `test_data_source`)', async () => {
    const f = fetchStub();
    await runDataSourceQuery(
      { type: 'api', httpConnectorId: 5, endpoint: '/items' },
      ctx(),
      true,
      false,
      true
    );
    pruefe(f);
  });

  it('api-Datenquelle mit Server-Paging', async () => {
    const f = fetchStub();
    await runPagedApiQuery({ type: 'api', httpConnectorId: 5, endpoint: '/items' }, ctx(), true, {
      limit: 10,
      offset: 0,
    });
    pruefe(f);
  });

  it('api-Datenquelle über eine Operation (ADR 0443) — Laden und Server-Paging', async () => {
    const f = fetchStub();
    const ds = { type: 'api', httpConnectorId: 5, operation: 'items_lesen', params: { q: 'x' } };
    await runDataSourceQuery(ds, ctx(), true, false, true);
    await runPagedApiQuery(ds, ctx(), true, { limit: 10, offset: 0 });
    pruefe(f);
  });

  it('SSE-Proxy baut seine Anfrage über buildApiRequest', async () => {
    const f = fetchStub();
    const built = await buildApiRequest(
      { type: 'sse', httpConnectorId: 5, endpoint: '/events' },
      ctx(),
      true
    );
    expect(built?.headers['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(f.mock.calls.filter(([u]) => String(u) === TOKEN_URL)).toHaveLength(1);
  });

  it('Aktions-Schritt http_request', async () => {
    const f = fetchStub();
    const step = httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: '/items',
      httpConnectorId: 5,
    });
    const context = ctx();
    await getStepHandler('http_request')!(step, {
      context,
      vars: {},
      isAdmin: true,
    } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1]);
    pruefe(f);
  });

  it('Workflow-Schritt http_request', async () => {
    const f = fetchStub();
    const step = workflowHttpRequestStepSchema.parse({
      id: 's1',
      type: 'http_request',
      method: 'GET',
      url: '/items',
      httpConnectorId: 5,
      targetAppId: 1,
    });
    await getWorkflowStepHandler('http_request')!(step, {
      context: ctx(),
      vars: {},
      signal: new AbortController().signal,
    } as unknown as Parameters<NonNullable<ReturnType<typeof getWorkflowStepHandler>>>[1]);
    pruefe(f);
  });

  it('Aktions-Schritt connector_call (ADR 0440)', async () => {
    const f = fetchStub();
    const step = connectorCallStepSchema.parse({
      type: 'connector_call',
      httpConnectorId: 5,
      operation: 'items_lesen',
      params: { q: 'x' },
    });
    await getStepHandler('connector_call')!(step, {
      context: ctx(),
      vars: {},
      isAdmin: true,
    } as unknown as Parameters<NonNullable<ReturnType<typeof getStepHandler>>>[1]);
    pruefe(f);
  });

  it('Workflow-Schritt connector_call (ADR 0440)', async () => {
    const f = fetchStub();
    const step = workflowConnectorCallStepSchema.parse({
      id: 's1',
      type: 'connector_call',
      httpConnectorId: 5,
      operation: 'items_lesen',
      targetAppId: 1,
    });
    await getWorkflowStepHandler('connector_call')!(step, {
      context: ctx(),
      vars: {},
      signal: new AbortController().signal,
    } as unknown as Parameters<NonNullable<ReturnType<typeof getWorkflowStepHandler>>>[1]);
    pruefe(f);
  });

  it('Probelauf einer Operation in der Verwaltung (probeOperation)', async () => {
    const f = fetchStub();
    const { probeOperation } = await import('../services/connector-call.js');
    const r = await probeOperation(
      { id: 5, appId: 1, name: 'graph', isActive: true },
      config.operations![0]!,
      {},
      { username: 'admin' }
    );
    expect(r).toMatchObject({ ok: true, sent: true, status: 200 });
    pruefe(f);
  });

  it('Test-Knopf des Connectors', async () => {
    const f = fetchStub();
    const res = await service.testHttpConnector(1, 5);
    expect(res).toEqual({ ok: true, status: 200, stage: 'request' });
    pruefe(f);
  });

  it('MCP-Werkzeug apps_call_http_connector (queryHttpConnector)', async () => {
    const f = fetchStub();
    await service.queryHttpConnector(1, 5, { path: '/items' });
    pruefe(f);
    expect(typeof callHttpConnectorTool).toBe('function');
  });

  it('Bild-Abruf (fetchHttpConnectorBytes)', async () => {
    const f = fetchStub();
    await service.fetchHttpConnectorBytes(1, 5, '/bild.png');
    pruefe(f);
  });

  it('Byte-Upload (postHttpConnectorBytes)', async () => {
    const f = fetchStub();
    await service.postHttpConnectorBytes(1, 5, '/upload', {}, new Uint8Array([1, 2]), 'image/png');
    pruefe(f);
  });

  it('JSON-Abruf der Wissens-Fassade (fetchHttpConnectorJson)', async () => {
    const f = fetchStub();
    await service.fetchHttpConnectorJson(1, 5, '/suche');
    pruefe(f);
  });

  it('knowledge_check, Notizbuch, Interview, Abdeckung (requestHttpConnectorJson)', async () => {
    const f = fetchStub();
    await service.requestHttpConnectorJson(1, 5, { method: 'PUT', path: '/notiz', body: { a: 1 } });
    pruefe(f);
  });
});

// ── The same with a connected account (oauth2_user, ADR 0442) ─────────────────────────────────

const { setOAuth2UserStore } = await import('../services/http-connectors/oauth2-user.js');
const { encryptSecret } = await import('../services/secrets/crypto.js');
const { testSpeicher } = await import('./helpers/oauth2-user-speicher.js');

const ERNEUERUNG = 'erneuerungstoken-der-verbindung-42';
const userConfig: HttpConnectorConfig = {
  baseUrl: BASIS,
  // The same operation as above — `connector_call` and the test run (ADR 0439/0440).
  operations: config.operations!,
  auth: {
    kind: 'oauth2_user',
    authorizeUrl: 'https://93.184.216.35/authorize',
    tokenUrl: TOKEN_URL,
    clientIdRef: 'morfira-client',
    clientSecretRef: '${secret:env:APP_SECRET_OAUTH_CLIENT}',
  },
};

/** The entry points once more, as a list — each builds via `buildHttpRequest`. */
const EINGAENGE: Array<[string, () => Promise<unknown>]> = [
  [
    'api-Datenquelle',
    () =>
      runDataSourceQuery(
        { type: 'api', httpConnectorId: 5, endpoint: '/items' },
        ctx(),
        true,
        false,
        true
      ),
  ],
  [
    'api-Datenquelle mit Server-Paging',
    () =>
      runPagedApiQuery({ type: 'api', httpConnectorId: 5, endpoint: '/items' }, ctx(), true, {
        limit: 10,
        offset: 0,
      }),
  ],
  [
    // An operation as a source (ADR 0443): connected like every entry point, clearly failed when unconnected.
    'api-Datenquelle über eine Operation',
    () =>
      runDataSourceQuery(
        { type: 'api', httpConnectorId: 5, operation: 'items_lesen', params: { q: 'x' } },
        ctx(),
        true,
        false,
        true
      ),
  ],
  [
    'Server-Paging einer Operation',
    () =>
      runPagedApiQuery(
        { type: 'api', httpConnectorId: 5, operation: 'items_lesen', params: {} },
        ctx(),
        true,
        { limit: 10, offset: 0 }
      ),
  ],
  [
    'Aktions-Schritt http_request',
    () =>
      getStepHandler('http_request')!(
        httpRequestStepSchema.parse({
          type: 'http_request',
          method: 'GET',
          url: '/items',
          httpConnectorId: 5,
        }),
        { context: ctx(), vars: {}, isAdmin: true } as unknown as Parameters<
          NonNullable<ReturnType<typeof getStepHandler>>
        >[1]
      ),
  ],
  [
    'Workflow-Schritt http_request',
    () =>
      getWorkflowStepHandler('http_request')!(
        workflowHttpRequestStepSchema.parse({
          id: 's1',
          type: 'http_request',
          method: 'GET',
          url: '/items',
          httpConnectorId: 5,
          targetAppId: 1,
        }),
        { context: ctx(), vars: {}, signal: new AbortController().signal } as unknown as Parameters<
          NonNullable<ReturnType<typeof getWorkflowStepHandler>>
        >[1]
      ),
  ],
  [
    'Aktions-Schritt connector_call',
    () =>
      getStepHandler('connector_call')!(
        connectorCallStepSchema.parse({
          type: 'connector_call',
          httpConnectorId: 5,
          operation: 'items_lesen',
          params: { q: 'x' },
        }),
        { context: ctx(), vars: {}, isAdmin: true } as unknown as Parameters<
          NonNullable<ReturnType<typeof getStepHandler>>
        >[1]
      ),
  ],
  [
    'Workflow-Schritt connector_call',
    () =>
      getWorkflowStepHandler('connector_call')!(
        workflowConnectorCallStepSchema.parse({
          id: 's1',
          type: 'connector_call',
          httpConnectorId: 5,
          operation: 'items_lesen',
          targetAppId: 1,
        }),
        { context: ctx(), vars: {}, signal: new AbortController().signal } as unknown as Parameters<
          NonNullable<ReturnType<typeof getWorkflowStepHandler>>
        >[1]
      ),
  ],
  [
    'Probelauf einer Operation (probeOperation)',
    async () => {
      const { probeOperation } = await import('../services/connector-call.js');
      return probeOperation(
        { id: 5, appId: 1, name: 'graph', isActive: true },
        config.operations![0]!,
        {},
        { username: 'admin' }
      );
    },
  ],
  ['Test-Knopf', () => service.testHttpConnector(1, 5)],
  ['MCP queryHttpConnector', () => service.queryHttpConnector(1, 5, { path: '/items' })],
  ['Bild-Abruf', () => service.fetchHttpConnectorBytes(1, 5, '/bild.png')],
  [
    'Byte-Upload',
    () => service.postHttpConnectorBytes(1, 5, '/u', {}, new Uint8Array([1]), 'image/png'),
  ],
  ['Wissens-Fassade', () => service.fetchHttpConnectorJson(1, 5, '/suche')],
  [
    'requestHttpConnectorJson',
    () => service.requestHttpConnectorJson(1, 5, { method: 'PUT', path: '/n', body: { a: 1 } }),
  ],
];

describe('Jeder Connector-Eingang schickt den Token eines verbundenen Kontos (ADR 0442)', () => {
  const saveKey = process.env['SECRETS_KEY'];
  beforeEach(() => {
    process.env['SECRETS_KEY'] = 'eingaenge-secrets-key-0123456789abcdef';
    aktuelleConfig = userConfig;
  });
  afterEach(() => {
    setOAuth2UserStore(undefined);
    if (saveKey === undefined) delete process.env['SECRETS_KEY'];
    else process.env['SECRETS_KEY'] = saveKey;
  });

  function verbunden() {
    const s = testSpeicher();
    s.verbindungen.set(5, {
      connectorId: 5,
      generation: 1,
      refreshCiphertext: encryptSecret(ERNEUERUNG, process.env['SECRETS_KEY']!),
      tokenUrl: TOKEN_URL,
      clientId: 'morfira-client',
      revocationUrl: null,
      issuer: null,
      clientSecretRef: '${secret:env:APP_SECRET_OAUTH_CLIENT}',
      grantedScope: null,
      account: { source: 'none' },
      connectedBy: 'anna',
      connectedAt: new Date().toISOString(),
      refreshedAt: null,
      status: 'connected',
      statusReason: null,
    });
    setOAuth2UserStore(s);
  }

  it('Cache einer Operations-Quelle: ein anderes verbundenes Konto bekommt nicht die Zeilen des alten (Prüfer N8)', async () => {
    const { clearApiCache } = await import('../services/data-sources/sources/api-cache.js');
    clearApiCache();
    const ds = {
      type: 'api',
      httpConnectorId: 5,
      operation: 'items_lesen',
      params: { q: 'x' },
      cacheSeconds: 60,
    };
    const apiAbrufe = (f: ReturnType<typeof fetchStub>) =>
      (f.mock.calls as unknown as Array<[string]>).filter(([u]) => String(u).startsWith(BASIS))
        .length;
    verbunden();
    const f = fetchStub();
    await runDataSourceQuery(ds, ctx(), true, false, false);
    await runDataSourceQuery(ds, ctx(), true, false, false);
    // The same connection: the second fetch comes from memory.
    expect(apiAbrufe(f)).toBe(1);
    // Disconnected and another account connected (generation 1 again, different point in time).
    const s = testSpeicher();
    s.verbindungen.set(5, {
      connectorId: 5,
      generation: 1,
      refreshCiphertext: encryptSecret(ERNEUERUNG, process.env['SECRETS_KEY']!),
      tokenUrl: TOKEN_URL,
      clientId: 'morfira-client',
      revocationUrl: null,
      issuer: null,
      clientSecretRef: '${secret:env:APP_SECRET_OAUTH_CLIENT}',
      grantedScope: null,
      account: { source: 'none' },
      connectedBy: 'bert',
      connectedAt: new Date(Date.now() + 60_000).toISOString(),
      refreshedAt: null,
      status: 'connected',
      statusReason: null,
    });
    setOAuth2UserStore(s);
    await runDataSourceQuery(ds, ctx(), true, false, false);
    expect(apiAbrufe(f)).toBe(2);
  });

  for (const [name, aufruf] of EINGAENGE) {
    it(`${name}: erneuert über die Verbindung, der Erneuerungstoken geht nur an die Token-Adresse`, async () => {
      verbunden();
      const f = fetchStub();
      await aufruf();
      const calls = f.mock.calls as unknown as Array<[string, Init]>;
      const tokenCalls = calls.filter(([u]) => String(u) === TOKEN_URL);
      const apiCalls = calls.filter(([u]) => String(u).startsWith(BASIS));
      expect(tokenCalls).toHaveLength(1);
      expect(String(tokenCalls[0]![1].body)).toContain('grant_type=refresh_token');
      expect(String(tokenCalls[0]![1].body)).toContain(`refresh_token=${ERNEUERUNG}`);
      expect(apiCalls.length).toBeGreaterThan(0);
      for (const [, init] of apiCalls) {
        expect(init.headers?.['Authorization']).toBe(`Bearer ${TOKEN}`);
        expect(JSON.stringify(init)).not.toContain(ERNEUERUNG);
        expect(JSON.stringify(init)).not.toContain(GEHEIMNIS);
      }
    });

    it(`${name}: nicht verbunden ⇒ scheitert ohne Abruf`, async () => {
      setOAuth2UserStore(testSpeicher());
      const f = fetchStub();
      const ergebnis = await aufruf().then(
        (r) => r,
        (e: unknown) => e
      );
      // The test button and the test run report the level as a result, all others throw;
      // `connector_call` as a step error with its own kind (`connector_not_connected`).
      const text = [
        JSON.stringify(ergebnis, Object.getOwnPropertyNames(ergebnis ?? {})),
        JSON.stringify(ergebnis),
        JSON.stringify((ergebnis as { info?: unknown } | null)?.info ?? null),
      ].join(' ');
      expect(text).toMatch(/not_connected|no account is connected/);
      expect(f).not.toHaveBeenCalled();
    });
  }
});

// ── Construction ─────────────────────────────────────────────────────────────────────────────

const SRC = fileURLToPath(new URL('..', import.meta.url));

function quellDateien(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      out.push(...quellDateien(p));
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** Files (relative to `src/`) in whose code — without comments — `muster` occurs. */
function fundstellen(muster: RegExp): string[] {
  return quellDateien(SRC)
    .filter((p) => {
      const code = readFileSync(p, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      return muster.test(code);
    })
    .map((p) => relative(SRC, p).split('\\').join('/'))
    .sort();
}

describe('Bauform: kein Eingang an der Anmeldung vorbei', () => {
  it('applyAuth wird nur in build.ts gerufen', () => {
    expect(fundstellen(/\bapplyAuth\(/)).toEqual([
      'services/http-connectors/auth.ts',
      'services/http-connectors/build.ts',
    ]);
  });

  it('buildHttpRequest rufen nur die geprüften Eingänge', () => {
    // New entry point? Then it belongs above in "Verhalten" (behavior) — and here in the list.
    expect(fundstellen(/\bbuildHttpRequest\(/)).toEqual([
      'services/data-sources/sources/api-request.ts',
      'services/http-connectors/build.ts',
      'services/http-connectors/service.ts',
      'services/http-step.ts',
    ]);
  });

  it('eine eigene Token-Quelle setzt nur der Probelauf des Schritts', () => {
    // Whoever passes `oauth2:` replaces the in-process store — that may only happen deliberately.
    expect(fundstellen(/\boauth2:\s*offlineOAuth2\b/)).toEqual(['services/http-step.ts']);
    expect(fundstellen(/\boauth2:\s*options\.oauth2\s*\?\?\s*processOAuth2Source\(/)).toEqual([
      'services/http-connectors/build.ts',
    ]);
    expect(fundstellen(/\boauth2:(?!\s*(?:offlineOAuth2|options\.oauth2)\b)/)).toEqual([]);
  });

  it('der Connector-Dienst sendet nur über sendViaConnector (Erneuerung nach 401)', () => {
    const code = readFileSync(join(SRC, 'services/http-connectors/service.ts'), 'utf8');
    expect(code.match(/\bguardedFetch\(/g)).toHaveLength(1);
    expect(code).toMatch(/async function sendViaConnector[\s\S]*?guardedFetch\(/);
  });
});
