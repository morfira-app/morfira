import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';
import { httpConnectorConfigSchema } from '@morfira/zod-schemas';

/**
 * **OAuth2 authorization code at the connector** (`oauth2_user`, ADR 0442) — against a real
 * HTTP authorization server in the process (`helpers/autorisierungsserver.ts`): connecting with PKCE, the
 * `state` (wrong, expired, reused, foreign admin), code reuse, renewal with
 * rotation (parallel, with a crash in between), `invalid_grant`, disconnecting during a run, restart,
 * 401 of the interface, nothing in the log. The database is replaced by an in-process store
 * (`helpers/oauth2-user-speicher.ts`); the SQL version is checked by `connector-oauth2-user-pg.test.ts`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { starteAutorisierungsserver } = await import('./helpers/autorisierungsserver.js');
const { testSpeicher } = await import('./helpers/oauth2-user-speicher.js');
const { logger } = await import('../logger.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const userMod = await import('../services/http-connectors/oauth2-user.js');
const flow = await import('../services/http-connectors/oauth2-user-verbinden.js');
const service = await import('../services/http-connectors/service.js');
const { decryptSecret } = await import('../services/secrets/crypto.js');

type As = Awaited<ReturnType<typeof starteAutorisierungsserver>>;
type Speicher = ReturnType<typeof testSpeicher>;

const CLIENT_ID = 'morfira-test';
const GEHEIMNIS = 'client-geheimnis-authcode-123';
const ADMIN = 'admin-anna';

let as: As;
let speicher: Speicher;
let config: HttpConnectorConfig;
const audits: Array<{ action: string; username: string; after: unknown; before: unknown }> = [];
const logZeilen: string[] = [];

function baueConfig(url: string, extra: Record<string, unknown> = {}): HttpConnectorConfig {
  return httpConnectorConfigSchema.parse({
    baseUrl: `${url}/api`,
    allowPrivateHosts: ['127.0.0.1'],
    test: { path: '/me' },
    auth: {
      kind: 'oauth2_user',
      authorizeUrl: `${url}/authorize?tenant=t1`,
      tokenUrl: `${url}/token`,
      revocationUrl: `${url}/revoke`,
      clientIdRef: CLIENT_ID,
      clientSecretRef: '${secret:env:APP_SECRET_AC_CLIENT}',
      scope: 'openid profile offline_access',
      authorizeParams: { prompt: 'consent' },
      clientAuth: 'client_secret_basic',
      ...extra,
    },
  });
}

const saved = process.env['APP_SECRET_AC_CLIENT'];
const savedKey = process.env['SECRETS_KEY'];

beforeAll(() => {
  for (const m of ['info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(logger, m).mockImplementation(((...args: unknown[]) => {
      logZeilen.push(JSON.stringify(args));
    }) as never);
  }
});

beforeEach(async () => {
  process.env['APP_SECRET_AC_CLIENT'] = GEHEIMNIS;
  process.env['SECRETS_KEY'] = 'test-secrets-key-for-authcode-0123456789';
  as = await starteAutorisierungsserver({ clientId: CLIENT_ID, clientSecret: GEHEIMNIS });
  config = baueConfig(as.url);
  speicher = testSpeicher();
  userMod.setOAuth2UserStore(speicher);
  resetOAuth2TokenCache();
  audits.length = 0;
  logZeilen.length = 0;
  queryMock.mockReset();
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/INSERT INTO app\.audit_log/.test(sql)) {
      audits.push({
        action: params[2] as string,
        username: params[1] as string,
        before: params[5] ? JSON.parse(params[5] as string) : null,
        after: params[6] ? JSON.parse(params[6] as string) : null,
      });
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    if (/app\.application_http_connector\b/.test(sql)) {
      return Promise.resolve({
        rows: [{ id: 7, app_id: 1, name: 'konto', config, is_active: true }],
        rowCount: 1,
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

afterEach(async () => {
  await as.close();
  userMod.setOAuth2UserStore(undefined);
  if (saved === undefined) delete process.env['APP_SECRET_AC_CLIENT'];
  else process.env['APP_SECRET_AC_CLIENT'] = saved;
  if (savedKey === undefined) delete process.env['SECRETS_KEY'];
  else process.env['SECRETS_KEY'] = savedKey;
});

afterAll(() => {
  vi.restoreAllMocks();
});

/** The browser step: read the authorization address, fetch a code at the "provider". */
async function beginne(username = ADMIN) {
  const { authorizeUrl, redirectUri } = await flow.startConnect(7, username);
  const u = new URL(authorizeUrl);
  const state = u.searchParams.get('state')!;
  const code = as.gibCode(
    u.searchParams.get('code_challenge')!,
    u.searchParams.get('redirect_uri')!
  );
  // The key is the last piece in the callback address (finding M1).
  const schluessel = decodeURIComponent(redirectUri.split('/').pop()!);
  return { u, state, code, redirectUri, schluessel };
}

async function verbinde() {
  const b = await beginne();
  const status = await flow.completeConnect(
    { schluessel: b.schluessel, state: b.state, code: b.code },
    ADMIN
  );
  return { ...b, status };
}

async function frage() {
  return service.queryHttpConnector(1, 7, { path: '/me' });
}

function refreshAnfragen(): number {
  return as.tokenAnfragen.filter((a) => a.form.get('grant_type') === 'refresh_token').length;
}

async function erwarteFehler(p: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await p;
  } catch (err) {
    return err as Record<string, unknown>;
  }
  throw new Error('kein Fehler');
}

// ── Schema ──────────────────────────────────────────────────────────────────────────────────

describe('Deklaration oauth2_user (Schema)', () => {
  const basis = {
    kind: 'oauth2_user',
    authorizeUrl: 'https://login.example.org/authorize',
    tokenUrl: 'https://login.example.org/token',
    clientIdRef: 'cid',
  };
  const ok = (auth: Record<string, unknown>) =>
    httpConnectorConfigSchema.safeParse({ baseUrl: 'https://api.example.org', auth }).success;

  it('nimmt eine vollständige Deklaration an (auch ohne Geheimnis: öffentlicher Client)', () => {
    expect(ok(basis)).toBe(true);
    expect(ok({ ...basis, clientSecretRef: '${secret:db:x}', scope: 'a b' })).toBe(true);
    // Tenant in the path (Microsoft form) remains possible; in the host no longer (finding M2).
    expect(ok({ ...basis, tokenUrl: 'https://login.example.org/${app.tenant}/oauth2/token' })).toBe(
      true
    );
  });

  it('kein Geheimnis in dem, was im Browser landet', () => {
    expect(ok({ ...basis, authorizeUrl: 'https://x.example.org/${secret:db:k}' })).toBe(false);
    expect(ok({ ...basis, clientIdRef: '${secret:db:cid}' })).toBe(false);
    expect(ok({ ...basis, scope: '${secret:db:s}' })).toBe(false);
    expect(ok({ ...basis, authorizeParams: { a: '${secret:db:s}' } })).toBe(false);
  });

  it('keine Laufzeit-Platzhalter, kein Klartext-Geheimnis, keine reservierten Parameter', () => {
    expect(ok({ ...basis, tokenUrl: 'https://${params.host}/token' })).toBe(false);
    expect(ok({ ...basis, authorizeUrl: 'https://${user.name}.example.org/a' })).toBe(false);
    expect(ok({ ...basis, clientSecretRef: 'klartext' })).toBe(false);
    expect(ok({ ...basis, authorizeParams: { redirect_uri: 'https://boese.example' } })).toBe(
      false
    );
    expect(ok({ ...basis, authorizeParams: { State: 'x' } })).toBe(false);
    expect(ok({ ...basis, tokenParams: { code_verifier: 'x' } })).toBe(false);
    expect(ok({ ...basis, authorizeUrl: 'https://x.example.org/a#frag' })).toBe(false);
  });
});

// ── Connecting ──────────────────────────────────────────────────────────────────────────────

describe('Verbinden: Anfang', () => {
  it('liefert die Autorisierungs-Adresse mit PKCE S256, state und Rückruf-Adresse', async () => {
    const { u, redirectUri } = await beginne();
    expect(u.origin + u.pathname).toBe(`${as.url}/authorize`);
    expect(u.searchParams.get('tenant')).toBe('t1');
    expect(u.searchParams.get('response_type')).toBe('code');
    expect(u.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(u.searchParams.get('redirect_uri')).toBe(redirectUri);
    expect(redirectUri).toMatch(/\/oauth\/connector-callback\/[A-Za-z0-9_%-]+$/);
    expect(u.searchParams.get('scope')).toBe('openid profile offline_access');
    expect(u.searchParams.get('prompt')).toBe('consent');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(u.searchParams.get('state')!.length).toBeGreaterThanOrEqual(43);
    // No secret, no verifier in the address; the state only as a hash in the store.
    expect(u.toString()).not.toContain(GEHEIMNIS);
    const [eintrag] = [...speicher.states.values()];
    expect(eintrag!.stateHash).not.toBe(u.searchParams.get('state'));
    expect(eintrag!.username).toBe(ADMIN);
    expect(eintrag!.verifierCiphertext).not.toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(audits.map((a) => a.action)).toEqual(['oauth_connect_start']);
  });

  it('jeder Anfang hat einen eigenen state', async () => {
    const a = await beginne();
    const b = await beginne();
    expect(a.state).not.toBe(b.state);
  });

  it('lehnt einen Connector ohne oauth2_user ab', async () => {
    config = httpConnectorConfigSchema.parse({
      baseUrl: 'https://x.example.org',
      auth: { kind: 'none' },
    });
    const err = await erwarteFehler(flow.startConnect(7, ADMIN));
    expect((err['details'] as { grund: string }).grund).toBe('wrong_kind');
  });
});

describe('Verbinden: Abschluss', () => {
  it('tauscht den Code mit Verifier und Rückruf-Adresse, speichert verschlüsselt, zeigt das Konto', async () => {
    const { status, redirectUri } = await verbinde();
    expect(status.state).toBe('connected');
    expect(status.account).toEqual({
      source: 'id_token',
      label: 'Erika Mustermann',
      subject: 'konto-4711',
      tls: false,
    });
    expect(status.connectedBy).toBe(ADMIN);
    expect(status.hasRefreshToken).toBe(true);
    const tausch = as.tokenAnfragen.find((a) => a.form.get('grant_type') === 'authorization_code')!;
    expect(tausch.form.get('redirect_uri')).toBe(redirectUri);
    expect(tausch.form.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(tausch.authorization).toMatch(/^Basic /);
    const v = speicher.verbindungen.get(7)!;
    const [refresh] = as.gueltigeErneuerung();
    expect(v.refreshCiphertext).not.toContain(refresh!);
    expect(decryptSecret(v.refreshCiphertext!, process.env['SECRETS_KEY']!)).toBe(refresh);
    expect(audits.at(-1)).toMatchObject({ action: 'oauth_connect', username: ADMIN });
    expect(JSON.stringify(audits)).not.toContain(refresh!);
  });

  it('danach geht der Zugriffstoken an die Schnittstelle — ohne erneuten Abruf', async () => {
    await verbinde();
    await frage();
    expect(as.apiAnfragen.at(-1)!.authorization).toMatch(/^Bearer zugriff-1-/);
    expect(refreshAnfragen()).toBe(0);
  });

  it('unbekannter state', async () => {
    const err = await erwarteFehler(
      flow.completeConnect({ schluessel: 'x', state: 'erfunden', code: 'x' }, ADMIN)
    );
    expect(err['details']).toMatchObject({ grund: 'state_unknown' });
    expect(as.tokenAnfragen).toHaveLength(0);
  });

  it('abgelaufener state', async () => {
    const b = await beginne();
    for (const s of speicher.states.values()) s.expiresAt = new Date(Date.now() - 1000);
    const err = await erwarteFehler(
      flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: b.code }, ADMIN)
    );
    expect(err['details']).toMatchObject({ grund: 'state_expired' });
    expect(as.tokenAnfragen).toHaveLength(0);
  });

  it('wiederverwendeter state', async () => {
    const b = await beginne();
    await flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: b.code }, ADMIN);
    const err = await erwarteFehler(
      flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: b.code }, ADMIN)
    );
    expect(err['details']).toMatchObject({ grund: 'state_used' });
  });

  it('ein fremder Admin kann nicht abschließen — und verbraucht den state nicht', async () => {
    const b = await beginne(ADMIN);
    const err = await erwarteFehler(
      flow.completeConnect(
        { schluessel: b.schluessel, state: b.state, code: b.code },
        'admin-mallory'
      )
    );
    expect(err['statusCode']).toBe(403);
    expect(err['details']).toMatchObject({ grund: 'state_foreign' });
    expect(speicher.verbindungen.size).toBe(0);
    const ok = await flow.completeConnect(
      { schluessel: b.schluessel, state: b.state, code: b.code },
      ADMIN
    );
    expect(ok.state).toBe('connected');
  });

  it('untergeschobener Code (andere PKCE-Challenge) scheitert beim Tausch', async () => {
    const b = await beginne();
    const fremd = as.gibCode('A'.repeat(43), b.redirectUri);
    const err = await erwarteFehler(
      flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: fremd }, ADMIN)
    );
    expect(err['details']).toMatchObject({ grund: 'exchange_failed' });
    expect(speicher.verbindungen.size).toBe(0);
  });

  it('Code-Wiederverwendung: der Anbieter lehnt den zweiten Tausch ab', async () => {
    const a = await beginne();
    const b = await beginne();
    await flow.completeConnect({ schluessel: a.schluessel, state: a.state, code: a.code }, ADMIN);
    const err = await erwarteFehler(
      flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: a.code }, ADMIN)
    );
    expect(err['details']).toMatchObject({ grund: 'exchange_failed' });
    expect((err['details'] as { token: { error: string } }).token.error).toBe('invalid_grant');
  });

  it('der Anbieter lehnt ab (access_denied) — sein Text bleibt wörtlich, Fehlschlag im Audit', async () => {
    const b = await beginne();
    const err = await erwarteFehler(
      flow.completeConnect(
        {
          schluessel: b.schluessel,
          state: b.state,
          error: 'access_denied',
          errorDescription: 'User declined',
        },
        ADMIN
      )
    );
    expect(err['details']).toMatchObject({
      grund: 'provider_error',
      error: 'access_denied',
      description: 'User declined',
    });
    expect(audits.at(-1)!.action).toBe('oauth_connect_failed');
  });

  it('Konfiguration während des Verbindens geändert ⇒ abgelehnt', async () => {
    const b = await beginne();
    config = baueConfig(as.url, { scope: 'openid' });
    const err = await erwarteFehler(
      flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: b.code }, ADMIN)
    );
    expect(err['details']).toMatchObject({ grund: 'config_changed' });
  });

  it('ein id_token für einen anderen Client wird nicht als Konto gezeigt', async () => {
    await as.close();
    as = await starteAutorisierungsserver({
      clientId: CLIENT_ID,
      clientSecret: GEHEIMNIS,
      idTokenAud: 'jemand-anders',
    });
    config = baueConfig(as.url);
    const { status } = await verbinde();
    expect(status.account).toEqual({ source: 'none' });
  });
});

// ── Operation ───────────────────────────────────────────────────────────────────────────────

describe('Betrieb: Erneuerung', () => {
  it('nicht verbunden ⇒ klare Meldung, kein Abruf', async () => {
    const err = await erwarteFehler(frage());
    expect(err['name']).toBe('OAuth2TokenError');
    expect((err['info'] as { grund: string }).grund).toBe('not_connected');
    expect(as.tokenAnfragen).toHaveLength(0);
    expect(as.apiAnfragen).toHaveLength(0);
  });

  it('Test-Knopf meldet „nicht verbunden“ als Token-Stufe', async () => {
    const r = await service.testHttpConnector(1, 7);
    expect(r).toMatchObject({ ok: false, stage: 'token', token: { grund: 'not_connected' } });
  });

  it('rotierender Erneuerungstoken: der neue wird gespeichert, der alte ist verbraucht', async () => {
    await verbinde();
    const [alt] = as.gueltigeErneuerung();
    resetOAuth2TokenCache(); // access token expired
    await frage();
    expect(refreshAnfragen()).toBe(1);
    const [neu] = as.gueltigeErneuerung();
    expect(neu).not.toBe(alt);
    const v = speicher.verbindungen.get(7)!;
    expect(decryptSecret(v.refreshCiphertext!, process.env['SECRETS_KEY']!)).toBe(neu);
    expect(v.refreshedAt).not.toBeNull();
    const anfrage = as.tokenAnfragen.find((a) => a.form.get('grant_type') === 'refresh_token')!;
    expect(anfrage.form.get('refresh_token')).toBe(alt);
    expect(anfrage.form.get('scope')).toBeNull();
  });

  it('parallele Läufe erneuern einmal (single-flight je Verbindung)', async () => {
    await verbinde();
    resetOAuth2TokenCache();
    as.verzoegerung = 150;
    await Promise.all(Array.from({ length: 6 }, () => frage()));
    expect(refreshAnfragen()).toBe(1);
    expect(as.apiAnfragen).toHaveLength(6);
  });

  it('Neustart: Verbindung bleibt, Zugriffstoken wird über den gespeicherten Erneuerungstoken neu geholt', async () => {
    await verbinde();
    resetOAuth2TokenCache();
    userMod.resetOAuth2UserState();
    await frage();
    expect(refreshAnfragen()).toBe(1);
    expect(as.apiAnfragen.at(-1)!.authorization).toMatch(/^Bearer zugriff-2-/);
  });

  it('Datenbank weg beim Speichern: der neue Token bleibt im Prozess und geht beim nächsten Mal mit', async () => {
    await verbinde();
    const ersterCipher = speicher.verbindungen.get(7)!.refreshCiphertext;
    resetOAuth2TokenCache();
    speicher.ausfall = true;
    await frage(); // succeeds anyway
    expect(speicher.verbindungen.get(7)!.refreshCiphertext).toBe(ersterCipher);
    speicher.ausfall = false;
    resetOAuth2TokenCache();
    await frage();
    expect(refreshAnfragen()).toBe(2);
    const [jetzt] = as.gueltigeErneuerung();
    expect(
      decryptSecret(speicher.verbindungen.get(7)!.refreshCiphertext!, process.env['SECRETS_KEY']!)
    ).toBe(jetzt);
  });

  it('Grenze: Absturz zwischen Antwort und Speichern ⇒ „neu verbinden“, kein Dauerfeuer', async () => {
    await verbinde();
    resetOAuth2TokenCache();
    speicher.ausfall = true;
    await frage();
    // Process dies: store and unsaved token gone, the database holds the old one.
    speicher.ausfall = false;
    resetOAuth2TokenCache();
    userMod.resetOAuth2UserState();
    const err = await erwarteFehler(frage());
    expect(err['info']).toMatchObject({ grund: 'reconnect_required', detail: 'invalid_grant' });
    expect(speicher.verbindungen.get(7)!.status).toBe('reconnect_required');
    const vorher = as.tokenAnfragen.length;
    await erwarteFehler(frage());
    await erwarteFehler(frage());
    expect(as.tokenAnfragen.length).toBe(vorher);
  });

  it('invalid_grant (beim Anbieter widerrufen) ⇒ Zustand „neu verbinden nötig“, Test-Knopf sagt es', async () => {
    await verbinde();
    as.erneuerungEntwerten();
    resetOAuth2TokenCache();
    await erwarteFehler(frage());
    const status = await flow.connectionStatus(7, ADMIN);
    expect(status).toMatchObject({ state: 'reconnect_required', reason: 'invalid_grant' });
    const r = await service.testHttpConnector(1, 7);
    expect(r).toMatchObject({ stage: 'token', token: { grund: 'reconnect_required' } });
    expect(refreshAnfragen()).toBe(1);
    // Reconnecting heals it.
    await verbinde();
    await frage();
    expect((await flow.connectionStatus(7, ADMIN)).state).toBe('connected');
  });

  it('SECRETS_KEY gewechselt ⇒ „neu verbinden“ (undecryptable), kein Abruf', async () => {
    await verbinde();
    resetOAuth2TokenCache();
    userMod.resetOAuth2UserState();
    process.env['SECRETS_KEY'] = 'ein-ganz-anderer-schluessel-0123456789';
    const err = await erwarteFehler(frage());
    expect(err['info']).toMatchObject({ grund: 'reconnect_required', detail: 'undecryptable' });
    expect(refreshAnfragen()).toBe(0);
    expect(speicher.verbindungen.get(7)!.statusReason).toBe('undecryptable');
  });

  it('ein 500 der Token-Adresse beendet die Verbindung nicht', async () => {
    await verbinde();
    resetOAuth2TokenCache();
    as.fehlerAntworten = 1;
    await erwarteFehler(frage());
    expect(speicher.verbindungen.get(7)!.status).toBe('connected');
    await frage();
  });

  it('401 der Schnittstelle mit Token aus dem Speicher ⇒ einmal erneuern und wiederholen', async () => {
    await verbinde();
    await frage();
    as.zugriffEntwerten();
    await frage();
    expect(refreshAnfragen()).toBe(1);
  });

  it('Token-Adresse nach dem Verbinden geändert ⇒ der Erneuerungstoken geht nie an die neue', async () => {
    await verbinde();
    const [refresh] = as.gueltigeErneuerung();
    const boese = await starteAutorisierungsserver({
      clientId: CLIENT_ID,
      clientSecret: GEHEIMNIS,
    });
    try {
      config = baueConfig(as.url, {
        tokenUrl: `${boese.url}/token`,
        revocationUrl: `${boese.url}/revoke`,
      });
      resetOAuth2TokenCache();
      const err = await erwarteFehler(frage());
      expect(err['info']).toMatchObject({ grund: 'reconnect_required', detail: 'config_changed' });
      expect(boese.tokenAnfragen).toHaveLength(0);
      expect(JSON.stringify(boese.tokenAnfragen)).not.toContain(refresh!);
      expect((await flow.connectionStatus(7, ADMIN)).reason).toBe('config_changed');
    } finally {
      await boese.close();
    }
  });

  it('ohne Erneuerungstoken: verbunden bis zum Ablauf, dann „neu verbinden“', async () => {
    await as.close();
    as = await starteAutorisierungsserver({
      clientId: CLIENT_ID,
      clientSecret: GEHEIMNIS,
      mitErneuerung: false,
    });
    config = baueConfig(as.url);
    const { status } = await verbinde();
    expect(status.hasRefreshToken).toBe(false);
    await frage();
    resetOAuth2TokenCache();
    const err = await erwarteFehler(frage());
    expect(err['info']).toMatchObject({ grund: 'reconnect_required', detail: 'no_refresh_token' });
    expect(refreshAnfragen()).toBe(0);
  });

  it('öffentlicher Client (ohne Geheimnis): nur client_id, PKCE schützt den Code', async () => {
    await as.close();
    as = await starteAutorisierungsserver({ clientId: CLIENT_ID });
    config = baueConfig(as.url);
    const auth = config.auth as Record<string, unknown>;
    delete auth['clientSecretRef'];
    delete auth['clientAuth'];
    await verbinde();
    resetOAuth2TokenCache();
    await frage();
    const tausch = as.tokenAnfragen[0]!;
    expect(tausch.authorization).toBeUndefined();
    expect(tausch.form.get('client_id')).toBe(CLIENT_ID);
    expect(tausch.form.get('client_secret')).toBeNull();
  });
});

describe('Trennen', () => {
  it('löscht den Erneuerungstoken, verwirft den Zugriffstoken, widerruft beim Anbieter', async () => {
    await verbinde();
    const [refresh] = as.gueltigeErneuerung();
    await frage();
    const r = await flow.disconnect(7, ADMIN);
    expect(r).toEqual({ removed: true, revoked: 'yes', status: 200 });
    expect(as.widerrufen).toEqual([refresh]);
    expect(speicher.verbindungen.size).toBe(0);
    const err = await erwarteFehler(frage());
    expect(err['info']).toMatchObject({ grund: 'not_connected' });
    expect(audits.at(-1)).toMatchObject({ action: 'oauth_disconnect', after: { revoked: 'yes' } });
  });

  it('ohne Widerrufs-Adresse: nur lokal', async () => {
    const auth = config.auth as Record<string, unknown>;
    delete auth['revocationUrl'];
    await verbinde();
    expect(await flow.disconnect(7, ADMIN)).toEqual({ removed: true, revoked: 'not_declared' });
    expect(as.widerrufen).toHaveLength(0);
  });

  it('Trennen während einer laufenden Erneuerung: der Lauf scheitert, nichts bleibt liegen', async () => {
    await verbinde();
    resetOAuth2TokenCache();
    as.verzoegerung = 200;
    const lauf = erwarteFehler(frage());
    await new Promise((r) => setTimeout(r, 50));
    await flow.disconnect(7, ADMIN);
    const err = await lauf;
    expect(err['info']).toMatchObject({ grund: 'not_connected' });
    as.verzoegerung = 0;
    const vorher = as.tokenAnfragen.length;
    await erwarteFehler(frage());
    expect(as.tokenAnfragen.length).toBe(vorher);
    expect(speicher.verbindungen.size).toBe(0);
  });
});

describe('Nichts Geheimes in Log, Audit oder Meldung', () => {
  it('weder Code, state, Verifier noch Tokens oder Geheimnis', async () => {
    const b = await beginne();
    await flow.completeConnect({ schluessel: b.schluessel, state: b.state, code: b.code }, ADMIN);
    resetOAuth2TokenCache();
    await frage();
    as.erneuerungEntwerten();
    resetOAuth2TokenCache();
    const err = await erwarteFehler(frage());
    await flow.disconnect(7, ADMIN);
    const tausch = as.tokenAnfragen.find((a) => a.form.get('grant_type') === 'authorization_code')!;
    const geheim = [
      b.code,
      b.state,
      tausch.form.get('code_verifier')!,
      GEHEIMNIS,
      ...as.tokenAnfragen.map((a) => a.form.get('refresh_token')).filter((x): x is string => !!x),
      ...as.apiAnfragen.map((a) => (a.authorization ?? '').replace('Bearer ', '')).filter(Boolean),
    ];
    const ausgaben = JSON.stringify([logZeilen, audits, String(err['message']), err['info']]);
    for (const g of geheim) expect(ausgaben).not.toContain(g);
    expect(logZeilen.length).toBeGreaterThan(0);
  });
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

describe('Bauform: Verbinden nur durch einen Menschen in der Verwaltung', () => {
  it('Anfang und Abschluss ruft nur die Admin-Route — kein Werkzeug, kein MCP', () => {
    expect(fundstellen(/\b(?:startConnect|completeConnect)\(/)).toEqual([
      'routes/admin/connector-oauth.ts',
      'services/http-connectors/oauth2-user-verbinden.ts',
    ]);
  });

  it('der Router hängt nur unter /api/admin (requireAuth + requireAdmin)', () => {
    expect(fundstellen(/\bconnectorOAuthRouter\b/)).toEqual([
      'routes/admin.ts',
      'routes/admin/connector-oauth.ts',
    ]);
    const admin = readFileSync(join(SRC, 'routes/admin.ts'), 'utf8');
    expect(admin.indexOf('adminRouter.use(requireAuth, requireAdmin)')).toBeLessThan(
      admin.indexOf('adminRouter.use(connectorOAuthRouter)')
    );
  });

  it('die Tabelle der Verbindungen liest nur der Speicher — und der Betriebs-Check ohne Chiffrat', () => {
    expect(fundstellen(/application_http_connector_oauth\b/)).toEqual([
      'services/betriebs-check/connector-konten.ts',
      'services/http-connectors/oauth2-user.ts',
    ]);
    const check = readFileSync(join(SRC, 'services/betriebs-check/connector-konten.ts'), 'utf8');
    expect(check).not.toMatch(/refresh_ciphertext|verifier_ciphertext/);
  });
});
