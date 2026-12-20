import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import {
  httpRequestStepSchema,
  workflowConnectorCallStepSchema,
  workflowHttpRequestStepSchema,
} from '@morfira/zod-schemas';

/**
 * Guard for ADR 0437: **a built address never leaves the fetch path with a secret in it.**
 *
 * A connector signs in with a key as a query parameter (`auth.kind = 'query'`), its
 * base path carries a second secret (`${secret:…}`, like the bot token of a Telegram address),
 * a default header a third. All three are unmistakable canary values. **Every** exit through which the address
 * or a message about it leaves the fetch path is driven — and none of the values may appear
 * anywhere: not in the return value, not in an exception including stack and cause, not in a
 * log line (real logger), not in a write call to the database (run logs, `diagnostic_error`, audit), not in an
 * SSE message to the browser and not in the HTTP response.
 *
 * Every check has its positive control: the request to the remote system **did carry** the key —
 * otherwise “appears nowhere” would be worthless.
 *
 * The test checks the class, not the places found: the remote system quotes the address in its
 * error messages, redirects to the address with the key, and a network error names it in its
 * cause — just as real remote systems and libraries do.
 */

const zeilen = vi.hoisted(() => [] as string[]);
vi.mock('../logger.js', async (importOriginal) => {
  const echt = await importOriginal<typeof import('../logger.js')>();
  return {
    ...echt,
    logger: echt.createLogger('debug', {
      write: (zeile: string) => {
        zeilen.push(zeile);
      },
    }),
  };
});

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
const connectMock = vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() }));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const sseMock = vi.fn();
vi.mock('../services/sse-manager.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../services/sse-manager.js')>();
  return { ...mod, sendToUser: (...a: unknown[]) => sseMock(...a) };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { runDataSourceQuery } = await import('../services/data-source.js');
const { runPagedApiQuery } = await import('../services/data-source-api-page.js');
const { loadPage } = await import('../services/page-service.js');
const service = await import('../services/http-connectors/service.js');
const { RequestSecrets } = await import('../services/http-connectors/request-secrets.js');
const { runHttpStep } = await import('../services/http-step.js');
const { performHttpRequest } = await import('../services/http-fetch.js');
const { runAction } = await import('../services/actions/engine.js');
const { callHttpConnectorTool } = await import('../mcp/read-tools.js');
const { SCOPE_CONNECTORS_READ } = await import('../mcp/client.js');
const { DIAGNOSTIC_TOOLS } = await import('../services/ai/tools-diagnostics.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
await import('../services/actions/steps-io.js');
await import('../services/workflows/steps.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { response } = await import('./helpers/http-response.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');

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

/** The sign-in key (`?api_key=…`). */
const KANARIE = 'kanarie-q7X2m9Lw4p';
/** A secret in the base path (`/bot<token>/…`). */
const PFAD_KANARIE = 'pfadkanarie-Z81kRt';
/** A secret in a default header. */
const KOPF_KANARIE = 'kopfkanarie-W5vN3e';
const ALLE = [KANARIE, PFAD_KANARIE, KOPF_KANARIE];

const BASIS = 'https://93.184.216.34';
const CONNECTOR: HttpConnectorConfig = {
  baseUrl: `${BASIS}/bot\${secret:env:APP_SECRET_PFAD_KANARIE}`,
  defaultHeaders: { 'X-Mandant': '${secret:env:APP_SECRET_KOPF_KANARIE}' },
  auth: { kind: 'query', name: 'api_key', valueRef: '${secret:env:APP_SECRET_KANARIE}' },
  test: { path: '/ping' },
  // The entry point `connector_call` (ADR 0440): a reading and a paging operation.
  operations: [
    {
      key: 'wetter',
      label: 'Wetter',
      effect: 'read',
      method: 'GET',
      path: '/wetter',
      params: [{ key: 'ort', in: 'query', type: 'text', default: 'Bonn' }],
    },
    {
      key: 'liste',
      label: 'Liste',
      effect: 'read',
      method: 'GET',
      path: '/liste',
      params: [],
      resultPath: 'items',
      paginate: { mode: 'nextUrl', nextPath: 'next', maxPages: 5 },
    },
  ],
};

/**
 * The same connector **without** operations: only on it do agents still read with a free path
 * (`test_data_source`, MCP — ADR 0446); on `CONNECTOR` they read through the reading operations.
 */
const OHNE_OPERATIONEN = Object.fromEntries(
  Object.entries(CONNECTOR).filter(([k]) => k !== 'operations')
) as HttpConnectorConfig;

// ── Gegenstelle ──────────────────────────────────────────────────────────────────────────────

type Verhalten =
  | 'ok'
  | 'zu-gross'
  | 'schleife'
  | 'abgelehnt'
  | 'netzfehler'
  | 'fremde-folgeseite'
  | 'zeitlimit'
  | 'abbruch-beim-lesen'
  | 'eingefroren'
  | 'eingefroren-beim-lesen'
  | 'kein-json-am-schnitt'
  | 'json-kaputt'
  | 'spiegel';
let verhalten: Verhalten = 'ok';
const gesendet: string[] = [];

/**
 * The remote system as it behaves out there: in a rejection it quotes the address and
 * the headers, redirects to the address including the key, and a network error names the address in
 * its cause.
 */
function fetchStub(url: string, init?: { headers?: Record<string, string> }): Promise<Response> {
  gesendet.push(`${url} ${JSON.stringify(init?.headers ?? {})}`);
  switch (verhalten) {
    case 'zu-gross':
      return Promise.resolve(
        response({
          status: 200,
          body: '[]',
          contentType: 'application/json',
          contentLength: 30 * 1024 * 1024,
        })
      );
    case 'schleife':
      return Promise.resolve(response({ status: 302, location: url }));
    case 'abgelehnt':
      return Promise.resolve(
        response({
          status: 401,
          body: JSON.stringify({
            message: `invalid key for ${url} (headers: ${JSON.stringify(init?.headers ?? {})})`,
          }),
          contentType: 'application/json',
        })
      );
    case 'netzfehler': {
      const ursache = Object.assign(new Error(`socket hang up while talking to ${url}`), {
        code: 'UND_ERR_UNBEKANNT',
      });
      return Promise.reject(new TypeError('fetch failed', { cause: ursache }));
    }
    case 'fremde-folgeseite':
      return Promise.resolve(
        response({
          status: 200,
          body: JSON.stringify({
            items: [{ id: 1 }],
            next: `https://andere.example/x?api_key=${KANARIE}`,
          }),
          contentType: 'application/json',
        })
      );
    case 'zeitlimit':
      // Like a real `fetch` on `AbortSignal.timeout`: a `DOMException` whose `message` has only
      // a getter.
      return Promise.reject(
        new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      );
    case 'abbruch-beim-lesen':
      return Promise.resolve(
        koerperMitFehler(new DOMException('This operation was aborted', 'AbortError'))
      );
    case 'eingefroren':
      return Promise.reject(Object.freeze(new TypeError(`fetch failed for ${url}`)));
    case 'eingefroren-beim-lesen':
      return Promise.resolve(koerperMitFehler(Object.freeze(new Error(`stream broke at ${url}`))));
    case 'kein-json-am-schnitt': {
      // The path secret sits exactly where the message is cut off after 120 characters:
      // six characters before it, the rest behind it.
      const vorne = 'x'.repeat(120 - 6 - 'Requested: '.length - url.indexOf('/bot') - 4);
      return Promise.resolve(
        response({
          status: 200,
          body: `${vorne}Requested: ${url} not found`,
          contentType: 'text/html',
        })
      );
    }
    case 'json-kaputt':
      return Promise.resolve(
        response({
          status: 200,
          // Invalid JSON that begins with the path secret — `JSON.parse` quotes a window of it.
          body: `{"self": ${url.split('/bot')[1] ?? url}, "more": "${'y'.repeat(50)}"}`,
          contentType: 'application/json',
        })
      );
    case 'spiegel': {
      // A remote system that builds its follow-up address from the incoming query (DRF, many REST APIs).
      const r = response({
        status: 200,
        body: JSON.stringify({ count: 2, next: `${url}&page=2`, results: [{ id: 1, self: url }] }),
        contentType: 'application/json',
        linkHeader: `<${url}&page=2>; rel="next"`,
      });
      return Promise.resolve(r);
    }
    default:
      return Promise.resolve(
        response({ status: 200, body: '[{"id":1}]', contentType: 'application/json' })
      );
  }
}

/** A response whose body aborts with `fehler` when read. */
function koerperMitFehler(fehler: unknown): Response {
  return {
    status: 200,
    ok: true,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(fehler);
      },
    }),
  } as unknown as Response;
}

/** Replaces the connector that the fake database returns. */
function mitConnector(config: HttpConnectorConfig) {
  queryMock.mockImplementation(async (sql: string, params?: unknown[]) =>
    /application_http_connector/.test(String(sql))
      ? { rows: [{ id: 5, app_id: 1, name: 'wetter', config, is_active: true }] }
      : datenbank(String(sql), params ?? [])
  );
}

// ── Database (fake, but with a memory for the run log) ────────────────────────────────────────

let elementQuelle: Record<string, unknown> = {};
let aktionsSchritte: unknown[] = [];
let laufSchritte: Record<string, unknown>[] = [];

function datenbank(sql: string, params: unknown[] = []) {
  if (/application_http_connector/.test(sql)) {
    return { rows: [{ id: 5, app_id: 1, name: 'wetter', config: CONNECTOR, is_active: true }] };
  }
  if (/FROM app\.application_page WHERE app_id = \$1 AND slug = \$2/.test(sql)) {
    return { rows: [{ id: 7, app_id: 1, slug: 'home', meta: {} }] };
  }
  if (/SELECT id, name FROM app\.application WHERE id = \$1/.test(sql)) {
    return { rows: [{ id: 1, name: 'Demo' }] };
  }
  if (/SELECT id FROM app\.application WHERE slug/.test(sql)) return { rows: [{ id: 1 }] };
  if (/AGENT_TOOLS_ENABLED/.test(sql)) return { rows: [{ value: 'true' }] };
  if (/application_page_element/.test(sql)) {
    return {
      rows: [
        {
          id: 42,
          app_id: 1,
          page_id: 7,
          element_type: 'table',
          ref_name: 'liste',
          config: {},
          data_source: elementQuelle,
          sort_order: 0,
          is_active: true,
        },
      ],
    };
  }
  if (/SELECT config FROM app\.application_action\b/.test(sql)) {
    return { rows: [{ config: { steps: aktionsSchritte } }], rowCount: 1 };
  }
  if (/INSERT INTO app\.application_action_run_step/.test(sql)) {
    laufSchritte.push({
      step_index: params[1],
      step_type: params[2],
      node_id: params[3],
      status: 'pending',
      output: null,
      error: null,
    });
    return { rows: [{ id: laufSchritte.length }], rowCount: 1 };
  }
  if (/UPDATE app\.application_action_run_step SET/.test(sql)) {
    const z = laufSchritte[Number(params[3]) - 1];
    if (z) {
      z['status'] = params[0];
      z['output'] = params[1] === null ? null : JSON.parse(String(params[1]));
      z['error'] = params[2];
      z['error_info'] =
        params[4] === null || params[4] === undefined ? null : JSON.parse(String(params[4]));
    }
    return { rows: [], rowCount: 1 };
  }
  if (/INSERT INTO app\.application_action_run\b/.test(sql)) return { rows: [{ id: 1 }] };
  if (/FROM app\.application_action_run r/.test(sql)) {
    return { rows: [{ id: 1, app_id: 1, app_name: 'Demo', object_name: 'Wetter', status: 'x' }] };
  }
  if (/FROM app\.application_action_run_step WHERE run_id/.test(sql)) {
    return { rows: laufSchritte };
  }
  return { rows: [], rowCount: 0 };
}

// ── Spuren ───────────────────────────────────────────────────────────────────────────────────

/** An exception as text: message, stack and the chain of causes. */
function alsText(x: unknown): string {
  const teile: string[] = [];
  let e: unknown = x;
  for (let i = 0; i < 6 && e !== undefined && e !== null; i++) {
    if (e instanceof Error) {
      teile.push(e.message, e.stack ?? '');
      const details = (e as { details?: unknown }).details;
      if (details !== undefined) teile.push(JSON.stringify(details));
      // The parts of a step error including the remote system's message count too (ADR 0440 § 3).
      const info = (e as { info?: unknown }).info;
      if (info !== undefined) teile.push(JSON.stringify(info));
      e = e.cause;
    } else {
      teile.push(typeof e === 'string' ? e : JSON.stringify(e));
      break;
    }
  }
  return teile.join('\n');
}

/** Everything that has left the fetch path — except the request to the remote system itself. */
function spuren(): string {
  return [
    ...zeilen,
    ...queryMock.mock.calls.map((c) => JSON.stringify(c)),
    ...clientQueryMock.mock.calls.map((c) => JSON.stringify(c)),
    ...sseMock.mock.calls.map((c) => JSON.stringify(c)),
  ].join('\n');
}

/**
 * The one check: none of the canary values is in the traces or in the outputs passed in.
 * `versand` (default): the request to the remote system carried the key — the positive control.
 */
function sauber(ausgaben: unknown[], { versand = true }: { versand?: boolean } = {}) {
  const text = [spuren(), ...ausgaben.map(alsText)].join('\n');
  for (const k of ALLE) expect(text, `Kanarienwert ${k} ist ausgetreten`).not.toContain(k);
  if (versand) {
    const raus = gesendet.join('\n');
    expect(raus, 'Positivkontrolle: Schlüssel in der Adresse').toContain(`api_key=${KANARIE}`);
    expect(raus, 'Positivkontrolle: Geheimnis im Pfad').toContain(`/bot${PFAD_KANARIE}`);
    expect(raus, 'Positivkontrolle: Kopfzeile').toContain(KOPF_KANARIE);
  }
}

/** Catches an expected exception and returns it (it is an exit). */
async function fange(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error('erwartete eine Ausnahme');
}

const saved = {
  k: process.env['APP_SECRET_KANARIE'],
  p: process.env['APP_SECRET_PFAD_KANARIE'],
  h: process.env['APP_SECRET_KOPF_KANARIE'],
};

beforeEach(() => {
  process.env['APP_SECRET_KANARIE'] = KANARIE;
  process.env['APP_SECRET_PFAD_KANARIE'] = PFAD_KANARIE;
  process.env['APP_SECRET_KOPF_KANARIE'] = KOPF_KANARIE;
  zeilen.length = 0;
  gesendet.length = 0;
  verhalten = 'ok';
  laufSchritte = [];
  aktionsSchritte = [];
  elementQuelle = {
    type: 'api',
    httpConnectorId: 5,
    endpoint: '/wetter',
    queryParams: { ort: 'Bonn' },
  };
  queryMock
    .mockReset()
    .mockImplementation(async (sql: string, params?: unknown[]) =>
      datenbank(String(sql), params ?? [])
    );
  clientQueryMock.mockReset().mockImplementation(async () => ({ rows: [{ n: 1 }], rowCount: 1 }));
  sseMock.mockReset();
  vi.stubGlobal('fetch', vi.fn(fetchStub));
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const [name, wert] of [
    ['APP_SECRET_KANARIE', saved.k],
    ['APP_SECRET_PFAD_KANARIE', saved.p],
    ['APP_SECRET_KOPF_KANARIE', saved.h],
  ] as const) {
    if (wert === undefined) delete process.env[name];
    else process.env[name] = wert;
  }
});

function kontext() {
  const context = buildSystemContextTree({ appId: 1, username: 'admin', isAdmin: true });
  context.vars = {};
  return context;
}

const nachlaufen = () => new Promise((r) => setImmediate(r));

// ── The exits ────────────────────────────────────────────────────────────────────────────────

describe('api-Datenquelle: Debug-Ausgabe und Fehler (Inspektionsmodus, Element-Blick, Seiten-Load)', () => {
  it('Debug bei Erfolg: die Anzeige-Fassung — Methode, Adresse, übrige Parameter lesbar', async () => {
    const r = await runDataSourceQuery(elementQuelle, kontext(), true, true, true, true);
    expect(r.debug?.text).toBe(`GET ${BASIS}/bot***/wetter?ort=Bonn&api_key=***`);
    sauber([r]);
  });

  it('Debug bei zu großer Antwort, bei Weiterleitungs-Schleife, bei Ablehnung mit Zitat', async () => {
    for (const v of ['zu-gross', 'schleife', 'abgelehnt', 'netzfehler'] as const) {
      verhalten = v;
      const r = await runDataSourceQuery(elementQuelle, kontext(), true, true, true, true);
      expect(r.debug?.error, v).toBeTruthy();
      sauber([r]);
    }
  });

  it('ohne Debug: die geworfene Ausnahme (Seiten-Load, /resolve, Element-Fehler)', async () => {
    for (const v of ['zu-gross', 'schleife', 'abgelehnt', 'netzfehler'] as const) {
      verhalten = v;
      const err = await fange(runDataSourceQuery(elementQuelle, kontext(), true, false, true));
      sauber([err]);
    }
  });

  it('freie Adresse ohne Connector: `${secret:…}` in queryParams und Kopfzeilen', async () => {
    const frei = {
      type: 'api',
      endpoint: `${BASIS}/botfrei/wetter`,
      queryParams: { ort: 'Bonn', api_key: '${secret:env:APP_SECRET_KANARIE}' },
      headers: { 'X-Mandant': '${secret:env:APP_SECRET_KOPF_KANARIE}' },
    };
    const ok = await runDataSourceQuery(frei, kontext(), true, true, true, true);
    expect(ok.debug?.text).toBe(`GET ${BASIS}/botfrei/wetter?ort=Bonn&api_key=***`);
    verhalten = 'abgelehnt';
    const nein = await runDataSourceQuery(frei, kontext(), true, true, true, true);
    const text = [spuren(), alsText(ok), alsText(nein)].join('\n');
    expect(text).not.toContain(KANARIE);
    expect(text).not.toContain(KOPF_KANARIE);
    expect(gesendet.join('\n')).toContain(`api_key=${KANARIE}`);
  });

  it('Seiten-Load ohne Debug: die Log-Zeile „data source failed“ und der Element-Fehler', async () => {
    verhalten = 'netzfehler';
    const seite = await loadPage(1, 'home', kontext(), true, false, { sicht: 'alle' });
    expect(seite.elementErrors?.[42]).toBeDefined();
    expect(zeilen.join('\n')).toContain('data source failed');
    sauber([seite]);
  });
});

describe('Assistenten-Werkzeuge: was das Sprachmodell zu sehen bekommt', () => {
  const werkzeug = (name: string) =>
    [...DIAGNOSTIC_TOOLS, ...AGENT_TOOLS].find((t) => t.definition.name === name)!;

  it('test_data_source — Debug-Text und Fehler', async () => {
    // Free path only on a connector without operations (ADR 0446).
    mitConnector(OHNE_OPERATIONEN);
    for (const v of ['ok', 'abgelehnt', 'schleife'] as const) {
      verhalten = v;
      const out = await werkzeug('test_data_source').handler(
        { dataSource: elementQuelle },
        { appId: 1, username: 'admin' }
      );
      expect(String(out)).toContain('api_key=***');
      sauber([out]);
    }
  });

  it('debug_resolve_page — die Seiteninspektion', async () => {
    // An agent runs a free path only on a connector without operations (ADR 0446, H1).
    mitConnector(OHNE_OPERATIONEN);
    for (const v of ['ok', 'zu-gross'] as const) {
      verhalten = v;
      const out = await werkzeug('debug_resolve_page').handler(
        { slug: 'home' },
        { appId: 1, username: 'admin' }
      );
      expect(String(out)).toContain('api_key=***');
      sauber([out]);
    }
  });

  it('dry_run_action — der Probelauf des Schritts landet im Lauf-Protokoll und beim Modell', async () => {
    aktionsSchritte = [
      { type: 'http_request', method: 'GET', url: '/wetter?ort=Bonn', httpConnectorId: 5 },
    ];
    const out = await werkzeug('dry_run_action').handler(
      { actionId: 3 },
      { appId: 1, username: 'admin' }
    );
    expect(String(out)).toContain(`${BASIS}/bot***/wetter?ort=Bonn&api_key=***`);
    // The test run sends nothing — the positive control here is the masked address.
    sauber([out], { versand: false });
  });
});

describe('Schritt http_request: Schritt- und Lauf-Protokoll beider Engines', () => {
  it('Aktion, echter Lauf: Nicht-OK mit expectOk, zu große Antwort, Schleife, Netzfehler', async () => {
    for (const v of ['abgelehnt', 'zu-gross', 'schleife', 'netzfehler'] as const) {
      verhalten = v;
      laufSchritte = [];
      aktionsSchritte = [
        {
          type: 'http_request',
          method: 'GET',
          url: '/wetter',
          httpConnectorId: 5,
          expectOk: true,
        },
      ];
      const r = await runAction(1, 3, {
        context: kontext(),
        isAdmin: true,
        username: 'admin',
        input: {},
      });
      expect(r.status, v).toBe('error');
      expect(laufSchritte[0]?.['error'], v).toBeTruthy();
      sauber([r]);
    }
  });

  it('Workflow-Schritt: dieselben Fehler (die Engine schreibt die Meldung ins Protokoll)', async () => {
    for (const v of ['abgelehnt', 'zu-gross', 'schleife', 'netzfehler'] as const) {
      verhalten = v;
      const step = workflowHttpRequestStepSchema.parse({
        id: 's1',
        type: 'http_request',
        method: 'GET',
        url: '/wetter',
        httpConnectorId: 5,
        targetAppId: 1,
        expectOk: true,
      });
      const err = await fange(
        getWorkflowStepHandler('http_request')!(step, {
          context: kontext(),
          vars: {},
          signal: new AbortController().signal,
        } as unknown as Parameters<NonNullable<ReturnType<typeof getWorkflowStepHandler>>>[1])
      );
      sauber([err]);
    }
  });

  it('Probelauf direkt: { would, method, url } trägt die Anzeige-Fassung', async () => {
    const step = httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'POST',
      url: '/wetter',
      httpConnectorId: 5,
    });
    const out = await runHttpStep(step, {
      context: kontext(),
      isAdmin: true,
      appId: 1,
      dryRun: true,
    });
    expect(out).toEqual({
      would: 'http_request',
      method: 'POST',
      url: `${BASIS}/bot***/wetter?api_key=***`,
    });
    sauber([out], { versand: false });
  });

  it('Blättern: eine Folgeseite auf fremdem Ursprung, die den Schlüssel zitiert', async () => {
    verhalten = 'fremde-folgeseite';
    const step = httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: '/liste',
      httpConnectorId: 5,
      paginate: { mode: 'nextUrl', itemsPath: 'items', nextPath: 'next', maxPages: 5 },
    });
    const err = await fange(runHttpStep(step, { context: kontext(), isAdmin: true, appId: 1 }));
    expect(alsText(err)).toMatch(/andere\.example/);
    sauber([err]);
  });

  it('Datei-Antwort ohne Content-Disposition: der Dateiname aus der Adresse', async () => {
    const step = httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: '/',
      httpConnectorId: 5,
      responseAs: 'base64',
    });
    const out = await runHttpStep(step, { context: kontext(), isAdmin: true, appId: 1 });
    expect((out as { body: { filename: string } }).body.filename).toBe('bot***');
    sauber([out]);
  });

  it('freier Schritt ohne Connector: ein zitiertes `${secret:…}` aus einer Kopfzeile', async () => {
    verhalten = 'abgelehnt';
    const err = await fange(
      runHttpStep(
        {
          method: 'GET',
          url: `${BASIS}/frei`,
          headers: { 'X-Mandant': '${secret:env:APP_SECRET_KOPF_KANARIE}' },
          expectOk: true,
        },
        { context: kontext(), isAdmin: true, appId: 1 }
      )
    );
    expect(alsText(err)).not.toContain(KOPF_KANARIE);
    expect(gesendet.join('\n')).toContain(KOPF_KANARIE);
  });
});

describe('Schritt connector_call: derselbe Abruf-Weg, dieselbe Grenze (ADR 0440)', () => {
  it('Aktion, echter Lauf: Ablehnung mit Zitat, zu große Antwort, Schleife, Netzfehler', async () => {
    for (const v of ['abgelehnt', 'zu-gross', 'schleife', 'netzfehler'] as const) {
      verhalten = v;
      laufSchritte = [];
      aktionsSchritte = [{ type: 'connector_call', httpConnectorId: 5, operation: 'wetter' }];
      const r = await runAction(1, 3, {
        context: kontext(),
        isAdmin: true,
        username: 'admin',
        input: {},
      });
      expect(r.status, v).toBe('error');
      expect(laufSchritte[0]?.['error'], v).toBeTruthy();
      sauber([r]);
    }
  });

  it('Workflow-Schritt: die Meldung der Gegenstelle ohne Geheimnis', async () => {
    verhalten = 'abgelehnt';
    const step = workflowConnectorCallStepSchema.parse({
      id: 's1',
      type: 'connector_call',
      httpConnectorId: 5,
      operation: 'wetter',
      targetAppId: 1,
    });
    const err = await fange(
      getWorkflowStepHandler('connector_call')!(step, {
        context: kontext(),
        vars: {},
        signal: new AbortController().signal,
      } as unknown as Parameters<NonNullable<ReturnType<typeof getWorkflowStepHandler>>>[1])
    );
    // The remote system's message is in the parts, never in the message itself (ADR 0440 § 3).
    expect((err as { info?: { gegenstelle?: string } }).info?.gegenstelle).toContain('invalid key');
    expect((err as Error).message).not.toContain('invalid key');
    sauber([err]);
  });

  it('Probelauf (dry_run): die Anzeige-Fassung, nichts gesendet', async () => {
    laufSchritte = [];
    aktionsSchritte = [
      { type: 'connector_call', httpConnectorId: 5, operation: 'wetter', resultKey: 'w' },
    ];
    const r = await runAction(1, 3, {
      context: kontext(),
      isAdmin: true,
      username: 'admin',
      input: {},
      dryRun: true,
    } as Parameters<typeof runAction>[2]);
    expect(JSON.stringify(laufSchritte[0]?.['output'])).toContain(
      `${BASIS}/bot***/wetter?ort=Bonn&api_key=***`
    );
    expect(gesendet).toHaveLength(0);
    sauber([r], { versand: false });
  });

  it('zurückgespiegelte Antwort und Blättern auf fremden Ursprung', async () => {
    verhalten = 'spiegel';
    laufSchritte = [];
    aktionsSchritte = [
      { type: 'connector_call', httpConnectorId: 5, operation: 'wetter', resultKey: 'w' },
    ];
    const lauf = await runAction(1, 3, {
      context: kontext(),
      isAdmin: true,
      username: 'admin',
      input: {},
    });
    expect(lauf.status).toBe('success');
    sauber([lauf]);

    verhalten = 'fremde-folgeseite';
    gesendet.length = 0;
    laufSchritte = [];
    aktionsSchritte = [{ type: 'connector_call', httpConnectorId: 5, operation: 'liste' }];
    const fremd = await runAction(1, 3, {
      context: kontext(),
      isAdmin: true,
      username: 'admin',
      input: {},
    });
    expect(fremd.status).toBe('error');
    expect(alsText(laufSchritte[0]?.['error'])).toMatch(/andere\.example/);
    sauber([fremd]);
  });

  it('Nicht-Admin als Auslöser: Satz ohne Gegenstelle; gespeichert der volle Text samt Teilen', async () => {
    verhalten = 'abgelehnt';
    laufSchritte = [];
    aktionsSchritte = [{ type: 'connector_call', httpConnectorId: 5, operation: 'wetter' }];
    const r = await runAction(1, 3, {
      context: kontext(),
      isAdmin: false,
      username: 'anwender',
      input: {},
    });
    expect(r.status).toBe('error');
    expect(r.error).toMatch(/HTTP 401/);
    expect(r.error).not.toContain('invalid key');
    expect(r.errorInfo).toEqual({
      art: 'connector_status',
      teile: { connector: 'wetter', operation: 'wetter', status: 401 },
    });
    // Admins find the plain text on the run (redacted, ADR 0437).
    const info = laufSchritte[0]?.['error_info'] as { gegenstelle?: string } | null;
    expect(info?.gegenstelle).toContain('invalid key');
    // The stored text is neutral; the administration's run view appends the message.
    expect(String(laufSchritte[0]?.['error'])).not.toContain('invalid key');
    sauber([r]);
  });

  it('freier Schritt beim Blättern ohne expectOk: dieselbe Regel für Nicht-Admins (Review K1)', async () => {
    verhalten = 'abgelehnt';
    laufSchritte = [];
    aktionsSchritte = [
      {
        type: 'http_request',
        method: 'GET',
        url: '/liste',
        httpConnectorId: 5,
        paginate: { mode: 'page', pageParam: 'p', maxPages: 3 },
      },
    ];
    const r = await runAction(1, 3, {
      context: kontext(),
      isAdmin: false,
      username: 'anwender',
      input: {},
    });
    expect(r.status).toBe('error');
    expect(r.error).toMatch(/HTTP 401/);
    expect(r.error).not.toContain('invalid key');
    expect(r.errorInfo).toEqual({ art: 'http_status', teile: { status: 401 } });
    sauber([r]);
  });

  it('Probelauf einer Operation in der Verwaltung: Anfrage in Anzeige-Fassung, Fehler bereinigt', async () => {
    const { probeOperation } = await import('../services/connector-call.js');
    const op = CONNECTOR.operations![0]!;
    const ok = await probeOperation(
      { id: 5, appId: 1, name: 'wetter', isActive: true },
      op,
      {},
      { username: 'admin' }
    );
    expect(ok.request?.url).toBe(`${BASIS}/bot***/wetter?ort=Bonn&api_key=***`);
    verhalten = 'abgelehnt';
    const nein = await probeOperation(
      { id: 5, appId: 1, name: 'wetter', isActive: true },
      op,
      {},
      { username: 'admin' }
    );
    expect(nein.ok).toBe(false);
    sauber([ok, nein]);
  });
});

describe('Server-Paging, SSE-Proxy, Test-Knopf, Byte-/JSON-Abruf, MCP', () => {
  it('Server-Paging (`query_view`, Tabelle mit Server-Blättern)', async () => {
    for (const v of ['abgelehnt', 'schleife', 'zu-gross', 'netzfehler'] as const) {
      verhalten = v;
      const err = await fange(
        runPagedApiQuery(elementQuelle, kontext(), true, { limit: 10, offset: 0 })
      );
      sauber([err]);
    }
  });

  it('Route des Server-Pagings: 502 (Gegenstelle, kein Serverfehler — Abnahme A-M1), Log-Zeile sauber', async () => {
    verhalten = 'netzfehler';
    const res = await request(app)
      .post('/api/apps/1/pages/7/elements/42/page')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pageIndex: 0, pageSize: 10 });
    await nachlaufen();
    expect(res.status).toBe(502);
    // No 500 anymore, so no entry in the error buffer either (it takes server errors) — the
    // warn line and the response still carry no key.
    const puffer = queryMock.mock.calls.filter(([sql]) =>
      /INSERT INTO app\.diagnostic_error/.test(String(sql))
    );
    expect(puffer).toHaveLength(0);
    expect(spuren()).toContain('page: data source failed');
    sauber([res.text]);
  });

  it('SSE-Proxy: der Fehler im Ereignisstrom', async () => {
    elementQuelle = { type: 'sse', httpConnectorId: 5, endpoint: '/live' };
    for (const v of ['schleife', 'netzfehler'] as const) {
      verhalten = v;
      const res = await request(app)
        .get('/api/apps/1/pages/7/elements/42/stream')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.text).toContain('error');
      sauber([res.text]);
    }
  });

  it('Test-Knopf: Dienst und Route', async () => {
    for (const v of ['schleife', 'netzfehler'] as const) {
      verhalten = v;
      const err = await fange(service.testHttpConnector(1, 5));
      const res = await request(app)
        .post('/api/admin/http-connectors/5/test')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      await nachlaufen();
      expect(res.status).toBeGreaterThanOrEqual(400);
      sauber([err, res.text]);
    }
  });

  it('Bild-/Byte- und JSON-Abruf über den Connector', async () => {
    for (const v of ['zu-gross', 'schleife', 'netzfehler', 'abgelehnt'] as const) {
      verhalten = v;
      const a = await fange(service.fetchHttpConnectorBytes(1, 5, '/bild.png'));
      const b = await fange(service.fetchHttpConnectorJson(1, 5, '/suche'));
      const c = await fange(
        service.postHttpConnectorBytes(1, 5, '/upload', {}, new Uint8Array([1]), 'image/png')
      );
      sauber([a, b, c]);
    }
  });

  it('MCP `apps_call_http_connector`: Ergebnis, Fehler und Audit-Eintrag', async () => {
    const client = {
      id: 9,
      name: 'pruefung',
      scopes: [SCOPE_CONNECTORS_READ],
      appIds: [],
      fachrolle: null,
      verantwortlich: 'admin',
    } as unknown as Parameters<typeof callHttpConnectorTool>[1];
    // With operations through the reading operation (ADR 0446) …
    for (const v of ['ok', 'schleife', 'zu-gross', 'netzfehler'] as const) {
      verhalten = v;
      const out = await callHttpConnectorTool(
        { app: 'demo', connector: 'wetter', operation: 'wetter' },
        client
      );
      sauber([out]);
    }
    // … without operations with a free path, as before.
    mitConnector(OHNE_OPERATIONEN);
    for (const v of ['ok', 'schleife', 'zu-gross', 'netzfehler'] as const) {
      verhalten = v;
      const out = await callHttpConnectorTool(
        { app: 'demo', connector: 'wetter', path: '/wetter' },
        client
      );
      sauber([out]);
    }
    const audit = queryMock.mock.calls.filter(([sql]) =>
      /INSERT INTO app\.audit_log/.test(String(sql))
    );
    expect(audit.length).toBeGreaterThan(0);
  });
});

describe('Die untere Abruf-Schicht nennt von sich aus nur den Ursprung', () => {
  it('ein Aufrufer ohne Anzeige-Fassung verrät weder Query noch Pfad', async () => {
    // Like a caller that forgets the display form: an address with a key, no build.
    const adresse = `${BASIS}/bot${PFAD_KANARIE}/x?api_key=${KANARIE}`;
    for (const v of ['zu-gross', 'schleife'] as const) {
      verhalten = v;
      const err = await fange(performHttpRequest({ url: adresse, method: 'GET' }));
      expect(alsText(err)).toContain(BASIS);
      expect(alsText(err)).not.toContain(KANARIE);
      expect(alsText(err)).not.toContain(PFAD_KANARIE);
    }
  });
});

describe('Kopfzeilen: eine Anmeldung, die kein `${secret:…}`-Verweis ist', () => {
  it('ein wörtlicher Bearer-Token, den die Gegenstelle zitiert, steht in keiner Meldung', async () => {
    const TOKEN = 'klartext-token-Hq83';
    const mitToken = { ...CONNECTOR, auth: { kind: 'bearer' as const, tokenRef: TOKEN } };
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) =>
      /application_http_connector/.test(String(sql))
        ? { rows: [{ id: 5, app_id: 1, name: 'wetter', config: mitToken, is_active: true }] }
        : datenbank(String(sql), params ?? [])
    );
    verhalten = 'abgelehnt';
    const step = httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: '/wetter',
      httpConnectorId: 5,
      expectOk: true,
    });
    const err = await fange(runHttpStep(step, { context: kontext(), isAdmin: true, appId: 1 }));
    expect(gesendet.join('\n')).toContain(TOKEN);
    expect([alsText(err), spuren()].join('\n')).not.toContain(TOKEN);
  });
});

// ── The display form itself ──────────────────────────────────────────────────────────────────

describe('RequestSecrets — die Anzeige-Fassung bleibt brauchbar', () => {
  function geheim(werte: string[], params: string[] = []) {
    const s = new RequestSecrets();
    for (const w of werte) s.addValue(w);
    for (const p of params) s.addParam(p);
    return s;
  }

  it('maskiert den geheimen Parameter, lässt die übrigen und die Reihenfolge stehen', () => {
    const s = geheim(['k3y-wert'], ['api_key']);
    expect(s.displayUrl('https://h.example/v1/x?a=1&api_key=k3y-wert&b=zwei')).toBe(
      'https://h.example/v1/x?a=1&api_key=***&b=zwei'
    );
  });

  it('maskiert den Parameter am Namen, auch mit fremdem Wert (Folgeseite der Gegenstelle)', () => {
    const s = geheim([], ['api_key']);
    expect(s.displayUrl('https://h.example/x?API_KEY=anders')).toBe(
      'https://h.example/x?API_KEY=***'
    );
  });

  it('erkennt ein kodiertes Geheimnis in Query und Pfad, auch ohne Parameter-Namen', () => {
    const s = geheim(['a b+c/d']);
    expect(s.displayUrl('https://h.example/p/a%20b%2Bc%2Fd/q?x=a+b%2Bc%2Fd')).toBe(
      'https://h.example/p/***/q?x=***'
    );
  });

  it('maskiert eine Zugangsangabe in der Adresse und lässt eine Adresse ohne Geheimnis unverändert', () => {
    const s = geheim(['x-geheim']);
    expect(s.displayUrl('https://nutzer:pw@h.example/a')).toBe('https://nutzer:***@h.example/a');
    const roh = 'https://h.example/a?$skiptoken=abc&b=%20';
    expect(s.displayUrl(roh)).toBe(roh);
    expect(new RequestSecrets().displayUrl(roh)).toBe(roh);
  });

  it('tilgt Geheimnisse in freiem Text — roh, kodiert, JSON-kodiert, groß/klein', () => {
    const s = geheim(['Ab/Cd"Ef9'], ['token']);
    const text = `x Ab/Cd"Ef9 y ${encodeURIComponent('Ab/Cd"Ef9')} z ${JSON.stringify('Ab/Cd"Ef9')} AB/CD"EF9 ?token=irgendwas&n=1`;
    const out = s.redact(text);
    expect(out).not.toMatch(/Ab\/Cd|Ab%2FCd|AB\/CD|irgendwas/i);
    expect(out).toContain('&n=1');
  });

  it('ein kurzer Wert wird nur als ganzer Wert maskiert, nicht in jedem Text', () => {
    const s = geheim(['42']);
    expect(s.displayUrl('https://h.example/x?id=42&n=142')).toBe(
      'https://h.example/x?id=***&n=142'
    );
    expect(s.redact('Seite 42 von 142')).toBe('Seite 42 von 142');
  });

  it('track: hält aufgelöste `${secret:…}`-Werte fest, nicht aber Unaufgelöstes (passThrough)', async () => {
    const s = new RequestSecrets();
    const aufloesen = s.track(async (raw) => raw.replace(/\$\{secret:[^}]+\}/g, 'GEHEIM-1'));
    expect(await aufloesen('https://h.example/${secret:db:x}/y')).toBe(
      'https://h.example/GEHEIM-1/y'
    );
    const durch = s.track(async (raw) => raw);
    await durch('${secret:db:andere}');
    expect(s.redact('GEHEIM-1 ${secret:db:andere}')).toBe('*** ${secret:db:andere}');
  });
});

// ── Paging carries the sign-in (point 4 of the finding) ─────────────────────────────────────

describe('Blättern: jede Folgeseite trägt die Anmeldung als Query-Parameter (ADR 0437)', () => {
  function seiten(...antworten: Response[]) {
    const f = vi.fn();
    for (const a of antworten) f.mockResolvedValueOnce(a);
    vi.stubGlobal('fetch', f);
    return f;
  }
  const json = (body: unknown, link?: string) =>
    response({
      status: 200,
      body: JSON.stringify(body),
      contentType: 'application/json',
      ...(link ? { linkHeader: link } : {}),
    });
  const schritt = (paginate: Record<string, unknown>) =>
    httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: '/liste',
      httpConnectorId: 5,
      paginate: { itemsPath: 'items', maxPages: 5, ...paginate },
    });
  const lauf = (step: ReturnType<typeof schritt>) =>
    runHttpStep(step, { context: kontext(), isAdmin: true, appId: 1 });
  const zaehle = (url: string, teil: string) => url.split(teil).length - 1;

  it('`link`: die Folgeadresse aus der Kopfzeile bekommt den Schlüssel', async () => {
    const f = seiten(
      json({ items: [{ id: 1 }] }, `<${BASIS}/bot${PFAD_KANARIE}/liste?seite=2>; rel="next"`),
      json({ items: [] })
    );
    await lauf(schritt({ mode: 'link' }));
    const zweite = String(f.mock.calls[1]?.[0]);
    expect(zweite).toBe(`${BASIS}/bot${PFAD_KANARIE}/liste?seite=2&api_key=${KANARIE}`);
  });

  it('`nextUrl`: eine relative Folgeadresse bekommt den Schlüssel', async () => {
    const f = seiten(json({ items: [{ id: 1 }], next: '?skip=1' }), json({ items: [] }));
    await lauf(schritt({ mode: 'nextUrl', nextPath: 'next' }));
    expect(String(f.mock.calls[1]?.[0])).toBe(
      `${BASIS}/bot${PFAD_KANARIE}/liste?skip=1&api_key=${KANARIE}`
    );
  });

  it('kein Verdoppeln: trägt die Folgeadresse den Parameter schon, bleibt sie, wie sie ist', async () => {
    const naechste = `${BASIS}/bot${PFAD_KANARIE}/liste?$skiptoken=X1&api_key=${KANARIE}`;
    const f = seiten(json({ items: [{ id: 1 }], next: naechste }), json({ items: [] }));
    await lauf(schritt({ mode: 'nextUrl', nextPath: 'next' }));
    const zweite = String(f.mock.calls[1]?.[0]);
    expect(zweite).toBe(naechste);
    expect(zaehle(zweite, 'api_key=')).toBe(1);
  });

  it('kein Verdoppeln: ein abweichender oder doppelter Wert wird durch die Anmeldung ersetzt', async () => {
    const f = seiten(
      json({ items: [{ id: 1 }], next: '?seite=2&api_key=alt&api_key=noch-einer' }),
      json({ items: [] })
    );
    await lauf(schritt({ mode: 'nextUrl', nextPath: 'next' }));
    const zweite = String(f.mock.calls[1]?.[0]);
    expect(zaehle(zweite, 'api_key=')).toBe(1);
    expect(zweite).toContain(`api_key=${KANARIE}`);
    expect(zweite).toContain('seite=2');
  });

  it('die Ursprungsbindung bleibt: fremder Ursprung bricht ab, der Schlüssel geht nicht hin', async () => {
    const f = seiten(
      json({ items: [{ id: 1 }] }, '<https://andere.example/liste?seite=2>; rel="next"'),
      json({ items: [] })
    );
    const err = await fange(lauf(schritt({ mode: 'link' })));
    expect(alsText(err)).toMatch(/next page is on https:\/\/andere\.example/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('ohne Query-Anmeldung bleibt die Folgeadresse unverändert (ADR 0436)', async () => {
    const ohne = { ...CONNECTOR, auth: { kind: 'none' as const } };
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) =>
      /application_http_connector/.test(String(sql))
        ? { rows: [{ id: 5, app_id: 1, name: 'wetter', config: ohne, is_active: true }] }
        : datenbank(String(sql), params ?? [])
    );
    const naechste = `${BASIS}/bot${PFAD_KANARIE}/liste?$skiptoken=X1`;
    const f = seiten(json({ items: [{ id: 1 }], next: naechste }), json({ items: [] }));
    await lauf(schritt({ mode: 'nextUrl', nextPath: 'next' }));
    expect(String(f.mock.calls[1]?.[0])).toBe(naechste);
  });
});

// ── The error path with real exceptions (rework of ADR 0437) ─────────────────────────────────

describe('Fehlerweg: DOMException und eingefrorene Ausnahmen — der Helfer wirft nie selbst', () => {
  const step = () =>
    httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: '/wetter',
      httpConnectorId: 5,
      expectOk: true,
    });
  const ZEITLIMIT = /nicht erreichbar: Zeitlimit überschritten/;

  it('Zeitüberschreitung (DOMException TimeoutError) an jedem Eingang: die fachliche Meldung kommt an', async () => {
    verhalten = 'zeitlimit';
    const dbg = await runDataSourceQuery(elementQuelle, kontext(), true, true, true, true);
    expect(dbg.debug?.error).toMatch(ZEITLIMIT);
    expect(dbg.debug?.text).toBe(`GET ${BASIS}/bot***/wetter?ort=Bonn&api_key=***`);
    const ohne = await fange(runDataSourceQuery(elementQuelle, kontext(), true, false, true));
    const test = await fange(service.testHttpConnector(1, 5));
    const mcp = await fange(service.queryHttpConnector(1, 5, { path: '/x' }));
    const schritt = await fange(
      runHttpStep(step(), { context: kontext(), isAdmin: true, appId: 1 })
    );
    const paging = await fange(
      runPagedApiQuery(elementQuelle, kontext(), true, { limit: 10, offset: 0 })
    );
    for (const e of [ohne, test, mcp, schritt, paging]) {
      expect(alsText(e)).toMatch(ZEITLIMIT);
      expect(alsText(e)).not.toMatch(/Cannot set property|read only/);
    }
    const route = await request(app)
      .post('/api/admin/http-connectors/5/test')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(route.status).toBe(400);
    expect(route.body.message).toMatch(ZEITLIMIT);
    sauber([dbg, ohne, test, mcp, schritt, paging, route.text]);
  });

  it('der eigene Abbruch nach der Zeitgrenze: „timed out“ (Test-Knopf, MCP-Abruf)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // A remote system that never answers — only the signal ends the fetch, as with `fetch`.
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => {
          gesendet.push(`${url} ${JSON.stringify(init?.headers ?? {})}`);
          return new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          });
        })
      );
      const test = fange(service.testHttpConnector(1, 5));
      await vi.advanceTimersByTimeAsync(15_000);
      const mcp = fange(service.queryHttpConnector(1, 5, { path: '/x' }));
      await vi.advanceTimersByTimeAsync(20_000);
      const [t, m] = await Promise.all([test, mcp]);
      expect(alsText(t)).toMatch(/HTTP connector test timed out/);
      expect(alsText(m)).toMatch(/HTTP connector query timed out/);
      sauber([t, m]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Abbruch beim Lesen des Körpers (DOMException AbortError) im Schritt und in der Quelle', async () => {
    verhalten = 'abbruch-beim-lesen';
    const schritt = await fange(
      runHttpStep(step(), { context: kontext(), isAdmin: true, appId: 1 })
    );
    expect(schritt).toBeInstanceOf(DOMException);
    expect((schritt as DOMException).name).toBe('AbortError');
    const dbg = await runDataSourceQuery(elementQuelle, kontext(), true, true, true, true);
    expect(dbg.debug?.errorKind).toBe('timeout');
    sauber([schritt, dbg]);
  });

  it('eingefrorene Ausnahme mit der Adresse — als Ursache und als Ausnahme selbst', async () => {
    for (const v of ['eingefroren', 'eingefroren-beim-lesen'] as const) {
      verhalten = v;
      const schritt = await fange(
        runHttpStep(step(), { context: kontext(), isAdmin: true, appId: 1 })
      );
      const dbg = await runDataSourceQuery(elementQuelle, kontext(), true, true, true, true);
      const mcp = await fange(service.queryHttpConnector(1, 5, { path: '/x' }));
      expect(alsText(schritt), v).not.toMatch(/Cannot assign|read only/);
      expect(dbg.debug?.error, v).toContain('***');
      laufSchritte = [];
      aktionsSchritte = [step()];
      const lauf = await runAction(1, 3, {
        context: kontext(),
        isAdmin: true,
        username: 'admin',
        input: {},
      });
      expect(lauf.status).toBe('error');
      sauber([schritt, dbg, mcp, lauf]);
    }
  });
});

describe('OAuth2: jeder hinausgeschickte Zugriffstoken ist ein Geheimnis der Anfrage', () => {
  const TOKEN_URL = 'https://93.184.216.35/oauth2/token';
  const OAUTH: HttpConnectorConfig = {
    baseUrl: BASIS,
    auth: {
      kind: 'oauth2_client',
      tokenUrl: TOKEN_URL,
      clientIdRef: 'morfira',
      clientSecretRef: '${secret:env:APP_SECRET_KANARIE}',
    },
  };

  it('auch der Token nach einer Erneuerung mitten im Lauf, wenn die Gegenstelle ihn zitiert', async () => {
    resetOAuth2TokenCache();
    mitConnector(OAUTH);
    let tokens = 0;
    let api = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { headers?: Record<string, string> }) => {
        gesendet.push(`${url} ${JSON.stringify(init?.headers ?? {})}`);
        if (url === TOKEN_URL) {
          tokens += 1;
          return Promise.resolve(
            response({
              status: 200,
              body: JSON.stringify({
                access_token: `zugriffstoken-nummer-${tokens}`,
                expires_in: 3600,
              }),
              contentType: 'application/json',
            })
          );
        }
        api += 1;
        // Run 1: success (token 1 is in memory). Run 2: token 1 rejected → renewal →
        // token 2, and the remote system quotes the headers in its refusal.
        const status = api === 1 ? 200 : api === 2 ? 401 : 403;
        return Promise.resolve(
          response({
            status,
            body: JSON.stringify(
              status === 200 ? [] : { message: `nope, you sent ${JSON.stringify(init?.headers)}` }
            ),
            contentType: 'application/json',
          })
        );
      })
    );
    const schritt = httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: '/x',
      httpConnectorId: 5,
      expectOk: true,
    });
    await runHttpStep(schritt, { context: kontext(), isAdmin: true, appId: 1 });
    const err = await fange(runHttpStep(schritt, { context: kontext(), isAdmin: true, appId: 1 }));
    expect(tokens, 'die Erneuerung fand statt').toBe(2);
    expect(gesendet.join('\n')).toContain('Bearer zugriffstoken-nummer-2');
    expect(alsText(err)).toMatch(/HTTP 403: nope/);
    expect(alsText(err)).not.toMatch(/zugriffstoken-nummer/);
    expect(spuren()).not.toMatch(/zugriffstoken-nummer/);
  });

  it('api-Quelle: die Debug-Meldung zitiert den Token nicht', async () => {
    resetOAuth2TokenCache();
    mitConnector(OAUTH);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { headers?: Record<string, string> }) =>
        Promise.resolve(
          url === TOKEN_URL
            ? response({
                status: 200,
                body: JSON.stringify({ access_token: 'zugriffstoken-quelle', expires_in: 3600 }),
                contentType: 'application/json',
              })
            : response({
                status: 403,
                body: JSON.stringify({ message: `you sent ${JSON.stringify(init?.headers)}` }),
                contentType: 'application/json',
              })
        )
      )
    );
    const r = await runDataSourceQuery(
      { type: 'api', httpConnectorId: 5, endpoint: '/x' },
      kontext(),
      true,
      true,
      true,
      true
    );
    expect(r.debug?.error).toMatch(/Bearer \*\*\*/);
    expect(JSON.stringify(r)).not.toContain('zugriffstoken-quelle');
  });
});

describe('OAuth2 mit verbundenem Konto (ADR 0442): Zugriffs- und Erneuerungstoken bleiben drinnen', () => {
  const TOKEN_URL = 'https://93.184.216.35/oauth2/token';
  const ERNEUERUNG = 'erneuerungstoken-kanarie-Pz4';
  const USER: HttpConnectorConfig = {
    baseUrl: BASIS,
    // `connector_call` (ADR 0440) also carries the connected account.
    operations: CONNECTOR.operations!,
    auth: {
      kind: 'oauth2_user',
      authorizeUrl: 'https://93.184.216.35/authorize',
      tokenUrl: TOKEN_URL,
      clientIdRef: 'morfira',
      clientSecretRef: '${secret:env:APP_SECRET_KANARIE}',
    },
  };

  async function verbunden() {
    const { setOAuth2UserStore } = await import('../services/http-connectors/oauth2-user.js');
    const { testSpeicher } = await import('./helpers/oauth2-user-speicher.js');
    const { encryptSecret } = await import('../services/secrets/crypto.js');
    const vorher = process.env['SECRETS_KEY'];
    process.env['SECRETS_KEY'] = 'adresse-secrets-key-0123456789abcdef';
    const s = testSpeicher();
    s.verbindungen.set(5, {
      connectorId: 5,
      generation: 1,
      refreshCiphertext: encryptSecret(ERNEUERUNG, process.env['SECRETS_KEY']),
      tokenUrl: TOKEN_URL,
      clientId: 'morfira',
      revocationUrl: null,
      issuer: null,
      clientSecretRef: '${secret:env:APP_SECRET_KANARIE}',
      grantedScope: null,
      account: { source: 'none' },
      connectedBy: 'anna',
      connectedAt: new Date().toISOString(),
      refreshedAt: null,
      status: 'connected',
      statusReason: null,
    });
    setOAuth2UserStore(s);
    return () => {
      setOAuth2UserStore(undefined);
      if (vorher === undefined) delete process.env['SECRETS_KEY'];
      else process.env['SECRETS_KEY'] = vorher;
    };
  }

  it('die Gegenstelle zitiert die Kopfzeilen — kein Token in Fehler, Protokoll oder Log', async () => {
    resetOAuth2TokenCache();
    mitConnector(USER);
    const zurueck = await verbunden();
    try {
      let n = 0;
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init?: { headers?: Record<string, string>; body?: unknown }) => {
          gesendet.push(
            `${url} ${JSON.stringify(init?.headers ?? {})} ${String(init?.body ?? '')}`
          );
          if (url === TOKEN_URL) {
            n += 1;
            return Promise.resolve(
              response({
                status: 200,
                body: JSON.stringify({
                  access_token: `konto-zugriffstoken-${n}`,
                  refresh_token: `${ERNEUERUNG}-rotiert-${n}`,
                  expires_in: 3600,
                }),
                contentType: 'application/json',
              })
            );
          }
          return Promise.resolve(
            response({
              status: 403,
              body: JSON.stringify({ message: `you sent ${JSON.stringify(init?.headers)}` }),
              contentType: 'application/json',
            })
          );
        })
      );
      const schritt = httpRequestStepSchema.parse({
        type: 'http_request',
        method: 'GET',
        url: '/x',
        httpConnectorId: 5,
        expectOk: true,
      });
      const err = await fange(
        runHttpStep(schritt, { context: kontext(), isAdmin: true, appId: 1 })
      );
      expect(gesendet.join('\n')).toContain('Bearer konto-zugriffstoken-1');
      expect(alsText(err)).toMatch(/HTTP 403/);
      expect(alsText(err)).not.toMatch(/konto-zugriffstoken|erneuerungstoken-kanarie/);
      expect(spuren()).not.toMatch(/konto-zugriffstoken|erneuerungstoken-kanarie/);
      // The same case through the `connector_call` step (workflow): the parts (`gegenstelle`)
      // carry no token either — the remote system quoted it, the redaction applies before.
      const wf = workflowConnectorCallStepSchema.parse({
        id: 's1',
        type: 'connector_call',
        httpConnectorId: 5,
        operation: 'wetter',
        targetAppId: 1,
      });
      const errCall = await fange(
        getWorkflowStepHandler('connector_call')!(wf, {
          context: kontext(),
          vars: {},
          signal: new AbortController().signal,
        } as unknown as Parameters<NonNullable<ReturnType<typeof getWorkflowStepHandler>>>[1])
      );
      const info = JSON.stringify((errCall as { info?: unknown }).info ?? {});
      expect(info).toMatch(/connector_status/);
      expect(alsText(errCall) + info).not.toMatch(/konto-zugriffstoken|erneuerungstoken-kanarie/);
      expect(spuren()).not.toMatch(/konto-zugriffstoken|erneuerungstoken-kanarie/);
    } finally {
      zurueck();
    }
  });

  it('die Token-Adresse wiederholt den Erneuerungstoken in ihrer Absage — getilgt', async () => {
    resetOAuth2TokenCache();
    mitConnector(USER);
    const zurueck = await verbunden();
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) =>
          Promise.resolve(
            url === TOKEN_URL
              ? response({
                  status: 400,
                  body: JSON.stringify({
                    error: 'invalid_request',
                    error_description: `bad refresh_token ${ERNEUERUNG}`,
                  }),
                  contentType: 'application/json',
                })
              : response({ status: 200, body: '[]', contentType: 'application/json' })
          )
        )
      );
      const err = await fange(service.queryHttpConnector(1, 5, { path: '/x' }));
      expect(alsText(err)).toMatch(/invalid_request/);
      expect(alsText(err)).not.toContain(ERNEUERUNG);
      expect(spuren()).not.toContain(ERNEUERUNG);
    } finally {
      zurueck();
    }
  });
});

describe('Erst tilgen, dann kürzen', () => {
  it('eine Antwort ohne JSON, die das Geheimnis an der Schnittkante zitiert', async () => {
    verhalten = 'kein-json-am-schnitt';
    const r = await runDataSourceQuery(elementQuelle, kontext(), true, true, true, true);
    expect(r.debug?.error).toMatch(/Die Antwort war kein JSON/);
    expect(r.debug?.error).not.toContain(PFAD_KANARIE.slice(0, 6));
    const p = await fange(
      runPagedApiQuery(elementQuelle, kontext(), true, { limit: 1, offset: 0 })
    );
    expect(alsText(p)).not.toContain(PFAD_KANARIE.slice(0, 6));
    sauber([r, p]);
  });

  it('ungültiges JSON: keine Meldung des Parsers, die ein Fenster des Körpers zitiert', async () => {
    verhalten = 'json-kaputt';
    const mcp = await fange(service.queryHttpConnector(1, 5, { path: '/x' }));
    const post = await fange(
      service.postHttpConnectorBytes(1, 5, '/upload', {}, new Uint8Array([1]), 'image/png')
    );
    for (const e of [mcp, post]) {
      expect(alsText(e)).toMatch(/Upstream did not return valid JSON/);
      expect(alsText(e)).not.toContain(PFAD_KANARIE.slice(0, 6));
    }
    sauber([mcp, post]);
  });
});

describe('Antworten, die die Anfrage zurückspiegeln (ADR 0437, Entscheidung 7)', () => {
  it('Schritt ohne paginate: Körper und Link-Kopf im Ergebnis, Lauf-Protokoll, get_run_detail', async () => {
    verhalten = 'spiegel';
    aktionsSchritte = [
      {
        type: 'http_request',
        method: 'GET',
        url: '/wetter?ort=Bonn',
        httpConnectorId: 5,
        resultKey: 'w',
      },
    ];
    const lauf = await runAction(1, 3, {
      context: kontext(),
      isAdmin: true,
      username: 'admin',
      input: {},
    });
    expect(lauf.status).toBe('success');
    const ausgabe = laufSchritte[0]?.['output'] as {
      body: { next: string; results: { self: string }[] };
      headers: Record<string, string>;
    };
    expect(ausgabe.body.next).toContain('api_key=***&page=2');
    expect(ausgabe.headers['link']).toContain('api_key=***');
    const werkzeug = AGENT_TOOLS.find((t) => t.definition.name === 'get_run_detail')!;
    const detail = await werkzeug.handler(
      { kind: 'action', runId: 1 },
      { appId: 1, username: 'admin' }
    );
    sauber([lauf, detail]);
  });

  it('api-Quelle ohne rootPath, Server-Paging, test_data_source, MCP, Workflow-Variablen', async () => {
    verhalten = 'spiegel';
    // Free path for agents only without operations (ADR 0446); source and step are unaffected.
    mitConnector(OHNE_OPERATIONEN);
    const r = await runDataSourceQuery(elementQuelle, kontext(), true, false, true);
    expect(JSON.stringify(r.rows)).toContain('api_key=***');
    const p = await runPagedApiQuery(elementQuelle, kontext(), true, { limit: 1, offset: 0 });
    const t = await DIAGNOSTIC_TOOLS.find((x) => x.definition.name === 'test_data_source')!.handler(
      { dataSource: elementQuelle },
      { appId: 1, username: 'admin' }
    );
    const client = {
      id: 9,
      name: 'pruefung',
      scopes: [SCOPE_CONNECTORS_READ],
      appIds: [],
      fachrolle: null,
      verantwortlich: 'admin',
    } as unknown as Parameters<typeof callHttpConnectorTool>[1];
    const mcp = await callHttpConnectorTool(
      { app: 'demo', connector: 'wetter', path: '/x' },
      client
    );
    const vars: Record<string, unknown> = {};
    await getWorkflowStepHandler('http_request')!(
      workflowHttpRequestStepSchema.parse({
        id: 's1',
        type: 'http_request',
        method: 'GET',
        url: '/x',
        httpConnectorId: 5,
        targetAppId: 1,
        resultKey: 'w',
      }),
      { context: kontext(), vars, signal: new AbortController().signal } as unknown as Parameters<
        NonNullable<ReturnType<typeof getWorkflowStepHandler>>
      >[1]
    );
    sauber([r, p, t, mcp, vars]);
  });

  it('das eigene Blättern liest die Folgeadresse vor dem Tilgen — und das Ergebnis ist getilgt', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: { headers?: Record<string, string> }) => {
        gesendet.push(`${url} ${JSON.stringify(init?.headers ?? {})}`);
        n += 1;
        return Promise.resolve(
          response({
            status: 200,
            body: JSON.stringify(
              n === 1 ? { items: [{ self: url }], next: `${url}&page=2` } : { items: [] }
            ),
            contentType: 'application/json',
          })
        );
      })
    );
    const out = await runHttpStep(
      httpRequestStepSchema.parse({
        type: 'http_request',
        method: 'GET',
        url: '/liste?ort=Bonn',
        httpConnectorId: 5,
        paginate: { mode: 'nextUrl', itemsPath: 'items', nextPath: 'next', maxPages: 5 },
      }),
      { context: kontext(), isAdmin: true, appId: 1 }
    );
    expect(n).toBe(2);
    expect(gesendet[1]).toContain(`/liste?ort=Bonn&api_key=${KANARIE}&page=2`);
    expect(JSON.stringify(out)).toContain('api_key=***');
    sauber([out]);
  });

  it('eine getilgte Folgeadresse funktioniert über denselben Connector weiter (die Anmeldung ersetzt `***`)', async () => {
    // Without a path secret: a `bot***` in the path would stay broken (limit, ADR 0437).
    mitConnector({ ...CONNECTOR, baseUrl: BASIS });
    verhalten = 'spiegel';
    const erst = (await runHttpStep(
      httpRequestStepSchema.parse({
        type: 'http_request',
        method: 'GET',
        url: '/wetter?ort=Bonn',
        httpConnectorId: 5,
      }),
      { context: kontext(), isAdmin: true, appId: 1 }
    )) as { body: { next: string } };
    expect(erst.body.next).toBe(`${BASIS}/wetter?ort=Bonn&api_key=***&page=2`);
    verhalten = 'ok';
    gesendet.length = 0;
    await runHttpStep(
      httpRequestStepSchema.parse({
        type: 'http_request',
        method: 'GET',
        url: erst.body.next,
        httpConnectorId: 5,
      }),
      { context: kontext(), isAdmin: true, appId: 1 }
    );
    expect(gesendet[0]?.split(' ')[0]).toBe(`${BASIS}/wetter?ort=Bonn&api_key=${KANARIE}&page=2`);
  });
});

describe('RequestSecrets — Nachbesserungen', () => {
  it('Schreibweisen: wie `URL` einen Pfad serialisiert, und doppelt kodiert', () => {
    const s = new RequestSecrets();
    s.addValue('ab|cd ef12');
    const adresse = new URL('https://x.example/botab|cd ef12/y').toString();
    expect(s.redact(`error for ${adresse}`)).toBe('error for https://x.example/bot***/y');
    const s2 = new RequestSecrets();
    s2.addValue('Zm9vYmFy+/==');
    const innen = new URL('https://x.example/y');
    innen.searchParams.set('k', 'Zm9vYmFy+/==');
    expect(s2.redact(`u=${encodeURIComponent(innen.toString())}`)).not.toMatch(/Zm9vYmFy/i);
  });

  it('ein aufgelöster Wert mit `${` ist ein Geheimnis; ein unaufgelöster Verweis nicht', async () => {
    const s = new RequestSecrets();
    const aufloesen = s.track(async () => 'pa${ss}word123');
    await aufloesen('${secret:db:x}');
    expect(s.redact('sent pa${ss}word123')).toBe('sent ***');
    const leer = new RequestSecrets();
    await leer.track(async (raw) => raw)('${secret:db:x}');
    expect(leer.isEmpty).toBe(true);
  });

  it('redactError: eigene Eigenschaften, AggregateError, schlichtes Objekt — und wirft nie', () => {
    const s = new RequestSecrets();
    s.addValue('longsecret1234');
    const mitProp = Object.assign(new TypeError('Invalid URL'), {
      input: 'https://h/?k=longsecret1234',
      details: { u: 'longsecret1234' },
    });
    const a = s.redactError(mitProp);
    expect(JSON.stringify({ ...a, m: a.message })).not.toContain('longsecret1234');
    const agg = s.redactError(new AggregateError([new Error('inner longsecret1234')], 'outer'));
    expect((agg.errors[0] as Error).message).toBe('inner ***');
    expect(JSON.stringify(s.redactError({ message: 'longsecret1234' }))).not.toContain(
      'longsecret'
    );
    // A DOMException without a secret is not touched (its `message` has only a getter).
    const dom = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    expect(s.redactError(dom)).toBe(dom);
    // A DOMException with a secret is sanitized without throwing.
    const domGeheim = new DOMException('failed at longsecret1234', 'AbortError');
    const d = s.redactError(domGeheim);
    expect(d.message).toBe('failed at ***');
    expect(d.name).toBe('AbortError');
  });

  it('redactError: eine eingefrorene Ausnahme wird durch einen bereinigten Ersatz gleichen Typs ersetzt', async () => {
    const s = new RequestSecrets();
    s.addValue('longsecret1234');
    const { AppError } = await import('../middleware/error-handler.js');
    const fest = Object.freeze(new AppError(400, 'CONNECTOR_ERROR', 'bad longsecret1234'));
    const neu = s.redactError(fest);
    expect(neu).not.toBe(fest);
    expect(neu).toBeInstanceOf(AppError);
    expect(neu.statusCode).toBe(400);
    expect(neu.code).toBe('CONNECTOR_ERROR');
    expect(neu.message).toBe('bad ***');
    expect(neu.stack ?? '').not.toContain('longsecret1234');
  });

  it('redactData: erst ab acht Zeichen, kopiert nur, was sich ändert', () => {
    const s = new RequestSecrets();
    s.addValue('2024');
    s.addValue('langer-schluessel');
    const daten = { a: 'Rechnung-2024.pdf', b: ['x langer-schluessel y'], c: { d: 1 } };
    const neu = s.redactData(daten);
    expect(neu).toEqual({ a: 'Rechnung-2024.pdf', b: ['x *** y'], c: { d: 1 } });
    expect(neu.c).toBe(daten.c);
    const ohne = { a: 'nichts' };
    expect(s.redactData(ohne)).toBe(ohne);
  });

  it('der Parameter-Name auch kodiert in einer zitierten Adresse', () => {
    const s = new RequestSecrets();
    s.addParam('api key');
    expect(s.redact('https://h/x?api+key=abc&z=1')).toBe('https://h/x?api+key=***&z=1');
    expect(s.redact('https://h/x?api%20key=abc')).toBe('https://h/x?api%20key=***');
  });
});

describe('Dateiname und Blättern — Nachbesserungen', () => {
  it('ein Name der Gegenstelle (Content-Disposition) bleibt, auch mit kurzem Passwort darin', async () => {
    mitConnector({
      baseUrl: BASIS,
      auth: { kind: 'basic', userRef: 'u', passwordRef: '2024' },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          response({
            status: 200,
            body: 'PDF',
            contentType: 'application/pdf',
            disposition: 'attachment; filename="Rechnung-2024.pdf"',
          })
        )
      )
    );
    const out = (await runHttpStep(
      httpRequestStepSchema.parse({
        type: 'http_request',
        method: 'GET',
        url: '/2024',
        httpConnectorId: 5,
        responseAs: 'base64',
      }),
      { context: kontext(), isAdmin: true, appId: 1 }
    )) as { body: { filename: string } };
    expect(out.body.filename).toBe('Rechnung-2024.pdf');
  });

  it('abweichender Wert: nur der Anmelde-Parameter wird ersetzt, die übrige Query bleibt wörtlich', async () => {
    const f = vi.fn();
    f.mockResolvedValueOnce(
      response({
        status: 200,
        body: JSON.stringify({ items: [{ id: 1 }], next: '/liste?api_key=fremd&$skiptoken=a%2Cb' }),
        contentType: 'application/json',
      })
    );
    f.mockResolvedValueOnce(
      response({ status: 200, body: '{"items":[]}', contentType: 'application/json' })
    );
    vi.stubGlobal('fetch', f);
    await runHttpStep(
      httpRequestStepSchema.parse({
        type: 'http_request',
        method: 'GET',
        url: '/liste',
        httpConnectorId: 5,
        paginate: { mode: 'nextUrl', itemsPath: 'items', nextPath: 'next', maxPages: 3 },
      }),
      { context: kontext(), isAdmin: true, appId: 1 }
    );
    expect(String(f.mock.calls[1]?.[0])).toBe(`${BASIS}/liste?api_key=${KANARIE}&$skiptoken=a%2Cb`);
  });
});
