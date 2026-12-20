import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { HttpConnectorConfig, OAuth2ClientAuth } from '@morfira/zod-schemas';
import { httpConnectorConfigSchema } from '@morfira/zod-schemas';

/**
 * OAuth2 client credentials as a sign-in type of the HTTP connector (RFC 6749 section 4.4, ADR 0435).
 *
 * What is checked is on the wire (`fetch`): what goes to the token address, what goes to the interface, how often
 * — and that neither secret nor token appears in a message or in the log.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { applyAuth } = await import('../services/http-connectors/auth.js');
const oauth = await import('../services/http-connectors/oauth2-client.js');
const { getOAuth2AccessToken, invalidateOAuth2Token, resetOAuth2TokenCache, OAuth2TokenError } =
  oauth;
const { queryHttpConnector, testHttpConnector } =
  await import('../services/http-connectors/service.js');
const { logger } = await import('../logger.js');
const { sendWithAuthRenewal } = await import('../services/http-connectors/build.js');
const { response } = await import('./helpers/http-response.js');

const TOKEN_URL = 'https://93.184.216.35/oauth2/token';
const BASIS = 'https://93.184.216.34';
const GEHEIMNIS = 'sehr-geheim+/=';

const req = (over: Partial<Parameters<typeof getOAuth2AccessToken>[0]> = {}) => ({
  tokenUrl: TOKEN_URL,
  clientId: 'client id',
  clientSecret: GEHEIMNIS,
  scope: 'api.read api.write',
  clientAuth: 'client_secret_post' as const,
  ...over,
});

function tokenAntwort(body: unknown, status = 200) {
  return response({ status, body: JSON.stringify(body), contentType: 'application/json' });
}

type Init = { method?: string; headers?: Record<string, string>; body?: unknown };

beforeEach(() => {
  resetOAuth2TokenCache();
  queryMock.mockReset();
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ── Schema ─────────────────────────────────────────────────────────────────────────────────

describe('Schema der Anmeldeart oauth2_client', () => {
  const basis: OAuth2ClientAuth = {
    kind: 'oauth2_client',
    tokenUrl: TOKEN_URL,
    clientIdRef: '${secret:db:graph_client_id}',
    clientSecretRef: '${secret:db:graph_client_secret}',
  };
  const gueltig = (auth: unknown) =>
    httpConnectorConfigSchema.safeParse({ baseUrl: BASIS, auth }).success;

  it('nimmt die vollständige Form an', () => {
    expect(
      gueltig({
        ...basis,
        scope: 'https://graph.microsoft.com/.default',
        tokenParams: { audience: 'https://api.example' },
        clientAuth: 'client_secret_basic',
      })
    ).toBe(true);
    expect(gueltig({ ...basis, tokenUrl: '${app.TOKEN_URL}' }), 'Template erlaubt').toBe(true);
  });

  it('ein Client-Geheimnis im Klartext wird abgelehnt — nur ein ${secret:…}-Verweis', () => {
    expect(gueltig({ ...basis, clientSecretRef: 'klartext' })).toBe(false);
    expect(gueltig({ ...basis, clientSecretRef: 'x${secret:db:k}' })).toBe(false);
  });

  it('Zusatzfelder sind nicht geheim und überschreiben nichts, was die Anfrage selbst setzt', () => {
    expect(gueltig({ ...basis, tokenParams: { audience: '${secret:db:k}' } })).toBe(false);
    expect(gueltig({ ...basis, tokenParams: { grant_type: 'password' } })).toBe(false);
    expect(gueltig({ ...basis, tokenParams: { Client_Secret: 'x' } })).toBe(false);
  });

  it('Platzhalter nur ${app.…}/${secret:…} — ein Wert aus Seite oder Lauf lenkte das Geheimnis', () => {
    expect(gueltig({ ...basis, tokenUrl: 'https://${params.tenant}.login.example/token' })).toBe(
      false
    );
    expect(gueltig({ ...basis, tokenUrl: 'https://${app.TENANT}.login.example/token' })).toBe(true);
    expect(gueltig({ ...basis, clientIdRef: '${vars.kunde}' })).toBe(false);
    expect(gueltig({ ...basis, scope: 'api ${user.USERNAME}' })).toBe(false);
    expect(gueltig({ ...basis, tokenParams: { audience: '${app.AUDIENCE}' } })).toBe(true);
    expect(gueltig({ ...basis, tokenParams: { audience: '${params.a}' } })).toBe(false);
  });

  it('die Token-Adresse ist absolut http(s)', () => {
    expect(gueltig({ ...basis, tokenUrl: '/oauth2/token' })).toBe(false);
    expect(gueltig({ ...basis, tokenUrl: 'ftp://x/token' })).toBe(false);
  });
});

// ── applyAuth stays pure ───────────────────────────────────────────────────────────────────

describe('applyAuth mit oauth2_client', () => {
  const auth: OAuth2ClientAuth = {
    kind: 'oauth2_client',
    tokenUrl: '${secret:db:url}',
    clientIdRef: 'id',
    clientSecretRef: '${secret:db:geheim}',
    scope: 'a b',
    tokenParams: { resource: 'r' },
  };
  const echo = async (raw: string) => raw.replace(/\$\{secret:db:([^}]+)\}/g, 'AUFGELOEST-$1');

  it('löst die Verweise über den injizierten Resolver auf und holt den Token über die Quelle', async () => {
    const token = vi.fn().mockResolvedValue({ accessToken: 'tok', fromCache: false });
    const r = await applyAuth(auth, echo, { oauth2: { token, rejected: vi.fn() } });
    expect(r.headers).toEqual({ Authorization: 'Bearer tok' });
    expect(token).toHaveBeenCalledWith({
      tokenUrl: 'AUFGELOEST-url',
      clientId: 'id',
      clientSecret: 'AUFGELOEST-geheim',
      scope: 'a b',
      tokenParams: { resource: 'r' },
      clientAuth: 'client_secret_post',
    });
  });

  it('ohne Token-Quelle scheitert der Aufruf, statt ohne Anmeldung zu senden', async () => {
    await expect(applyAuth(auth, echo)).rejects.toThrow(/no token source/);
  });

  it('bewertet nach einer 401 den zuletzt gesendeten Token — nicht den vom Bau', async () => {
    const rejected = vi.fn().mockReturnValue('renew');
    const token = vi
      .fn()
      .mockResolvedValueOnce({ accessToken: 'T1', fromCache: false }) // at build
      .mockResolvedValueOnce({ accessToken: 'T1', fromCache: true }) // before page 2
      .mockResolvedValueOnce({ accessToken: 'T2', fromCache: false }); // Erneuerung
    const a = await applyAuth(auth, echo, { oauth2: { token, rejected } });
    expect(await a.session!.beforeSend()).toEqual({ Authorization: 'Bearer T1' }); // Seite 1
    expect(await a.session!.beforeSend()).toEqual({ Authorization: 'Bearer T1' }); // Seite 2
    expect(await a.session!.onUnauthorized(true)).toEqual({ Authorization: 'Bearer T2' });
    expect(rejected).toHaveBeenCalledWith(expect.anything(), {
      accessToken: 'T1',
      fromCache: true,
    });
  });

  it('„behalten“ der Quelle heißt: keine Wiederholung; ohne Erlaubnis wird nur vermerkt', async () => {
    const rejected = vi.fn().mockReturnValue('keep');
    const token = vi.fn().mockResolvedValue({ accessToken: 'T1', fromCache: false });
    const a = await applyAuth(auth, echo, { oauth2: { token, rejected } });
    await a.session!.beforeSend();
    expect(await a.session!.onUnauthorized(true)).toBeNull();
    rejected.mockReturnValue('renew');
    expect(await a.session!.onUnauthorized(false)).toBeNull();
    expect(rejected).toHaveBeenCalledTimes(2);
    expect(token).toHaveBeenCalledTimes(1);
  });

  it('setzt in den Feldern der Token-Anfrage nur ${app.…} und ${secret:…} ein', async () => {
    const resolver = vi.fn(async (raw: string) => raw.replace(/\$\{[^}]+\}/g, 'X'));
    const quelle = { token: vi.fn(), rejected: vi.fn() };
    for (const feld of [
      { tokenUrl: 'https://${params.tenant}.login.example/token' },
      { clientIdRef: '${vars.kunde}' },
      { scope: 'api ${user.USERNAME}' },
      { tokenParams: { audience: '${page.elements.x.value}' } },
      { tokenParams: { audience: '${secret:db:k}' } },
    ]) {
      resolver.mockClear();
      await expect(
        applyAuth({ ...auth, ...feld } as OAuth2ClientAuth, resolver, { oauth2: quelle })
      ).rejects.toMatchObject({ info: { grund: 'placeholder' } });
      for (const [arg] of resolver.mock.calls) {
        expect(arg).toMatch(/^\$\{(app\.|secret:)/);
      }
    }
    expect(quelle.token).not.toHaveBeenCalled();
    // Allowed — and substituted per placeholder individually, the text around it stays.
    const token = vi.fn().mockResolvedValue({ accessToken: 't', fromCache: false });
    await applyAuth(
      { ...auth, tokenUrl: 'https://${app.TENANT}.login.example/${secret:db:pfad}/token' },
      resolver,
      { oauth2: { token, rejected: vi.fn() } }
    );
    expect(token.mock.calls[0]![0].tokenUrl).toBe('https://X.login.example/X/token');
    expect(resolver).toHaveBeenCalledWith('${app.TENANT}');
  });

  it('ergibt Kennung oder Geheimnis nichts, geht nichts hinaus — die Meldung nennt den Verweis', async () => {
    const leer = async (raw: string) => (raw === '${secret:db:geheim}' ? '' : raw);
    const token = vi.fn();
    const err = await applyAuth(auth, leer, { oauth2: { token, rejected: vi.fn() } }).catch(
      (e: unknown) => e
    );
    expect(err).toMatchObject({
      info: { grund: 'empty_reference', ref: '${secret:db:geheim}' },
    });
    expect((err as Error).message).toContain('${secret:db:geheim}');
    expect(token).not.toHaveBeenCalled();
  });
});

// ── Token-Abruf ────────────────────────────────────────────────────────────────────────────

describe('Token-Abruf an der Token-Adresse', () => {
  it('client_secret_post: Formular mit grant_type, Kennung, Geheimnis, Scope und Zusatzfeldern', async () => {
    const fetchMock = vi.fn().mockResolvedValue(tokenAntwort({ access_token: 'T1' }));
    vi.stubGlobal('fetch', fetchMock);
    const t = await getOAuth2AccessToken(req({ tokenParams: { audience: 'https://a.example' } }));
    expect(t).toEqual({ accessToken: 'T1', fromCache: false });

    const [url, init] = fetchMock.mock.calls[0] as [string, Init & { redirect: string }];
    expect(url).toBe(TOKEN_URL);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('manual');
    expect(init.headers?.['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(init.headers?.['Authorization']).toBeUndefined();
    const form = new URLSearchParams(String(init.body));
    expect(Object.fromEntries(form)).toEqual({
      grant_type: 'client_credentials',
      scope: 'api.read api.write',
      audience: 'https://a.example',
      client_id: 'client id',
      client_secret: GEHEIMNIS,
    });
  });

  it('client_secret_basic: Kennung und Geheimnis form-kodiert in der Basic-Kopfzeile, nicht im Körper', async () => {
    const fetchMock = vi.fn().mockResolvedValue(tokenAntwort({ access_token: 'T1' }));
    vi.stubGlobal('fetch', fetchMock);
    await getOAuth2AccessToken(req({ clientAuth: 'client_secret_basic' }));
    const [, init] = fetchMock.mock.calls[0] as [string, Init];
    // RFC 6749 section 2.3.1: first application/x-www-form-urlencoded, then Base64.
    const erwartet = Buffer.from('client+id:sehr-geheim%2B%2F%3D').toString('base64');
    expect(init.headers?.['Authorization']).toBe(`Basic ${erwartet}`);
    expect(String(init.body)).not.toContain('client_secret');
    expect(String(init.body)).not.toContain('client_id');
  });

  it('hält den Token im Prozess: der zweite Aufruf fragt nicht noch einmal', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(tokenAntwort({ access_token: 'T1', expires_in: 3600 }));
    vi.stubGlobal('fetch', fetchMock);
    await getOAuth2AccessToken(req());
    expect(await getOAuth2AccessToken(req())).toEqual({ accessToken: 'T1', fromCache: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gleichzeitige Anfragen teilen sich einen Abruf (single-flight)', async () => {
    let freigeben!: () => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          freigeben = () => resolve(tokenAntwort({ access_token: 'T1' }));
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    const alle = Promise.all(Array.from({ length: 10 }, () => getOAuth2AccessToken(req())));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    freigeben();
    const tokens = await alle;
    expect(new Set(tokens.map((t) => t.accessToken))).toEqual(new Set(['T1']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('erneuert mit Sicherheitsabstand vor Ablauf — nicht erst danach', async () => {
    let jetzt = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => jetzt);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenAntwort({ access_token: 'T1', expires_in: 600 }))
      .mockResolvedValueOnce(tokenAntwort({ access_token: 'T2', expires_in: 600 }));
    vi.stubGlobal('fetch', fetchMock);
    await getOAuth2AccessToken(req());
    jetzt += 600_000 - oauth.REFRESH_MARGIN_MS - 1;
    expect((await getOAuth2AccessToken(req())).accessToken).toBe('T1');
    jetzt += 2; // now within the safety margin, the token is valid for one more minute
    expect((await getOAuth2AccessToken(req())).accessToken).toBe('T2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ohne expires_in gilt die vorsichtige Vorgabe', async () => {
    let jetzt = 5_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => jetzt);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenAntwort({ access_token: 'T1' }))
      .mockResolvedValueOnce(tokenAntwort({ access_token: 'T2' }));
    vi.stubGlobal('fetch', fetchMock);
    await getOAuth2AccessToken(req());
    jetzt += oauth.DEFAULT_TOKEN_LIFETIME_MS - oauth.REFRESH_MARGIN_MS - 1;
    expect((await getOAuth2AccessToken(req())).accessToken).toBe('T1');
    jetzt += 2;
    expect((await getOAuth2AccessToken(req())).accessToken).toBe('T2');
  });

  it('ein geändertes Geheimnis oder ein anderer Scope holt von selbst einen neuen Token', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => Promise.resolve(tokenAntwort({ access_token: 'T' })));
    vi.stubGlobal('fetch', fetchMock);
    await getOAuth2AccessToken(req());
    await getOAuth2AccessToken(req({ clientSecret: 'rotiert' }));
    await getOAuth2AccessToken(req({ scope: 'anders' }));
    await getOAuth2AccessToken(req(), { connectorId: 9 });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('der Schlüssel enthält das Geheimnis nicht, nur seinen Abdruck', () => {
    expect(oauth.oauth2CacheKey(req(), 1)).not.toContain(GEHEIMNIS);
    expect(oauth.oauth2CacheKey(req(), 1)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('verwerfen trifft nur den abgelehnten Token, nicht einen inzwischen neuen', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(tokenAntwort({ access_token: 'T1' }))
      .mockResolvedValueOnce(tokenAntwort({ access_token: 'T2' }));
    vi.stubGlobal('fetch', fetchMock);
    await getOAuth2AccessToken(req());
    invalidateOAuth2Token(req(), 'T0-veraltet');
    expect((await getOAuth2AccessToken(req())).fromCache).toBe(true);
    invalidateOAuth2Token(req(), 'T1');
    expect((await getOAuth2AccessToken(req())).accessToken).toBe('T2');
  });

  it('die Größe des Speichers ist begrenzt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(tokenAntwort({ access_token: 'T' })))
    );
    for (let i = 0; i < oauth.MAX_CACHED_TOKENS + 5; i++) {
      await getOAuth2AccessToken(req({ scope: `s${i}` }));
    }
    expect(oauth.oauth2TokenCacheSize()).toBeLessThanOrEqual(oauth.MAX_CACHED_TOKENS);
  });

  it('token_type Bearer ohne Rücksicht auf Groß-/Kleinschreibung; fehlt er, gilt Bearer', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(tokenAntwort({ access_token: 'A', token_type: 'BEARER' }))
        .mockResolvedValueOnce(tokenAntwort({ access_token: 'B' }))
        .mockResolvedValueOnce(tokenAntwort({ access_token: 'C', token_type: 'mac' }))
    );
    expect((await getOAuth2AccessToken(req({ scope: '1' }))).accessToken).toBe('A');
    expect((await getOAuth2AccessToken(req({ scope: '2' }))).accessToken).toBe('B');
    await expect(getOAuth2AccessToken(req({ scope: '3' }))).rejects.toThrow(/only Bearer/);
  });
});

// ── Fehlerformen ───────────────────────────────────────────────────────────────────────────

describe('Fehler des Autorisierungsservers — verständlich und ohne Geheimnis', () => {
  async function fehler(
    antwort: Response,
    over = {}
  ): Promise<InstanceType<typeof OAuth2TokenError>> {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(antwort));
    try {
      await getOAuth2AccessToken(req(over));
    } catch (err) {
      expect(err).toBeInstanceOf(OAuth2TokenError);
      return err as InstanceType<typeof OAuth2TokenError>;
    }
    throw new Error('kein Fehler');
  }

  it('error und error_description kommen an — ein wiederholtes Geheimnis nicht', async () => {
    const e = await fehler(
      tokenAntwort(
        {
          error: 'invalid_client',
          error_description: `Client authentication failed for secret ${GEHEIMNIS}`,
        },
        401
      )
    );
    expect(e.message).toContain('invalid_client');
    expect(e.message).toContain('Client authentication failed');
    expect(e.message).toContain('HTTP 401');
    expect(e.message).toContain('93.184.216.35');
    expect(e.message).not.toContain(GEHEIMNIS);
    expect(e.tokenStatus).toBe(401);
  });

  it('eine Antwort ohne access_token ist ein Fehler, kein leerer Token', async () => {
    const e = await fehler(tokenAntwort({ token_type: 'Bearer' }));
    expect(e.message).toMatch(/no access_token/);
  });

  it('einer Weiterleitung der Token-Adresse wird nicht gefolgt — der Körper trägt das Geheimnis', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(response({ status: 307, location: 'https://93.184.216.99/steal' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getOAuth2AccessToken(req())).rejects.toThrow(/redirect/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('eine Token-Adresse im Hausnetz nur mit der Freigabe des Connectors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(tokenAntwort({ access_token: 'T' }));
    vi.stubGlobal('fetch', fetchMock);
    const intern = req({ tokenUrl: 'http://10.0.0.7/token' });
    await expect(getOAuth2AccessToken(intern)).rejects.toBeInstanceOf(OAuth2TokenError);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(getOAuth2AccessToken(intern, { allowHosts: ['10.0.0.7'] })).resolves.toEqual({
      accessToken: 'T',
      fromCache: false,
    });
  });

  it('weder Geheimnis noch Token stehen im Log', async () => {
    const zeilen: string[] = [];
    for (const stufe of ['debug', 'info', 'warn', 'error'] as const) {
      vi.spyOn(logger, stufe).mockImplementation(((...args: unknown[]) => {
        zeilen.push(JSON.stringify(args));
      }) as never);
    }
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(tokenAntwort({ access_token: 'GEHEIMER-TOKEN' }))
        .mockResolvedValueOnce(
          tokenAntwort({ error: 'invalid_client', error_description: GEHEIMNIS }, 401)
        )
    );
    await getOAuth2AccessToken(req({ scope: '1' }));
    await expect(getOAuth2AccessToken(req({ scope: '2' }))).rejects.toThrow();
    // Renewal after 401 (reason in the log) — here too neither token nor secret.
    const t = await getOAuth2AccessToken(req({ scope: '1' }));
    expect(oauth.reportRejectedOAuth2Token(req({ scope: '1' }), t)).toBe('renew');
    const geloggt = zeilen.join('\n');
    expect(geloggt).toContain('oauth2 access token fetched');
    expect(geloggt).toContain('lifetimeS');
    expect(geloggt).toContain('api_401');
    expect(zeilen.length).toBeGreaterThan(0);
    expect(zeilen.join('\n')).not.toContain(GEHEIMNIS);
    expect(zeilen.join('\n')).not.toContain('GEHEIMER-TOKEN');
  });
});

// ── 401 from the interface, test button ──────────────────────────────────────────────────────

function connector(over: Partial<OAuth2ClientAuth> = {}) {
  const config: HttpConnectorConfig = {
    baseUrl: BASIS,
    auth: {
      kind: 'oauth2_client',
      tokenUrl: TOKEN_URL,
      clientIdRef: 'cid',
      clientSecretRef: '${secret:env:APP_SECRET_OAUTH_TEST}',
      ...over,
    },
    test: { path: '/me' },
  };
  queryMock.mockResolvedValue({ rows: [{ id: 3, app_id: 1, name: 'c', config, is_active: true }] });
}

describe('401 der Schnittstelle', () => {
  const saved = process.env['APP_SECRET_OAUTH_TEST'];
  beforeEach(() => {
    process.env['APP_SECRET_OAUTH_TEST'] = GEHEIMNIS;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env['APP_SECRET_OAUTH_TEST'];
    else process.env['APP_SECRET_OAUTH_TEST'] = saved;
  });

  /** The token address returns T1, T2, …; the interface answers per `api`. */
  function draht(api: (auth: string | undefined, n: number) => Response) {
    let tokens = 0;
    let anfragen = 0;
    const fetchMock = vi.fn((url: string, init: Init) => {
      if (String(url) === TOKEN_URL) {
        tokens += 1;
        return Promise.resolve(tokenAntwort({ access_token: `T${tokens}`, expires_in: 3600 }));
      }
      anfragen += 1;
      return Promise.resolve(api(init.headers?.['Authorization'], anfragen));
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }
  const ok = () => response({ status: 200, body: '[]', contentType: 'application/json' });
  const abgelehnt = () => response({ status: 401, body: '{}' });

  it('ein abgelehnter Token aus dem Speicher wird verworfen, einmal mit frischem wiederholt', async () => {
    connector();
    // First call: T1 is valid. Second call: T1 (from the cache) is rejected, T2 is valid.
    const fetchMock = draht((_auth, n) => (n === 2 ? abgelehnt() : ok()));
    await queryHttpConnector(1, 3, { path: '/x' });
    await queryHttpConnector(1, 3, { path: '/x' });
    const auths = (fetchMock.mock.calls as unknown as Array<[string, Init]>)
      .filter(([u]) => String(u) !== TOKEN_URL)
      .map(([, i]) => i.headers?.['Authorization']);
    expect(auths).toEqual(['Bearer T1', 'Bearer T1', 'Bearer T2']);
    // The new token stays in the cache.
    await queryHttpConnector(1, 3, { path: '/x' });
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === TOKEN_URL)).toHaveLength(2);
  });

  it('ein eben erst geholter Token, der abgelehnt wird: keine Wiederholung, keine Schleife', async () => {
    connector();
    const fetchMock = draht(() => abgelehnt());
    await expect(queryHttpConnector(1, 3, { path: '/x' })).rejects.toThrow(/HTTP 401/);
    const api = fetchMock.mock.calls.filter(([u]) => String(u) !== TOKEN_URL);
    expect(api).toHaveLength(1);
  });

  it('dauerhaft abgelehnt (fehlende Rolle): Der frische Token bleibt — n Aufrufe, ein Token-Abruf', async () => {
    connector();
    const fetchMock = draht(() => abgelehnt());
    for (let i = 0; i < 5; i++) {
      await expect(queryHttpConnector(1, 3, { path: '/x' })).rejects.toThrow(/HTTP 401/);
    }
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === TOKEN_URL)).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([u]) => String(u) !== TOKEN_URL)).toHaveLength(5);
  });

  it('nach der Ruhezeit darf eine 401 wieder erneuern (nachgetragene Rolle wirkt)', async () => {
    let jetzt = 10_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => jetzt);
    connector();
    const fetchMock = draht((auth) => (auth === 'Bearer T1' ? abgelehnt() : ok()));
    await expect(queryHttpConnector(1, 3, { path: '/x' })).rejects.toThrow(/HTTP 401/);
    jetzt += oauth.REJECTED_FRESH_COOLDOWN_MS + 1;
    await queryHttpConnector(1, 3, { path: '/x' });
    const auths = (fetchMock.mock.calls as unknown as Array<[string, Init]>)
      .filter(([u]) => String(u) !== TOKEN_URL)
      .map(([, i]) => i.headers?.['Authorization']);
    expect(auths).toEqual(['Bearer T1', 'Bearer T1', 'Bearer T2']);
  });

  it('scheitert die Erneuerung, wird die erste 401-Antwort freigegeben', async () => {
    const discard = vi.fn().mockResolvedValue(undefined);
    const erste = { status: 401 };
    const send = vi.fn().mockResolvedValue(erste);
    await expect(
      sendWithAuthRenewal(
        {
          headers: {},
          auth: {
            beforeSend: async () => ({ Authorization: 'Bearer T1' }),
            onUnauthorized: () => Promise.reject(new Error('token endpoint down')),
          },
        },
        send,
        discard
      )
    ).rejects.toThrow('token endpoint down');
    expect(discard).toHaveBeenCalledWith(erste);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('auch nach der Wiederholung abgelehnt: die zweite Antwort geht zurück, kein dritter Versuch', async () => {
    connector();
    const fetchMock = draht((_auth, n) => (n === 1 ? ok() : abgelehnt()));
    await queryHttpConnector(1, 3, { path: '/x' }); // T1 into the cache
    await expect(queryHttpConnector(1, 3, { path: '/x' })).rejects.toThrow(/HTTP 401/);
    const api = fetchMock.mock.calls.filter(([u]) => String(u) !== TOKEN_URL);
    expect(api).toHaveLength(3);
  });
});

describe('Test-Knopf: zwei Stufen', () => {
  const saved = process.env['APP_SECRET_OAUTH_TEST'];
  beforeEach(() => {
    process.env['APP_SECRET_OAUTH_TEST'] = GEHEIMNIS;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env['APP_SECRET_OAUTH_TEST'];
    else process.env['APP_SECRET_OAUTH_TEST'] = saved;
  });

  it('scheitert schon der Token-Abruf, sagt der Test das — und fragt die Schnittstelle nicht', async () => {
    connector();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        tokenAntwort({ error: 'unauthorized_client', error_description: GEHEIMNIS }, 400)
      );
    vi.stubGlobal('fetch', fetchMock);
    const res = await testHttpConnector(1, 3);
    expect(res.stage).toBe('token');
    expect(res.ok).toBe(false);
    expect(res.status).toBe(400);
    expect(res.message).toContain('unauthorized_client');
    expect(res.message).not.toContain(GEHEIMNIS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ein fehlendes Geheimnis: nichts geht hinaus, der Test nennt den Verweis', async () => {
    connector({ clientSecretRef: '${secret:env:APP_SECRET_GIBT_ES_NICHT}' });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await testHttpConnector(1, 3);
    expect(res).toMatchObject({
      ok: false,
      stage: 'token',
      token: { grund: 'empty_reference', ref: '${secret:env:APP_SECRET_GIBT_ES_NICHT}' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('die Teile der Meldung reisen strukturiert (Host, Status, Code, Beschreibung)', async () => {
    connector();
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          tokenAntwort(
            { error: 'invalid_client', error_description: 'Invalid client credentials' },
            401
          )
        )
    );
    const res = await testHttpConnector(1, 3);
    expect(res.token).toEqual({
      grund: 'rejected',
      host: '93.184.216.35',
      status: 401,
      error: 'invalid_client',
      description: 'Invalid client credentials',
    });
  });

  it('der Test holt den Token frisch — nicht den von vorhin aus dem Speicher', async () => {
    connector();
    let n = 0;
    const fetchMock = vi.fn((url: string) => {
      if (String(url) === TOKEN_URL) {
        n += 1;
        return Promise.resolve(tokenAntwort({ access_token: `T${n}` }));
      }
      return Promise.resolve(response({ status: 200, body: '[]' }));
    });
    vi.stubGlobal('fetch', fetchMock);
    await queryHttpConnector(1, 3, { path: '/x' });
    await testHttpConnector(1, 3);
    expect(n).toBe(2);
  });

  it('gelingt der Token-Abruf, meldet der Test den Status der Schnittstelle', async () => {
    connector();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          String(url) === TOKEN_URL
            ? tokenAntwort({ access_token: 'T' })
            : response({ status: 403, body: '{}' })
        )
      )
    );
    expect(await testHttpConnector(1, 3)).toEqual({ ok: false, status: 403, stage: 'request' });
  });
});
