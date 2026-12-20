import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...args: unknown[]) => queryMock(...args), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const settings = new Map<string, string | null>();
vi.mock('../services/instance-settings.js', () => ({
  getInstanceSetting: vi.fn(async (key: string) => settings.get(key) ?? null),
}));

const { performHttpRequest } = await import('../services/http-fetch.js');
const { queryHttpConnector, fetchHttpConnectorBytes, postHttpConnectorBytes, testHttpConnector } =
  await import('../services/http-connectors/service.js');
const { runPagedApiQuery } = await import('../services/data-source-api-page.js');
const { remoteDriver } = await import('../services/connectors/drivers/remote.js');
const { dispatchToSolverService, SOLVER_URL_KEY } =
  await import('../services/solver/service-client.js');
const { response } = await import('./helpers/http-response.js');

// GUARD for the one fetch path (ADR 0170).
//
// Only `performHttpRequest` was checked for following redirects. The connector service, SSE proxy, the
// server paging of the `api` source (reachable for `viewer` through the user assistant) and
// the internal services called `fetch` bare: the guard saw the start address, `fetch` then followed
// every 3xx itself — and `json()`/`arrayBuffer()` read the whole body before any limit applied.
// And `performHttpRequest` itself sent all headers along on a hop to a foreign origin,
// including the connector's credentials.

const PUBLIC = 'https://93.184.216.34';
const METADATEN = 'http://169.254.169.254/latest/meta-data';

function connector(config: HttpConnectorConfig) {
  queryMock.mockResolvedValue({
    rows: [{ id: 1, app_id: 1, name: 'c', config, is_active: true }],
  });
}

function ctx(): ContextTree {
  return {
    sys: {},
    user: { IS_ADMIN: false },
    app: { APP_ID: 1, APP_NAME: 'x' },
    page: { PAGE_ID: 0, elements: {} },
    params: {},
    flow: {},
  } as unknown as ContextTree;
}

/** First a redirect, then (should it ever come to that) a harmless response. */
function redirectTo(location: string, status = 302) {
  return vi
    .fn()
    .mockResolvedValueOnce(response({ status, location }))
    .mockResolvedValue(response({ status: 200, body: '[]', contentType: 'application/json' }));
}

beforeEach(() => {
  queryMock.mockReset();
  settings.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('Weiterleitungen gehen an jedem Eingang erneut durch den Guard', () => {
  it('der Connector-Abruf folgt keiner Weiterleitung auf die Metadaten-Adresse', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'none' } });
    const fetchMock = redirectTo(METADATEN);
    vi.stubGlobal('fetch', fetchMock);

    await expect(queryHttpConnector(1, 1, { path: '/items' })).rejects.toThrow(/private range/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('die Allowlist eines Connectors gilt für seinen Host, nicht für das Weiterleitungsziel', async () => {
    // A connector in the intranet (ADR 0039): exactly its host is allowed, no neighbor.
    connector({
      baseUrl: 'http://10.0.0.5',
      auth: { kind: 'none' },
      allowPrivateHosts: ['10.0.0.5'],
    });
    const fetchMock = redirectTo('http://10.0.0.6/admin');
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHttpConnectorBytes(1, 1, '/bild')).rejects.toThrow(/private range/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('der Verbindungstest folgt nicht selbst', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'none' } });
    const fetchMock = redirectTo(METADATEN);
    vi.stubGlobal('fetch', fetchMock);

    await expect(testHttpConnector(1, 1)).rejects.toThrow(/private range/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('das Server-Paging der api-Quelle folgt keiner Weiterleitung ins interne Netz', async () => {
    const fetchMock = redirectTo(METADATEN);
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runPagedApiQuery({ type: 'api', endpoint: `${PUBLIC}/runs` }, ctx(), false, {
        limit: 10,
        offset: 0,
      })
    ).rejects.toThrow(/private range/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ein interner Dienst wird nie weitergeleitet — auch nicht auf eine öffentliche Adresse', async () => {
    const fetchMock = redirectTo(`${PUBLIC}/woanders`, 307);
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      remoteDriver.query(
        { id: 7, appId: 1, type: 'remote', config: { host: '203.0.113.5', database: 'd' } },
        'SELECT 1',
        []
      )
    ).rejects.toThrow(/redirect/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('der Solver-Auftrag mit Rückruf-Geheimnis geht an genau die eingestellte Adresse', async () => {
    settings.set(SOLVER_URL_KEY, 'http://203.0.113.9:8000');
    const fetchMock = redirectTo(`${PUBLIC}/solve`, 307);
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      dispatchToSolverService({
        jobId: 1,
        token: 'rueckruf-token',
        callbackUrl: 'http://backend:3001/x',
        instance: { direction: 'max', vars: [], constraints: [] },
        engine: 'e',
        seed: 1,
        timeBudgetMs: 1000,
      })
    ).rejects.toThrow(/redirect/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Antworten werden mit Grenze gelesen, nicht erst angenommen', () => {
  it('der Byte-Abruf bricht eine überlange Antwort ab, bevor sie vollständig da ist', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'none' } });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        response({
          status: 200,
          body: 'x',
          contentLength: 26 * 1024 * 1024,
          contentType: 'image/png',
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchHttpConnectorBytes(1, 1, '/gross')).rejects.toMatchObject({
      statusCode: 413,
    });
  });
});

describe('Zugangsdaten bleiben beim Ursprung, dem sie zugedacht sind', () => {
  const headers = {
    Authorization: 'Bearer geheim',
    Cookie: 'sitzung=1',
    'Proxy-Authorization': 'Basic eA==',
    'X-Api-Key': 'connector-schluessel',
    'X-Morfira-User': 'anwender',
    Accept: 'application/json',
  };

  it('ein Hop auf einen fremden Ursprung verliert jede Zugangs-Kopfzeile', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 302, location: 'https://93.184.216.35/cdn' }))
      .mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await performHttpRequest({ url: `${PUBLIC}/x`, method: 'GET', headers, resolveDns: false });
    const zweiter = (fetchMock.mock.calls[1]?.[1] as { headers: Record<string, string> }).headers;
    expect(zweiter).toEqual({ Accept: 'application/json' });
  });

  it('auch ein Wechsel von https auf http ist ein fremder Ursprung', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 301, location: 'http://93.184.216.34/x' }))
      .mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await performHttpRequest({ url: `${PUBLIC}/x`, method: 'GET', headers, resolveDns: false });
    const zweiter = (fetchMock.mock.calls[1]?.[1] as { headers: Record<string, string> }).headers;
    expect(zweiter).not.toHaveProperty('Authorization');
  });

  it('auf demselben Ursprung reisen die Kopfzeilen weiter', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 302, location: '/neu' }))
      .mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await performHttpRequest({ url: `${PUBLIC}/x`, method: 'GET', headers, resolveDns: false });
    const zweiter = (fetchMock.mock.calls[1]?.[1] as { headers: Record<string, string> }).headers;
    expect(zweiter).toEqual(headers);
  });

  it('der Connector schickt seinen Schlüssel nicht an das Weiterleitungsziel', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'header', name: 'X-Api-Key', valueRef: 'k-123' } });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 302, location: 'https://93.184.216.35/datei' }))
      .mockResolvedValue(response({ status: 200, body: 'bytes', contentType: 'image/png' }));
    vi.stubGlobal('fetch', fetchMock);

    await fetchHttpConnectorBytes(1, 1, '/datei');
    const erster = (fetchMock.mock.calls[0]?.[1] as { headers: Record<string, string> }).headers;
    const zweiter = (fetchMock.mock.calls[1]?.[1] as { headers: Record<string, string> }).headers;
    expect(erster['X-Api-Key']).toBe('k-123');
    expect(zweiter).not.toHaveProperty('X-Api-Key');
  });
});

describe('Bytes senden geht denselben Weg (ADR 0226)', () => {
  it('schickt rohe Bytes mit ihrem Typ und dem Schlüssel des Connectors an seinen Host', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'header', name: 'X-Api-Key', valueRef: 'k-123' } });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        response({ status: 201, body: '{"filename":"a.png"}', contentType: 'application/json' })
      );
    vi.stubGlobal('fetch', fetchMock);

    const bytes = new Uint8Array([1, 2, 3]);
    const out = await postHttpConnectorBytes(
      1,
      1,
      '/notes/n/attachments',
      { filename: 'a.png' },
      bytes,
      'image/png'
    );
    expect(out).toEqual({ filename: 'a.png' });
    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      { method: string; headers: Record<string, string>; body: Uint8Array },
    ];
    expect(url).toBe(`${PUBLIC}/notes/n/attachments?filename=a.png`);
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('image/png');
    expect(init.headers['X-Api-Key']).toBe('k-123');
    expect(Array.from(init.body)).toEqual([1, 2, 3]);
  });

  it('folgt keiner Weiterleitung ins interne Netz', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'none' } });
    vi.stubGlobal('fetch', redirectTo(METADATEN, 307));
    await expect(
      postHttpConnectorBytes(1, 1, '/x', {}, new Uint8Array([1]), 'image/png')
    ).rejects.toThrow();
  });

  it('gibt den Status einer Ablehnung weiter statt ihn zu glätten', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'none' } });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response({
            status: 413,
            body: '{"message":"Attachment exceeds the size limit"}',
            contentType: 'application/json',
          })
        )
    );
    await expect(
      postHttpConnectorBytes(1, 1, '/x', {}, new Uint8Array([1]), 'image/png')
    ).rejects.toMatchObject({ statusCode: 413, code: 'TOO_LARGE' });
  });

  it('reicht die Drossel der Gegenstelle als 429 weiter (Hochladen in Stücken, ADR 0503)', async () => {
    connector({ baseUrl: PUBLIC, auth: { kind: 'none' } });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        response({
          status: 429,
          body: '{"message":"Rate limit exceeded (120/min)"}',
          contentType: 'application/json',
        })
      )
    );
    await expect(
      postHttpConnectorBytes(1, 1, '/x', {}, new Uint8Array([1]), 'application/octet-stream')
    ).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
  });
});

describe('kein nackter Abruf neben dem einen Weg', () => {
  // Every file that calls `fetch(` directly is listed here **with a reason**. A new place must go through
  // `guardedFetch`/`performHttpRequest` — or justify here why its target needs no
  // check.
  const AUSNAHMEN: Record<string, string> = {
    'services/http-fetch.ts': 'der eine Abruf-Weg selbst',
    'services/ai/providers/openai-compatible.ts':
      'LLM-Verbindung: Adresse aus der Verwaltung, eigene Zeitgrenze, Antwort teils als Strom',
    'services/auth/providers/oidc.ts': 'Identitätsanbieter aus der Betreiber-Konfiguration',
    'services/ops/update-check.ts': 'Update-Feed aus der Betreiber-Konfiguration',
    'services/ai/core-agenten.ts':
      'Agenten-Brücke des Core (ADR 0510): Adresse aus der Core-Verbindung wie die LLM-Verbindung, eigene Zeitgrenze, Lauf teils als Strom',
  };

  it('nur die begründeten Dateien rufen fetch direkt', () => {
    const src = fileURLToPath(new URL('..', import.meta.url));
    const funde: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const pfad = join(dir, name);
        if (statSync(pfad).isDirectory()) {
          if (name !== '__tests__' && name !== 'node_modules') walk(pfad);
          continue;
        }
        if (!/\.ts$/.test(name) || /\.test\.ts$/.test(name)) continue;
        const code = readFileSync(pfad, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/.*$/gm, '');
        // `client.fetch(` (IMAP) and `guardedFetch(` are not HTTP fetches bypassing the path.
        if (/(?<![\w.])fetch\(/.test(code)) funde.push(relative(src, pfad).replace(/\\/g, '/'));
      }
    };
    walk(src);
    expect(funde.filter((f) => !(f in AUSNAHMEN)).sort()).toEqual([]);
  });
});
