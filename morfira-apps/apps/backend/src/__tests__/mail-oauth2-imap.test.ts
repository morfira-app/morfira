import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import type { ImapIntakeConfig } from '@morfira/zod-schemas';
import { createIntakeSchema, imapIntakeConfigSchema } from '@morfira/zod-schemas';

/**
 * Document intake via IMAP with OAuth2 client credentials (ADR 0438).
 *
 * Checked with the **real** library (`imapflow`) against a small in-process IMAP server that really
 * accepts and decodes the SASL `XOAUTH2` login (`helpers/mail-test-server.ts`). The token address is
 * a stubbed `fetch` (as in the connector tests): what is proven is what goes to the token address,
 * which token arrives at the mail server, how often, and that secret and token appear in no message
 * and no log.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/intake/providers/imap.js');
const { pollIntake, testIntake } = await import('../services/intake/service.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const { OAuth2TokenError } = await import('../services/http-connectors/oauth2-error.js');
const { MailLoginRejectedError } = await import('../services/mail-oauth2.js');
const { logger } = await import('../logger.js');
const { response } = await import('./helpers/http-response.js');
const { startImapServer, XOAUTH2_FEHLER } = await import('./helpers/mail-test-server.js');
const { vertraueTestZertifikat } = await import('./helpers/test-tls.js');

// With OAuth2 a token only goes out encrypted: the test servers speak TLS, and their certificate
// (generated in memory) is trusted for the duration of the file.
let vertrauen: { zurueck: () => void };
beforeAll(() => {
  vertrauen = vertraueTestZertifikat();
});
afterAll(() => vertrauen.zurueck());
type MailTestServer = Awaited<ReturnType<typeof startImapServer>>;

const TOKEN_URL = 'https://93.184.216.35/oauth2/v2.0/token';
const GEHEIMNIS = 'imap-client-geheimnis-123';
const POSTFACH = 'eingang@firma.example';

let server: MailTestServer | undefined;
let tokenNr = 0;
/** A token of realistic shape (tokens are long; nobody sensibly erases two characters). */
const T = (n: number) => `zugriffstoken-T${n}-0123456789abcdef`;
let tokenBodies: string[] = [];
let tokenAntwort: () => Response;
const logZeilen: string[] = [];

function oauthConfig(port: number, over: Partial<ImapIntakeConfig['auth'] & object> = {}) {
  return imapIntakeConfigSchema.parse({
    host: '127.0.0.1',
    port,
    ssl: true,
    username: POSTFACH,
    auth: {
      kind: 'oauth2_client',
      tokenUrl: TOKEN_URL,
      clientIdRef: 'morfira-eingang',
      clientSecretRef: '${secret:env:APP_SECRET_IMAP_CLIENT}',
      scope: 'https://outlook.office365.com/.default',
      ...over,
    },
  });
}

/** A new token per fetch: T1, T2, … */
function fetchStub() {
  const fetchMock = vi.fn((url: string, init?: { body?: unknown }) => {
    if (String(url) === TOKEN_URL) {
      tokenBodies.push(String(init?.body ?? ''));
      return Promise.resolve(tokenAntwort());
    }
    return Promise.reject(new Error(`unexpected fetch ${String(url)}`));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** The row that `testIntake` reads. */
function kanal(config: unknown, secretRef: string | null = null) {
  queryMock.mockImplementation((sql: string) =>
    Promise.resolve(
      /FROM app\.application_intake WHERE id/.test(sql)
        ? { rows: [{ app_id: 3, intake_type: 'imap', config, secret_ref: secretRef }] }
        : { rows: [], rowCount: 0 }
    )
  );
}

const saved = process.env['APP_SECRET_IMAP_CLIENT'];
beforeEach(() => {
  process.env['APP_SECRET_IMAP_CLIENT'] = GEHEIMNIS;
  resetOAuth2TokenCache();
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  tokenNr = 0;
  tokenBodies = [];
  tokenAntwort = () =>
    response({
      status: 200,
      body: JSON.stringify({
        access_token: T(++tokenNr),
        token_type: 'Bearer',
        expires_in: 3600,
      }),
      contentType: 'application/json',
    });
  logZeilen.length = 0;
  for (const m of ['info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(logger, m).mockImplementation(((...args: unknown[]) => {
      logZeilen.push(JSON.stringify(args));
    }) as never);
  }
});
afterEach(async () => {
  if (saved === undefined) delete process.env['APP_SECRET_IMAP_CLIENT'];
  else process.env['APP_SECRET_IMAP_CLIENT'] = saved;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await server?.close();
  server = undefined;
});

/** No secret and no token in log or message, checked at the end of every case that produces text. */
function nichtsVerraten(...texte: string[]) {
  const alles = [...logZeilen, ...texte].join('\n');
  expect(alles).not.toContain(GEHEIMNIS);
  for (let i = 1; i <= tokenNr; i++) {
    expect(alles).not.toContain(T(i));
    expect(alles).not.toContain(Buffer.from(T(i)).toString('base64').slice(0, 20));
  }
}

// ── Schema ─────────────────────────────────────────────────────────────────────────────────

describe('Schema: Anmeldeart des Postfachs', () => {
  const alt = { host: 'imap.example', username: 'u@example', mailbox: 'INBOX' };

  it('eine gespeicherte Konfiguration ohne `auth` bleibt gültig und unverändert', () => {
    expect(imapIntakeConfigSchema.parse(alt)).toEqual(alt);
    expect(createIntakeSchema.parse({ name: 'x', config: alt }).config).toEqual(alt);
  });

  it('`password` und `oauth2_client` sind gültig', () => {
    expect(imapIntakeConfigSchema.parse({ ...alt, auth: { kind: 'password' } }).auth).toEqual({
      kind: 'password',
    });
    expect(oauthConfig(993).auth?.kind).toBe('oauth2_client');
  });

  it('dieselben Regeln wie am Connector: kein Klartext-Geheimnis, nur ${app.…}/${secret:…}', () => {
    const basis = oauthConfig(993);
    const mit = (auth: object) =>
      createIntakeSchema.safeParse({
        name: 'x',
        config: { ...basis, auth: { ...basis.auth, ...auth } },
      }).success;
    expect(mit({})).toBe(true);
    expect(mit({ clientSecretRef: 'klartext-geheimnis' })).toBe(false);
    expect(mit({ tokenUrl: 'https://${params.tenant}.login.example/token' })).toBe(false);
    expect(mit({ scope: '${vars.scope}' })).toBe(false);
    expect(mit({ tokenParams: { client_secret: 'x' } })).toBe(false);
    expect(mit({ tokenParams: { resource: '${secret:db:x}' } })).toBe(false);
    expect(mit({ tokenUrl: 'https://${app.TENANT}.login.example/token' })).toBe(true);
    expect(mit({ allowPrivateHosts: ['keycloak.intern'] })).toBe(true);
  });
});

// ── Behavior against a real IMAP ───────────────────────────────────────────────────────────

describe('IMAP-Eingang mit echter Bibliothek', () => {
  it('Alt-Konfiguration ohne `auth`: Anmeldung mit Passwort, kein Token-Abruf', async () => {
    server = await startImapServer((l) => l.user === 'u' && l.secret === 'pw-alt', {
      oauth: false,
      tls: 'none',
    });
    const fetchMock = fetchStub();
    process.env['APP_SECRET_IMAP_PW'] = 'pw-alt';
    try {
      const config = { host: '127.0.0.1', port: server.port, ssl: false, username: 'u' };
      kanal(config, 'env:APP_SECRET_IMAP_PW');
      expect(await testIntake(7)).toEqual({ ok: true });
      await pollIntake({
        id: 7,
        appId: 3,
        intakeType: 'imap',
        config,
        secretRef: 'env:APP_SECRET_IMAP_PW',
        syncState: {},
      });
    } finally {
      delete process.env['APP_SECRET_IMAP_PW'];
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(server.logins.map((l) => [l.mechanism, l.accepted])).toEqual([
      ['LOGIN', true],
      ['LOGIN', true],
    ]);
  });

  it('der geholte Token meldet das Postfach per XOAUTH2 an; das Geheimnis geht nur an die Token-Adresse', async () => {
    server = await startImapServer((l) => l.user === POSTFACH && l.secret === T(1));
    fetchStub();
    kanal(oauthConfig(server.port));
    expect(await testIntake(7)).toEqual({ ok: true });

    expect(server.logins).toEqual([
      { mechanism: 'XOAUTH2', user: POSTFACH, secret: T(1), accepted: true, secure: true },
    ]);
    const form = new URLSearchParams(tokenBodies[0]);
    expect(form.get('grant_type')).toBe('client_credentials');
    expect(form.get('client_id')).toBe('morfira-eingang');
    expect(form.get('client_secret')).toBe(GEHEIMNIS);
    expect(form.get('scope')).toBe('https://outlook.office365.com/.default');
    expect(server.received.join('')).not.toContain(GEHEIMNIS);
    nichtsVerraten();
  });

  it('der Abruf nimmt den Token aus dem Speicher — zwei Abrufe, ein Token-Abruf', async () => {
    server = await startImapServer((l) => l.secret === T(1));
    const fetchMock = fetchStub();
    const row = { id: 8, appId: 3, intakeType: 'imap' as const, secretRef: null, syncState: {} };
    const config = oauthConfig(server.port);
    await pollIntake({ ...row, config });
    await pollIntake({ ...row, config });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(server.logins.map((l) => l.secret)).toEqual([T(1), T(1)]);
  });

  it('nach Ablauf wird erneuert — der neue Token erreicht den Server', async () => {
    server = await startImapServer(() => true);
    tokenAntwort = () =>
      response({
        status: 200,
        body: JSON.stringify({ access_token: T(++tokenNr), expires_in: 120 }),
        contentType: 'application/json',
      });
    const fetchMock = fetchStub();
    const row = { id: 9, appId: 3, intakeType: 'imap' as const, secretRef: null, syncState: {} };
    const config = oauthConfig(server.port);
    await pollIntake({ ...row, config });
    // 120 s lifetime, 60 s safety margin: after 61 s the token counts as due.
    const echt = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => echt() + 61_000);
    await pollIntake({ ...row, config });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(server.logins.map((l) => l.secret)).toEqual([T(1), T(2)]);
  });

  it('lehnt der Server einen Token aus dem Speicher ab: verworfen, genau einmal mit frischem neu', async () => {
    let erlaubt = T(1);
    server = await startImapServer((l) => l.secret === erlaubt);
    const fetchMock = fetchStub();
    const row = { id: 10, appId: 3, intakeType: 'imap' as const, secretRef: null, syncState: {} };
    const config = oauthConfig(server.port);
    await pollIntake({ ...row, config });
    erlaubt = T(2); // T1 was revoked
    await pollIntake({ ...row, config });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(server.logins.map((l) => [l.secret, l.accepted])).toEqual([
      [T(1), true],
      [T(1), false],
      [T(2), true],
    ]);
  });

  it('dauerhafte Ablehnung: keine Schleife, kein Token-Abruf je Versuch', async () => {
    server = await startImapServer(() => false);
    const fetchMock = fetchStub();
    const row = { id: 11, appId: 3, intakeType: 'imap' as const, secretRef: null, syncState: {} };
    const config = oauthConfig(server.port);
    // First run: freshly fetched and rejected ⇒ no retry (it is not the token's fault).
    const e1 = await pollIntake({ ...row, config }).catch((e: unknown) => e);
    // Second run: from the store, but within the rest period ⇒ likewise no new token.
    const e2 = await pollIntake({ ...row, config }).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(MailLoginRejectedError);
    expect(e2).toBeInstanceOf(MailLoginRejectedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(server.logins).toHaveLength(2);
    nichtsVerraten((e1 as Error).message, (e2 as Error).message);
  });

  it('„Verbindung prüfen“: Anmeldung abgelehnt ⇒ Stufe `login` mit lesbarer Server-Antwort', async () => {
    server = await startImapServer(() => false);
    fetchStub();
    kanal(oauthConfig(server.port));
    const r = await testIntake(7);
    expect(r).toMatchObject({
      ok: false,
      stage: 'login',
      protocol: 'imap',
      server: {
        text: expect.stringContaining('AUTHENTICATE failed') as unknown,
        status: XOAUTH2_FEHLER.status,
        schemes: XOAUTH2_FEHLER.schemes,
        scope: XOAUTH2_FEHLER.scope,
      },
    });
    nichtsVerraten(JSON.stringify(r));
  });

  it('wiederholt der Server den Token in seiner Antwort, steht er trotzdem in keiner Meldung', async () => {
    server = await startImapServer(() => false, { echo: 'token' });
    fetchStub();
    kanal(oauthConfig(server.port));
    const r = await testIntake(7);
    expect(r).toMatchObject({ stage: 'login' });
    expect(JSON.stringify(r)).toContain('(token *** rejected)');
    nichtsVerraten(JSON.stringify(r));
  });

  it('„Verbindung prüfen“: Token-Abruf scheitert ⇒ Stufe `token`, der Mail-Server wurde nie gefragt', async () => {
    server = await startImapServer(() => true);
    tokenAntwort = () =>
      response({
        status: 401,
        body: JSON.stringify({ error: 'invalid_client', error_description: 'AADSTS7000215' }),
        contentType: 'application/json',
      });
    fetchStub();
    kanal(oauthConfig(server.port));
    const r = await testIntake(7);
    expect(r).toMatchObject({
      ok: false,
      stage: 'token',
      token: { grund: 'rejected', status: 401, error: 'invalid_client' },
    });
    expect(server.connections).toBe(0);
    nichtsVerraten(JSON.stringify(r));
  });

  it('ein leerer Verweis sendet nichts — weder an die Token-Adresse noch an den Mail-Server', async () => {
    server = await startImapServer(() => true);
    const fetchMock = fetchStub();
    delete process.env['APP_SECRET_IMAP_CLIENT'];
    kanal(oauthConfig(server.port));
    const r = await testIntake(7);
    expect(r).toMatchObject({
      ok: false,
      stage: 'token',
      token: { grund: 'empty_reference', ref: '${secret:env:APP_SECRET_IMAP_CLIENT}' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(server.connections).toBe(0);
  });

  it('eine Token-Adresse im Hausnetz braucht die Freigabe des Kanals', async () => {
    server = await startImapServer(() => true);
    const fetchMock = fetchStub();
    const intern = 'http://10.0.0.7/token';
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        String(url) === intern
          ? response({
              status: 200,
              body: JSON.stringify({ access_token: T(++tokenNr) }),
              contentType: 'application/json',
            })
          : response({ status: 404 })
      )
    );
    kanal(oauthConfig(server.port, { tokenUrl: intern }));
    expect(await testIntake(7)).toMatchObject({ stage: 'token', token: { grund: 'private_host' } });
    expect(fetchMock).not.toHaveBeenCalled();

    kanal(oauthConfig(server.port, { tokenUrl: intern, allowPrivateHosts: ['10.0.0.7'] }));
    expect(await testIntake(7)).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ein Platzhalter aus dem Laufzeit-Kontext, am Schema vorbei gespeichert, sendet nichts', async () => {
    server = await startImapServer(() => true);
    const fetchMock = fetchStub();
    const config = oauthConfig(server.port);
    kanal({ ...config, auth: { ...config.auth, tokenUrl: 'https://${user.USERNAME}.example/t' } });
    const r = await testIntake(7);
    expect(r).toMatchObject({ stage: 'token', token: { grund: 'placeholder', ref: 'tokenUrl' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(server.connections).toBe(0);
  });

  it('der Abruf meldet einen gescheiterten Token-Abruf als OAuth2TokenError (Betriebs-Panel: last_error)', async () => {
    server = await startImapServer(() => true);
    tokenAntwort = () => response({ status: 500, body: 'kaputt' });
    fetchStub();
    const err = await pollIntake({
      id: 12,
      appId: 3,
      intakeType: 'imap',
      config: oauthConfig(server.port),
      secretRef: null,
      syncState: {},
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OAuth2TokenError);
    expect((err as Error).message).toMatch(/OAuth2 token request to 93\.184\.216\.35/);
    expect(server.connections).toBe(0);
  });
});

// ── Store ─────────────────────────────────────────────────────────────────────────────────

describe('ein Speicher, getrennte Einträge', () => {
  it('Connector-, Eingangs- und Versand-Tokens teilen sich nie einen Eintrag — auch bei gleicher Anfrage', async () => {
    const oauth = await import('../services/http-connectors/oauth2-client.js');
    const fetchMock = fetchStub();
    const req = {
      tokenUrl: TOKEN_URL,
      clientId: 'gleich',
      clientSecret: GEHEIMNIS,
      scope: 'gleich',
      clientAuth: 'client_secret_post' as const,
    };
    const eigentuemer = [
      { connectorId: 7 },
      { mail: { kind: 'intake' as const, id: 7 } },
      { mail: { kind: 'intake' as const, id: 8 } },
      { mail: { kind: 'smtp' as const } },
      // A connector entry without an identifier (short form) likewise stays separate from sending.
      {},
    ];
    const tokens = [];
    for (const scope of eigentuemer)
      tokens.push((await oauth.getOAuth2AccessToken(req, scope)).accessToken);
    for (const scope of eigentuemer) await oauth.getOAuth2AccessToken(req, scope);
    expect(fetchMock).toHaveBeenCalledTimes(eigentuemer.length);
    expect(new Set(tokens).size).toBe(eigentuemer.length);
    const schluessel = eigentuemer.map((s) => oauth.oauth2CacheKey(req, s));
    expect(new Set(schluessel).size).toBe(eigentuemer.length);
    // The short form (number) is the same key as `{ connectorId }`; the connector stays as it was.
    expect(oauth.oauth2CacheKey(req, 7)).toBe(oauth.oauth2CacheKey(req, { connectorId: 7 }));
  });
});
