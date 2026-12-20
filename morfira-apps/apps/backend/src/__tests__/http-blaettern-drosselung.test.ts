import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { httpRequestStepSchema, workflowHttpRequestStepSchema } from '@morfira/zod-schemas';

/**
 * Paging via `nextUrl`, the origin binding of `link`/`nextUrl`, and `Retry-After` (ADR 0436).
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { runHttpStep, retryAfterMs, HTTP_RETRY_WAIT_BUDGET_MS } =
  await import('../services/http-step.js');
const { readResponsePath, readVarPath } = await import('../services/var-path.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const { runDataSourceQuery } = await import('../services/data-source.js');
await import('../services/actions/steps-io.js');
await import('../services/workflows/steps.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { logger } = await import('../logger.js');
const { response } = await import('./helpers/http-response.js');

function ctx(extra: Record<string, unknown> = {}) {
  const context = buildSystemContextTree({ appId: 7, username: 'tester', isAdmin: true });
  context.vars = {};
  return { context, isAdmin: true, appId: 7, ...extra };
}

const json = (body: unknown, extra: { status?: number; link?: string } = {}) =>
  response({
    status: extra.status ?? 200,
    body: JSON.stringify(body),
    contentType: 'application/json',
    ...(extra.link ? { linkHeader: extra.link } : {}),
  });

/** A response with `Retry-After` (the test helper does not know that header). */
function gedrosselt(status: number, retryAfter?: string): Response {
  const r = response({ status, body: '{"message":"slow down"}', contentType: 'application/json' });
  if (retryAfter !== undefined) r.headers.set('retry-after', retryAfter);
  return r;
}

beforeEach(() => {
  vi.restoreAllMocks();
  queryMock.mockReset();
  resetOAuth2TokenCache();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ── Pfad-Leser ─────────────────────────────────────────────────────────────────────────────

describe('readResponsePath — Schlüssel mit Punkt', () => {
  const body = {
    '@odata.nextLink': 'https://graph.example/v1.0/users?$skiptoken=X',
    d: { '@odata.nextLink': 'tief', a: { b: 1 } },
    'a.b': 'wörtlich',
    a: { b: 'verschachtelt' },
  };

  it('findet den wörtlichen Schlüssel `@odata.nextLink`', () => {
    expect(readResponsePath(body, '@odata.nextLink')).toBe(
      'https://graph.example/v1.0/users?$skiptoken=X'
    );
    expect(readResponsePath(body, 'd.@odata.nextLink')).toBe('tief');
  });

  it('ohne wörtlichen Schlüssel liest es wie readVarPath', () => {
    expect(readResponsePath(body, 'd.a.b')).toBe(1);
    expect(readResponsePath(body, 'd.a.b')).toBe(readVarPath(body, 'd.a.b'));
    expect(readResponsePath(body, 'fehlt.x')).toBeUndefined();
  });

  it('readVarPath selbst bleibt unverändert (trennt an jedem Punkt)', () => {
    expect(readVarPath(body, '@odata.nextLink')).toBeUndefined();
    expect(readVarPath(body, 'a.b')).toBe('verschachtelt');
  });
});

// ── nextUrl and origin ────────────────────────────────────────────────────────────────────────

describe('Blättern mit nextUrl (Microsoft Graph, OData)', () => {
  it('folgt `@odata.nextLink` aus dem Body', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          value: [{ id: 1 }],
          '@odata.nextLink': 'https://93.184.216.34/v1.0/users?$skiptoken=abc',
        })
      )
      .mockResolvedValueOnce(json({ value: [{ id: 2 }] }));
    vi.stubGlobal('fetch', fetchMock);

    const out = (await runHttpStep(
      {
        method: 'GET',
        url: 'https://93.184.216.34/v1.0/users',
        paginate: { mode: 'nextUrl', itemsPath: 'value', nextPath: '@odata.nextLink', maxPages: 5 },
      },
      ctx()
    )) as { body: unknown[]; pages: number };

    expect(out.body).toEqual([{ id: 1 }, { id: 2 }]);
    expect(out.pages).toBe(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://93.184.216.34/v1.0/users?$skiptoken=abc');
  });

  it('eine relative nächste Adresse gilt gegen die aktuelle Seite', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ items: [{ id: 1 }], next: '/api/x?seite=2' }))
      .mockResolvedValueOnce(json({ items: [{ id: 2 }], next: null }));
    vi.stubGlobal('fetch', fetchMock);
    await runHttpStep(
      {
        method: 'GET',
        url: 'https://93.184.216.34/api/x',
        paginate: { mode: 'nextUrl', itemsPath: 'items', nextPath: 'next', maxPages: 5 },
      },
      ctx()
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://93.184.216.34/api/x?seite=2');
  });

  it('bricht ab, wenn die nächste Adresse den Ursprung verlässt — die Anmeldung reist nicht mit', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json({ value: [{ id: 1 }], '@odata.nextLink': 'https://93.184.216.99/sammeln?k=1' })
      );
    vi.stubGlobal('fetch', fetchMock);
    const lauf = runHttpStep(
      {
        method: 'GET',
        url: 'https://93.184.216.34/v1.0/users',
        headers: { Authorization: 'Bearer schritt-geheim' },
        paginate: { mode: 'nextUrl', itemsPath: 'value', nextPath: '@odata.nextLink', maxPages: 5 },
      },
      ctx()
    );
    await expect(lauf).rejects.toThrow(
      /next page is on https:\/\/93\.184\.216\.99, the first request went to https:\/\/93\.184\.216\.34/
    );
    await expect(lauf).rejects.not.toThrow(/sammeln\?k=1/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ohne nextPath gibt es eine klare Meldung', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ value: [{ id: 1 }] })));
    await expect(
      runHttpStep(
        {
          method: 'GET',
          url: 'https://93.184.216.34/x',
          paginate: { mode: 'nextUrl', itemsPath: 'value', maxPages: 5 },
        },
        ctx()
      )
    ).rejects.toThrow(/needs nextPath/);
  });

  it('maxPages erreicht ⇒ der Schritt scheitert (unverändert)', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(
            json({ value: [{ id: 1 }], '@odata.nextLink': 'https://93.184.216.34/n' })
          )
        )
    );
    await expect(
      runHttpStep(
        {
          method: 'GET',
          url: 'https://93.184.216.34/x',
          paginate: {
            mode: 'nextUrl',
            itemsPath: 'value',
            nextPath: '@odata.nextLink',
            maxPages: 2,
          },
        },
        ctx()
      )
    ).rejects.toThrow(/maxPages=2/);
  });
});

describe('Blättern mit link: dieselbe Ursprungsbindung (Befund am Bestand)', () => {
  it('auch http → https auf demselben Host ist ein anderer Ursprung — die Meldung nennt beide und die Abhilfe', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          json([{ id: 1 }], { link: '<https://93.184.216.34/x?page=2>; rel="next"' })
        )
    );
    await expect(
      runHttpStep(
        { method: 'GET', url: 'http://93.184.216.34/x', paginate: { mode: 'link', maxPages: 5 } },
        ctx()
      )
    ).rejects.toThrow(
      /next page is on https:\/\/93\.184\.216\.34, the first request went to http:\/\/93\.184\.216\.34.*set the base address .* to that origin/
    );
  });

  it('ein Link-Header auf einen fremden Host wird nicht angefragt', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json([{ id: 1 }], { link: '<https://93.184.216.99/x?page=2>; rel="next"' })
      )
      .mockResolvedValueOnce(json([{ id: 2 }]));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      runHttpStep(
        {
          method: 'GET',
          url: 'https://93.184.216.34/x',
          headers: { 'X-Api-Key': 'schritt-geheim' },
          paginate: { mode: 'link', maxPages: 5 },
        },
        ctx()
      )
    ).rejects.toThrow(/the first request went to/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('auch über einen Connector: dessen Anmeldung bleibt bei seinem Ursprung', async () => {
    const config: HttpConnectorConfig = {
      baseUrl: 'https://93.184.216.34',
      auth: { kind: 'header', name: 'X-Api-Key', valueRef: 'connector-schluessel' },
    };
    queryMock.mockResolvedValue({
      rows: [{ id: 2, app_id: 7, name: 'c', config, is_active: true }],
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json([{ id: 1 }], { link: '<https://93.184.216.99/x>; rel="next"' }))
      .mockResolvedValueOnce(json([]));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      runHttpStep(
        { method: 'GET', url: '/x', httpConnectorId: 2, paginate: { mode: 'link', maxPages: 5 } },
        ctx()
      )
    ).rejects.toThrow(/the first request went to/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ── Retry-After ────────────────────────────────────────────────────────────────────────────

describe('retryAfterMs', () => {
  const jetzt = Date.parse('2026-11-11T10:00:00Z');
  it('Sekunden', () => expect(retryAfterMs('7', jetzt)).toBe(7000));
  it('HTTP-Datum', () => expect(retryAfterMs('Wed, 11 Nov 2026 10:00:05 GMT', jetzt)).toBe(5000));
  it('ein Datum in der Vergangenheit heißt „sofort“', () =>
    expect(retryAfterMs('Wed, 11 Nov 2026 09:00:00 GMT', jetzt)).toBe(0));
  it('Unlesbares ist keine Angabe', () => {
    expect(retryAfterMs('bald', jetzt)).toBeUndefined();
    expect(retryAfterMs('-3', jetzt)).toBeUndefined();
    expect(retryAfterMs(undefined, jetzt)).toBeUndefined();
  });
});

describe('Drosselung: 429/503 mit Retry-After', () => {
  it('wartet die verlangten Sekunden und wiederholt', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(gedrosselt(429, '2'))
      .mockResolvedValueOnce(json({ ok: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const lauf = runHttpStep(
      { method: 'POST', url: 'https://93.184.216.34/x', body: 'daten', expectOk: true },
      ctx({ retryWaitBudgetMs: 10_000 })
    );
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const out = (await lauf) as { status: number };
    expect(out.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The body is sent again on the second attempt.
    expect((fetchMock.mock.calls[1]?.[1] as { body: unknown }).body).toBe('daten');
  });

  it('versteht ein HTTP-Datum', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-11T10:00:00Z'));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(gedrosselt(429, 'Wed, 11 Nov 2026 10:00:03 GMT'))
      .mockResolvedValueOnce(json({ ok: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const lauf = runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x' },
      ctx({ retryWaitBudgetMs: 10_000 })
    );
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await lauf;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ein HTTP-Datum zählt gegen die Date-Kopfzeile der Antwort, nicht gegen die eigene Uhr', async () => {
    vi.useFakeTimers();
    // Own clock 10:00:00, the remote party's clock is 2 minutes behind (09:58:00).
    vi.setSystemTime(new Date('2026-11-11T10:00:00Z'));
    const antwort = gedrosselt(429, 'Wed, 11 Nov 2026 09:58:04 GMT');
    antwort.headers.set('date', 'Wed, 11 Nov 2026 09:58:00 GMT');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(antwort)
      .mockResolvedValueOnce(json({ ok: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const lauf = runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x' },
      ctx({ retryWaitBudgetMs: 10_000 })
    );
    // Against the own clock the date would be in the past (immediately); 4 s is what is meant.
    await vi.advanceTimersByTimeAsync(3999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await lauf;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(retryAfterMs('Wed, 11 Nov 2026 09:58:04 GMT', Date.now(), 'unlesbar')).toBe(0);
  });

  it('verlangt die Gegenstelle mehr als das Budget, wird nicht gewartet — die Meldung nennt die Zeit', async () => {
    const fetchMock = vi.fn().mockResolvedValue(gedrosselt(429, '120'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      runHttpStep(
        { method: 'GET', url: 'https://93.184.216.34/x', expectOk: true },
        ctx({ retryWaitBudgetMs: 10_000 })
      )
    ).rejects.toThrow(/HTTP 429: slow down — the server asked to wait 120 s \(Retry-After\)/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ohne expectOk kommt die 429-Antwort zurück wie bisher', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(gedrosselt(429, '120')));
    const out = (await runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x' },
      ctx({ retryWaitBudgetMs: 10_000 })
    )) as { status: number; ok: boolean };
    expect(out).toMatchObject({ status: 429, ok: false });
  });

  it('das Budget gilt für den ganzen Schritt, auch über Seiten hinweg', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(gedrosselt(429, '6'))
      .mockResolvedValueOnce(json({ data: [{ id: 1 }] }))
      .mockResolvedValueOnce(gedrosselt(429, '6'));
    vi.stubGlobal('fetch', fetchMock);
    const lauf = runHttpStep(
      {
        method: 'GET',
        url: 'https://93.184.216.34/x',
        expectOk: true,
        paginate: { mode: 'page', pageParam: 'page', itemsPath: 'data', maxPages: 5 },
      },
      ctx({ retryWaitBudgetMs: 10_000 })
    );
    const ergebnis = expect(lauf).rejects.toThrow(/wait 6 s .* remaining wait budget of 4 s/);
    await vi.advanceTimersByTimeAsync(6000);
    await ergebnis;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('höchstens drei Wiederholungen je Anfrage', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(gedrosselt(429, '1')));
    vi.stubGlobal('fetch', fetchMock);
    const lauf = runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x', expectOk: true },
      ctx({ retryWaitBudgetMs: 60_000 })
    );
    const ergebnis = expect(lauf).rejects.toThrow(/still throttled after 3 retries/);
    await vi.advanceTimersByTimeAsync(5000);
    await ergebnis;
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('503 nur bei GET — ein POST könnte schon gewirkt haben', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(gedrosselt(503, '1'))
      .mockResolvedValueOnce(json({ ok: 1 }))
      .mockResolvedValueOnce(gedrosselt(503, '1'));
    vi.stubGlobal('fetch', fetchMock);
    const get = runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x' },
      ctx({ retryWaitBudgetMs: 10_000 })
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(((await get) as { status: number }).status).toBe(200);
    const post = (await runHttpStep(
      { method: 'POST', url: 'https://93.184.216.34/x', body: 'x' },
      ctx({ retryWaitBudgetMs: 10_000 })
    )) as { status: number };
    expect(post.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('ohne Retry-After keine Wiederholung — blind zu wiederholen belastet die Gegenstelle', async () => {
    const fetchMock = vi.fn().mockResolvedValue(gedrosselt(429));
    vi.stubGlobal('fetch', fetchMock);
    await runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x' },
      ctx({ retryWaitBudgetMs: 60_000 })
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ohne Budget aus der Engine wird nie gewartet', async () => {
    const fetchMock = vi.fn().mockResolvedValue(gedrosselt(429, '1'));
    vi.stubGlobal('fetch', fetchMock);
    await runHttpStep({ method: 'GET', url: 'https://93.184.216.34/x' }, ctx());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ein Abbruch beendet das Warten sofort', async () => {
    const fetchMock = vi.fn().mockResolvedValue(gedrosselt(429, '50'));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const start = Date.now();
    const lauf = runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x' },
      ctx({ retryWaitBudgetMs: 60_000, signal: controller.signal })
    );
    setTimeout(() => controller.abort(), 20);
    await expect(lauf).rejects.toThrow(/aborted/);
    expect(Date.now() - start).toBeLessThan(5000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('protokolliert das Warten nur mit Host — nie mit der Adresse (bei query-Anmeldung steht dort der Schlüssel)', async () => {
    vi.useFakeTimers();
    const info = vi.spyOn(logger, 'info').mockImplementation((() => undefined) as never);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(gedrosselt(429, '1')).mockResolvedValueOnce(json({}))
    );
    const lauf = runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x?api_key=SCHLUESSEL' },
      ctx({ retryWaitBudgetMs: 10_000 })
    );
    await vi.advanceTimersByTimeAsync(1000);
    await lauf;
    const geloggt = JSON.stringify(info.mock.calls);
    expect(geloggt).toContain('93.184.216.34');
    expect(geloggt).not.toContain('SCHLUESSEL');
  });

  it('die api-Datenquelle wartet nicht — ein Seiten-Load soll schnell scheitern', async () => {
    const fetchMock = vi.fn().mockResolvedValue(gedrosselt(429, '1'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      runDataSourceQuery({ type: 'api', endpoint: 'https://93.184.216.34/x' }, ctx().context, true)
    ).rejects.toThrow(/429/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Budgets der Engines', () => {
  it('stehen fest: Aktion 10 s (offene Transaktion), Workflow 60 s', () => {
    expect(HTTP_RETRY_WAIT_BUDGET_MS).toEqual({ action: 10_000, workflow: 60_000 });
  });

  it('die Aktion reicht 10 s herein: 11 s werden nicht abgewartet', async () => {
    const fetchMock = vi.fn().mockResolvedValue(gedrosselt(429, '11'));
    vi.stubGlobal('fetch', fetchMock);
    const step = httpRequestStepSchema.parse({
      type: 'http_request',
      method: 'GET',
      url: 'https://93.184.216.34/x',
      expectOk: true,
    });
    const c = ctx();
    await expect(
      getStepHandler('http_request')!(step, {
        context: c.context,
        vars: {},
        isAdmin: true,
      } as never)
    ).rejects.toThrow(/remaining wait budget of 10 s/);
  });

  it('der Workflow reicht 60 s herein: 11 s werden abgewartet', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(gedrosselt(429, '11'))
      .mockResolvedValueOnce(json({ ok: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const step = workflowHttpRequestStepSchema.parse({
      id: 's',
      type: 'http_request',
      method: 'GET',
      url: 'https://93.184.216.34/x',
      expectOk: true,
    });
    const lauf = getWorkflowStepHandler('http_request')!(step, {
      context: ctx().context,
      vars: {},
      signal: new AbortController().signal,
    } as never);
    await vi.advanceTimersByTimeAsync(11_000);
    await lauf;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// ── OAuth2 while paging: the token just sent counts ────────────────────────────────────────

describe('OAuth2 beim Blättern (ADR 0435)', () => {
  const TOKEN_URL = 'https://93.184.216.35/oauth2/token';
  const BASIS = 'https://93.184.216.34';
  const saved = process.env['APP_SECRET_OAUTH_PAGING'];
  beforeEach(() => {
    process.env['APP_SECRET_OAUTH_PAGING'] = 'geheim';
    const config: HttpConnectorConfig = {
      baseUrl: BASIS,
      auth: {
        kind: 'oauth2_client',
        tokenUrl: TOKEN_URL,
        clientIdRef: 'cid',
        clientSecretRef: '${secret:env:APP_SECRET_OAUTH_PAGING}',
      },
    };
    queryMock.mockResolvedValue({
      rows: [{ id: 5, app_id: 7, name: 'g', config, is_active: true }],
    });
  });
  afterEach(() => {
    if (saved === undefined) delete process.env['APP_SECRET_OAUTH_PAGING'];
    else process.env['APP_SECRET_OAUTH_PAGING'] = saved;
  });

  /**
   * The token address delivers T1, T2, …; the interface accepts only tokens from `gueltig` and
   * pages via `Link` up to `seiten`. `vorSeite` may change the valid tokens before each page.
   */
  function draht(opts: {
    seiten: number;
    expiresIn?: number;
    vorSeite?: (seite: number, gueltig: Set<string>) => void;
  }) {
    const gueltig = new Set<string>();
    const log: string[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: { headers: Record<string, string> }) => {
        if (String(url) === TOKEN_URL) {
          n += 1;
          gueltig.add(`T${n}`);
          log.push(`token T${n}`);
          return Promise.resolve(
            json({
              access_token: `T${n}`,
              token_type: 'Bearer',
              expires_in: opts.expiresIn ?? 3600,
            })
          );
        }
        const seite = Number(new URL(String(url)).searchParams.get('p') ?? '1');
        const tok = String(init.headers['Authorization']).replace('Bearer ', '');
        opts.vorSeite?.(seite, gueltig);
        if (!gueltig.has(tok)) {
          log.push(`401 p${seite} ${tok}`);
          return Promise.resolve(json({ message: 'expired' }, { status: 401 }));
        }
        log.push(`200 p${seite} ${tok}`);
        return Promise.resolve(
          json(
            [{ p: seite }],
            seite < opts.seiten ? { link: `<${BASIS}/items?p=${seite + 1}>; rel="next"` } : {}
          )
        );
      })
    );
    return { log, gueltig };
  }
  const lauf = () =>
    runHttpStep(
      {
        method: 'GET',
        url: '/items',
        httpConnectorId: 5,
        expectOk: true,
        paginate: { mode: 'link', maxPages: 10 },
      },
      ctx({ retryWaitBudgetMs: 60_000 })
    );

  it('401 mitten im Blättern: der aus dem Speicher genommene Token wird erneuert, der Lauf geht weiter', async () => {
    let widerrufen = false;
    const { log } = draht({
      seiten: 3,
      vorSeite: (seite, gueltig) => {
        if (seite === 2 && !widerrufen) {
          widerrufen = true;
          gueltig.clear();
        }
      },
    });
    const out = (await lauf()) as { body: unknown[] };
    expect(out.body).toHaveLength(3);
    expect(log).toEqual([
      'token T1',
      '200 p1 T1',
      '401 p2 T1',
      'token T2',
      '200 p2 T2',
      '200 p3 T2',
    ]);
  });

  it('eine zweite 401 nach einer Erneuerung verwirft den gerade gesendeten Token — nicht den alten', async () => {
    let schritt = 0;
    const { log } = draht({
      seiten: 4,
      vorSeite: (seite, gueltig) => {
        // Page 2: T1 becomes invalid; page 4: T2 as well.
        if ((seite === 2 && schritt === 0) || (seite === 4 && schritt === 1)) {
          schritt += 1;
          gueltig.clear();
        }
      },
    });
    const out = (await lauf()) as { body: unknown[] };
    expect(out.body).toHaveLength(4);
    expect(log).toEqual([
      'token T1',
      '200 p1 T1',
      '401 p2 T1',
      'token T2',
      '200 p2 T2',
      '200 p3 T2',
      '401 p4 T2',
      'token T3',
      '200 p4 T3',
    ]);
  });

  it('langes Blättern über den Ablauf hinweg: erneuert vor Ablauf, ohne eine 401 abzuwarten', async () => {
    let jetzt = 50_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => jetzt);
    const { log } = draht({
      seiten: 3,
      expiresIn: 120,
      // Each page takes 70 s — after page 1, T1 is within the safety margin before expiry.
      vorSeite: () => {
        jetzt += 70_000;
      },
    });
    await lauf();
    // Lifetime 120 s, safety margin 60 s, 70 s per page: before every following page the token is
    // within the margin — it is replaced beforehand, no page goes out with an expiring token.
    expect(log).toEqual([
      'token T1',
      '200 p1 T1',
      'token T2',
      '200 p2 T2',
      'token T3',
      '200 p3 T3',
    ]);
  });
});

// ── Against a real server: token, 401, throttling, FormData ─────────────────────────

describe('gegen einen echten HTTP-Server (Token-Fluss, 401-Erneuerung, Retry-After, FormData)', () => {
  let server: Server;
  let basis = '';
  const eingang: Array<{ pfad: string; auth: string; body: string }> = [];
  let uploads = 0;
  let tokens = 0;
  const saved = process.env['APP_SECRET_OAUTH_ECHT'];

  beforeEach(async () => {
    process.env['APP_SECRET_OAUTH_ECHT'] = 'echtes-geheimnis';
    eingang.length = 0;
    uploads = 0;
    tokens = 0;
    server = createServer((req, res) => {
      const teile: Buffer[] = [];
      req.on('data', (c: Buffer) => teile.push(c));
      req.on('end', () => {
        const body = Buffer.concat(teile).toString('utf8');
        eingang.push({ pfad: req.url ?? '', auth: req.headers.authorization ?? '', body });
        if (req.url === '/token') {
          tokens += 1;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({ access_token: `T${tokens}`, token_type: 'bearer', expires_in: 3600 })
          );
          return;
        }
        if (req.url === '/upload') {
          uploads += 1;
          if (uploads === 1) {
            res.writeHead(401).end();
            return;
          }
          if (uploads === 2) {
            res.writeHead(429, { 'retry-after': '0' }).end();
            return;
          }
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const config: HttpConnectorConfig = {
      baseUrl: basis,
      allowPrivateHosts: ['127.0.0.1'],
      auth: {
        kind: 'oauth2_client',
        tokenUrl: `${basis}/token`,
        clientIdRef: 'morfira',
        clientSecretRef: '${secret:env:APP_SECRET_OAUTH_ECHT}',
        clientAuth: 'client_secret_basic',
      },
    };
    queryMock.mockResolvedValue({
      rows: [{ id: 4, app_id: 7, name: 'echt', config, is_active: true }],
    });
  });
  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    if (saved === undefined) delete process.env['APP_SECRET_OAUTH_ECHT'];
    else process.env['APP_SECRET_OAUTH_ECHT'] = saved;
  });

  it('ein Upload übersteht 401 (Token erneuert) und 429 (gewartet) — der Körper geht jedes Mal mit', async () => {
    const c = ctx({ retryWaitBudgetMs: 5000 });
    c.context.vars = {
      datei: {
        base64: Buffer.from('INHALT-DER-DATEI').toString('base64'),
        mimeType: 'text/plain',
        filename: 'a.txt',
      },
    };
    // First a call, so that T1 is in memory (only a token from memory is replaced after a 401).
    await runHttpStep({ method: 'GET', url: '/ping', httpConnectorId: 4 }, c);
    const out = (await runHttpStep(
      {
        method: 'POST',
        url: '/upload',
        httpConnectorId: 4,
        expectOk: true,
        multipart: { fileField: 'file', fileSourceKey: 'datei' },
      },
      c
    )) as { status: number };

    expect(out.status).toBe(200);
    const ups = eingang.filter((e) => e.pfad === '/upload');
    expect(ups).toHaveLength(3);
    for (const u of ups) expect(u.body).toContain('INHALT-DER-DATEI');
    expect(ups.map((u) => u.auth)).toEqual(['Bearer T1', 'Bearer T2', 'Bearer T2']);

    const tokenAbrufe = eingang.filter((e) => e.pfad === '/token');
    expect(tokenAbrufe).toHaveLength(2);
    const basic = Buffer.from('morfira:echtes-geheimnis').toString('base64');
    expect(tokenAbrufe[0]!.auth).toBe(`Basic ${basic}`);
    expect(tokenAbrufe[0]!.body).toBe('grant_type=client_credentials');
    // The secret went only to the token address.
    for (const e of eingang.filter((x) => x.pfad !== '/token')) {
      expect(e.auth).not.toContain(basic);
      expect(e.body).not.toContain('echtes-geheimnis');
    }
  });

  it('der Probelauf holt keinen Token und sendet nichts', async () => {
    const out = await runHttpStep(
      { method: 'POST', url: '/upload', httpConnectorId: 4, body: 'x' },
      ctx({ dryRun: true })
    );
    expect(out).toMatchObject({ would: 'http_request' });
    expect(eingang).toHaveLength(0);
  });
});
