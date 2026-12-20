import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

/**
 * What the acceptance against real servers (Dovecot 2.3/2.4, Keycloak, Mailpit) and the independent
 * review found in the mail login with OAuth2 (ADR 0438, correction round), as guards, with the
 * **real** libraries against the in-process test servers that imitate the quirks of the real servers.
 *
 * 1. SMTP form per RFC 4954: single-line only below the line limit, otherwise two-line; fallback on
 * syntax error. 2. Only real rejections cost a token. 3. The rejection that was read wins, even if
 * the server hangs up afterwards. 4./5. No token and no secret (raw, as Base64, as the whole login
 * line) in message, response, log, fault, `last_error`, through any entry point.
 * 6. With OAuth2 never send without login. 7. A bearer token never unencrypted.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/intake/providers/imap.js');
const { testIntake } = await import('../services/intake/service.js');
const { intakeTick, stopIntake } = await import('../services/intake/poller.js');
const { sendEmail, resetEmailTransport, mailStage } = await import('../services/email.js');
const { versandStoerung, versandGelungen } = await import('../services/smtp-konfig.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const { MailLoginRejectedError, MailProtocolError, bereinigeFehler, geheimnisFormen } =
  await import('../services/mail-oauth2.js');
await import('../services/actions/steps-io.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { logger } = await import('../logger.js');
const { response } = await import('./helpers/http-response.js');
const { startImapServer, startSmtpServer } = await import('./helpers/mail-test-server.js');
const { vertraueTestZertifikat } = await import('./helpers/test-tls.js');
type MailTestServer = Awaited<ReturnType<typeof startSmtpServer>>;

const TOKEN_URL = 'https://93.184.216.36/tenant/oauth2/v2.0/token';
const SMTP_GEHEIMNIS = 'smtp-client-geheimnis-abnahme';
const IMAP_GEHEIMNIS = 'imap-client-geheimnis-abnahme';
const POSTFACH = 'versand@firma.example';
const EINGANG = 'eingang@firma.example';

/** A token of realistic length: an RS256 JWT has over 1,000 characters (acceptance: 1,331). */
const LANG = (n: number) => `eyJhbGciOiJSUzI1NiJ9.${'x'.repeat(1300)}.sig-${n}`;
const KURZ = (n: number) => `kurzer-zugriffstoken-${n}-abcdef`;
let tokenForm: (n: number) => string = KURZ;
let tokenNr = 0;
const ausgegeben: string[] = [];
const logZeilen: string[] = [];

let vertrauen: { zurueck: () => void };
beforeAll(() => {
  vertrauen = vertraueTestZertifikat();
});
afterAll(() => vertrauen.zurueck());

const SMTP_KEYS = Object.keys(process.env).filter((k) => k.startsWith('SMTP_'));
const gesichert = Object.fromEntries(
  [...SMTP_KEYS, 'APP_SECRET_IMAP_CLIENT'].map((k) => [k, process.env[k]])
);
let server: MailTestServer | undefined;

function fetchStub() {
  const fetchMock = vi.fn(() => {
    const t = tokenForm(++tokenNr);
    ausgegeben.push(t);
    return Promise.resolve(
      response({
        status: 200,
        body: JSON.stringify({ access_token: t, token_type: 'Bearer', expires_in: 3600 }),
        contentType: 'application/json',
      })
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function smtpEnv(port: number, over: Record<string, string> = {}) {
  for (const k of Object.keys(process.env)) if (k.startsWith('SMTP_')) delete process.env[k];
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(port),
    SMTP_SECURE: 'true',
    SMTP_USER: POSTFACH,
    SMTP_OAUTH2_TOKEN_URL: TOKEN_URL,
    SMTP_OAUTH2_CLIENT_ID: 'morfira-versand',
    SMTP_OAUTH2_CLIENT_SECRET: SMTP_GEHEIMNIS,
    ...over,
  });
  resetEmailTransport();
}

const imapConfig = (port: number, over: Record<string, unknown> = {}) => ({
  host: '127.0.0.1',
  port,
  ssl: true,
  username: EINGANG,
  auth: {
    kind: 'oauth2_client',
    tokenUrl: TOKEN_URL,
    clientIdRef: 'morfira-eingang',
    clientSecretRef: '${secret:env:APP_SECRET_IMAP_CLIENT}',
  },
  ...over,
});

/** The rows that `testIntake` and the poller read. */
function kanal(config: unknown) {
  queryMock.mockImplementation((sql: string) => {
    if (/FROM app\.application_intake WHERE id/.test(sql)) {
      return Promise.resolve({
        rows: [{ app_id: 3, intake_type: 'imap', config, secret_ref: null }],
      });
    }
    if (/FROM app\.application_intake WHERE is_active/.test(sql)) {
      return Promise.resolve({
        rows: [{ id: 7, app_id: 3, intake_type: 'imap', config, secret_ref: null, sync_state: {} }],
      });
    }
    if (/FROM app\.instance_setting/.test(sql)) {
      return Promise.resolve({ rows: [{ value: 'betrieb@example.org' }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => {
  process.env['APP_SECRET_IMAP_CLIENT'] = IMAP_GEHEIMNIS;
  resetOAuth2TokenCache();
  versandGelungen();
  stopIntake();
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
  tokenNr = 0;
  tokenForm = KURZ;
  ausgegeben.length = 0;
  logZeilen.length = 0;
  for (const m of ['info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(logger, m).mockImplementation(((...args: unknown[]) => {
      logZeilen.push(
        JSON.stringify(args, (_k, v: unknown) =>
          v instanceof Error ? { ...v, message: v.message, stack: v.stack } : v
        )
      );
    }) as never);
  }
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    logZeilen.push(
      args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))).join(' ')
    );
  });
});
afterEach(async () => {
  for (const [k, v] of Object.entries(gesichert)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const k of Object.keys(process.env))
    if (k.startsWith('SMTP_') && !(k in gesichert)) delete process.env[k];
  resetEmailTransport();
  stopIntake();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await server?.close();
  server = undefined;
});

/** Every token and every secret (raw, Base64, as the whole login line) is absent from all texts. */
function nichtsVerraten(...texte: unknown[]) {
  const alles = [
    ...logZeilen,
    ...texte.map((t) =>
      typeof t === 'string'
        ? t
        : JSON.stringify(t, (_k, v: unknown) =>
            v instanceof Error
              ? {
                  ...v,
                  message: v.message,
                  stack: v.stack,
                  cause: (v as { cause?: unknown }).cause,
                }
              : v
          )
    ),
    JSON.stringify(versandStoerung()),
  ].join('\n');
  for (const geheim of [SMTP_GEHEIMNIS, IMAP_GEHEIMNIS, ...ausgegeben]) {
    expect(alles).not.toContain(geheim);
    expect(alles).not.toContain(Buffer.from(geheim).toString('base64').slice(0, 24));
  }
  for (const user of [POSTFACH, EINGANG]) {
    for (const t of ausgegeben) {
      const zeile = Buffer.from(`user=${user}\x01auth=Bearer ${t}\x01\x01`).toString('base64');
      expect(alles).not.toContain(zeile.slice(0, 40));
    }
  }
}

const mail = { to: 'kunde@example.org', subject: 'Hallo', body: 'Text' };

// ── 1–3: SMTP protocol ──────────────────────────────────────────────────────────────────────

describe('SMTP: Form und Einordnung der Anmeldung', () => {
  it('ein langer Token geht zweizeilig — der Server mit Zeilengrenze nimmt ihn an (Dovecot: 500 Line too long)', async () => {
    tokenForm = LANG;
    server = await startSmtpServer(() => true, { maxLine: 512 });
    fetchStub();
    smtpEnv(server.port);
    await sendEmail(mail);
    expect(server.logins.map((l) => [l.form, l.accepted])).toEqual([['zweizeilig', true]]);
    // The `AUTH` command line stayed below the limit; the token came in the following line.
    const auth = server.received.filter((l) => /^AUTH /i.test(l));
    expect(auth).toEqual(['AUTH XOAUTH2']);
    expect(server.messages).toHaveLength(1);
  });

  it('lehnt ein Server die einzeilige Form mit Syntaxfehler ab, wird einmal zweizeilig versucht', async () => {
    server = await startSmtpServer(() => true, { syntaxErrorOnInitialResponse: true });
    const fetchMock = fetchStub();
    smtpEnv(server.port);
    await sendEmail(mail);
    expect(server.logins.map((l) => [l.form, l.accepted])).toEqual([['zweizeilig', true]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('Microsoft-Form: Ablehnung als direktes 535 5.7.3 ist eine Anmelde-Ablehnung', async () => {
    tokenForm = LANG;
    server = await startSmtpServer(() => false, { reject: 'direct' });
    fetchStub();
    smtpEnv(server.port);
    const err = await sendEmail(mail).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailLoginRejectedError);
    expect(mailStage(err)).toBe('login');
    expect((err as Error).message).toContain('535 5.7.3 Authentication unsuccessful');
  });

  it('ein Syntax-/Protokollfehler kostet keinen Token: eigene Stufe, der Token im Speicher bleibt', async () => {
    tokenForm = LANG;
    // The server does not understand `AUTH XOAUTH2` (501): a syntax error, not a rejection.
    server = await startSmtpServer(() => true, { authSyntaxError: true });
    const fetchMock = fetchStub();
    smtpEnv(server.port);
    const e1 = await sendEmail(mail).catch((e: unknown) => e);
    const e2 = await sendEmail(mail).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(MailProtocolError);
    expect(e2).toBeInstanceOf(MailProtocolError);
    expect(mailStage(e1)).toBe('protocol');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(versandStoerung()).toMatchObject({ stage: 'protocol' });
    nichtsVerraten(e1, e2);
  });

  it('schließt der Server nach der Fehler-Antwort die Verbindung, gewinnt die gelesene Ablehnung — einmal frisch neu', async () => {
    let erlaubt = KURZ(1);
    server = await startSmtpServer((l) => l.secret === erlaubt, { closeAfterChallenge: true });
    const fetchMock = fetchStub();
    smtpEnv(server.port);
    await sendEmail(mail); // T1 from the fetch, accepted
    erlaubt = KURZ(2); // T1 revoked
    await sendEmail(mail); // T1 from the store ⇒ rejected, connection closed ⇒ fresh once
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(server.logins.map((l) => [l.secret, l.accepted])).toEqual([
      [KURZ(1), true],
      [KURZ(1), false],
      [KURZ(2), true],
    ]);
    expect(server.messages).toHaveLength(2);

    erlaubt = 'niemand';
    const err = await sendEmail({ ...mail, freshToken: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailLoginRejectedError);
    expect(mailStage(err)).toBe('login');
    expect((err as InstanceType<typeof MailLoginRejectedError>).server).toMatchObject({
      status: '401',
    });
    expect(versandStoerung()).toMatchObject({ stage: 'login' });
  });
});

// ── 4/5: Erasure through the entry points ───────────────────────────────────────────────────

describe('kein Token, kein Geheimnis in einer Meldung — über jeden Eingang', () => {
  const app = createApp();
  const adminToken = signToken({
    userId: 1,
    username: 'pruefer',
    displayName: 'Prüfer',
    domain: 'morfira',
    roles: ['admin'],
    isAdmin: true,
    isSuperAdmin: true,
  } as never);

  for (const echo of ['token', 'b64'] as const) {
    for (const reject of ['challenge', 'direct'] as const) {
      it(`SMTP, Server wiederholt ${echo === 'token' ? 'den Token' : 'die kodierte Anmeldung'} (${reject}): Schritt, Test-Mail, Störung, Log`, async () => {
        tokenForm = echo === 'b64' ? KURZ : LANG;
        server = await startSmtpServer(() => false, { echo, reject });
        fetchStub();
        smtpEnv(server.port);
        kanal({});
        // Entry point 1: send_email of an action
        const schritt = await getStepHandler('send_email')!(
          { type: 'send_email', to: 'a@example.org', subject: 'S', body: 'x' } as never,
          {
            context: { app: {}, sys: {}, user: {}, page: {}, params: {}, vars: {} },
            vars: {},
            isAdmin: false,
            dryRun: false,
            signal: new AbortController().signal,
            artifacts: [],
            events: [],
            notifications: [],
            invokeStack: [1],
          } as never
        ).catch((e: unknown) => e);
        expect(schritt).toBeInstanceOf(Error);
        // Entry point 2: the test mail in operation
        const res = await request(app)
          .post('/api/admin/operations/test-mail')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ ok: false, stage: 'login' });
        expect(server.logins.length).toBeGreaterThan(0);
        nichtsVerraten(schritt, res.body);
      });
    }
  }

  it('IMAP, „Testen“ und Poller (`last_error`): BAD mit wiederholter Anmeldezeile ist ein Protokollfehler, getilgt', async () => {
    const imap = await startImapServer(() => true, { bad: true });
    try {
      fetchStub();
      kanal(imapConfig(imap.port));
      const r = await testIntake(7);
      expect(r).toMatchObject({ ok: false, stage: 'protocol' });
      expect(JSON.stringify(r)).toContain('Invalid SASL argument');

      await intakeTick();
      await vi.waitFor(() => {
        expect(
          queryMock.mock.calls.some(([sql]) =>
            /SET last_polled_at = NOW\(\), last_error/.test(String(sql))
          )
        ).toBe(true);
      });
      const lastError = queryMock.mock.calls
        .filter(([sql]) => /SET last_polled_at = NOW\(\), last_error/.test(String(sql)))
        .map(([, params]) => (params as unknown[])[0]);
      expect(String(lastError[0])).toContain('IMAP sign-in not possible');
      nichtsVerraten(r, lastError);
    } finally {
      await imap.close();
    }
  });

  it('IMAP, Server wiederholt den Token im NO (Microsoft-Form): „Testen“ und Poller getilgt', async () => {
    tokenForm = LANG;
    const imap = await startImapServer(() => false, { reject: 'direct', echo: 'token' });
    try {
      fetchStub();
      kanal(imapConfig(imap.port));
      const r = await testIntake(7);
      expect(r).toMatchObject({ ok: false, stage: 'login' });
      expect(JSON.stringify(r)).toContain('***');
      await intakeTick();
      await vi.waitFor(() => {
        expect(
          queryMock.mock.calls.some(([sql]) =>
            /SET last_polled_at = NOW\(\), last_error/.test(String(sql))
          )
        ).toBe(true);
      });
      const lastError = queryMock.mock.calls
        .filter(([sql]) => /SET last_polled_at = NOW\(\), last_error/.test(String(sql)))
        .map(([, params]) => (params as unknown[])[0]);
      nichtsVerraten(r, lastError);
    } finally {
      await imap.close();
    }
  });
});

describe('bereinigeFehler', () => {
  it('tilgt in Meldung, Antwort, verschachtelten Objekten und der Ursachenkette, ohne zu werfen', () => {
    const t = LANG(9);
    const formen = geheimnisFormen(
      t,
      `user=${POSTFACH}\x01auth=Bearer ${t}\x01\x01`,
      'geheim-1234'
    );
    const b64 = Buffer.from(`user=${POSTFACH}\x01auth=Bearer ${t}\x01\x01`).toString('base64');
    const ursache = new Error(`inner ${t}`);
    const err = Object.assign(new Error(`outer ${b64}`, { cause: ursache }), {
      response: `535 ${t}`,
      server: { text: `x geheim-1234 y` },
    });
    const sauber = bereinigeFehler(err, formen) as typeof err;
    const text = JSON.stringify({
      m: sauber.message,
      r: sauber.response,
      s: sauber.server,
      c: (sauber.cause as Error).message,
      st: sauber.stack,
    });
    expect(text).not.toContain(t.slice(0, 40));
    expect(text).not.toContain(b64.slice(0, 40));
    expect(text).not.toContain('geheim-1234');
  });

  it('eine nicht zuweisbare Meldung (DOMException) ergibt einen bereinigten Ersatz, keinen Wurf', () => {
    const t = LANG(8);
    const dom = new DOMException(`abort ${t}`, 'AbortError');
    const sauber = bereinigeFehler(dom, geheimnisFormen(t)) as Error;
    expect(sauber.message).not.toContain(t.slice(0, 40));
    expect(sauber.name).toBe('AbortError');
  });
});

// ── 6/7: Transport ────────────────────────────────────────────────────────────────────────

describe('Transport: nie ohne Anmeldung, nie unverschlüsselt', () => {
  it('SMTP ohne AUTH am Server: keine Mail geht hinaus, kein Erfolg (Stufe protocol)', async () => {
    server = await startSmtpServer(() => true, { auth: null });
    fetchStub();
    smtpEnv(server.port);
    const err = await sendEmail(mail).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailProtocolError);
    expect(server.messages).toHaveLength(0);
    expect(server.received.some((l) => /^MAIL FROM/i.test(l))).toBe(false);
  });

  it('SMTP ohne TLS und ohne STARTTLS: der Server sieht keine Anmeldezeile', async () => {
    server = await startSmtpServer(() => true, { tls: 'none' });
    fetchStub();
    smtpEnv(server.port, { SMTP_SECURE: 'false' });
    const err = await sendEmail(mail).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailProtocolError);
    expect((err as Error).message).toMatch(/TLS is required/);
    expect(server.received.some((l) => /^AUTH/i.test(l))).toBe(false);
    expect(server.logins).toHaveLength(0);
    expect(server.messages).toHaveLength(0);
  });

  it('SMTP mit STARTTLS: angemeldet wird erst verschlüsselt', async () => {
    server = await startSmtpServer(() => true, { tls: 'starttls' });
    fetchStub();
    smtpEnv(server.port, { SMTP_SECURE: 'false' });
    await sendEmail(mail);
    expect(server.logins.map((l) => [l.mechanism, l.secure])).toEqual([['XOAUTH2', true]]);
  });

  it('SMTP mit Passwort bleibt, wie es war — auch ohne TLS', async () => {
    server = await startSmtpServer((l) => l.secret === 'pw', { tls: 'none' });
    const fetchMock = fetchStub();
    for (const k of Object.keys(process.env)) if (k.startsWith('SMTP_')) delete process.env[k];
    Object.assign(process.env, {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(server.port),
      SMTP_USER: 'alt@example',
      SMTP_PASS: 'pw',
    });
    resetEmailTransport();
    await sendEmail(mail);
    expect(server.logins.map((l) => [l.mechanism, l.secure])).toEqual([['PLAIN', false]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('IMAP ohne TLS und ohne STARTTLS: der Server sieht keine Anmeldezeile', async () => {
    const imap = await startImapServer(() => true, { tls: 'none' });
    try {
      fetchStub();
      kanal(imapConfig(imap.port, { ssl: false }));
      const r = await testIntake(7);
      expect(r).toMatchObject({ ok: false, stage: 'protocol' });
      expect(JSON.stringify(r)).toContain('TLS is required');
      expect(imap.received.some((l) => /AUTHENTICATE/i.test(l))).toBe(false);
      expect(imap.logins).toHaveLength(0);
    } finally {
      await imap.close();
    }
  });

  it('IMAP mit STARTTLS: angemeldet wird erst verschlüsselt', async () => {
    const imap = await startImapServer(() => true, { tls: 'starttls' });
    try {
      fetchStub();
      kanal(imapConfig(imap.port, { ssl: false }));
      expect(await testIntake(7)).toEqual({ ok: true });
      expect(imap.logins.map((l) => [l.mechanism, l.secure])).toEqual([['XOAUTH2', true]]);
    } finally {
      await imap.close();
    }
  });
});

// ── Final round: certificate, reachability, own sentences only structured ────────────────────

const { bewerteAlarmEmpfaenger } = await import('../services/betriebs-check/bewertungen.js');
const { createServer: netzServer } = await import('node:net');

/** A port on which nobody listens. */
async function freierPort(): Promise<number> {
  const s = netzServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  const port = (s.address() as { port: number }).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/** For the duration of `f` the test certificate is not trusted (unknown CA). */
async function ohneVertrauen<T>(f: () => Promise<T>): Promise<T> {
  vertrauen.zurueck();
  try {
    return await f();
  } finally {
    vertrauen = vertraueTestZertifikat();
  }
}

function passwortEnv(port: number, over: Record<string, string> = {}) {
  for (const k of Object.keys(process.env)) if (k.startsWith('SMTP_')) delete process.env[k];
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(port),
    SMTP_USER: 'alt@example',
    SMTP_PASS: 'pw',
    ...over,
  });
  resetEmailTransport();
}

describe('Zertifikat nicht vertraut: eigener Fall, jede Anmeldeart, vor der Anmeldung', () => {
  const faelle = [
    { name: 'SMTP OAuth2, direktes TLS (465)', tls: 'implicit', env: () => ({}), oauth: true },
    {
      name: 'SMTP OAuth2, STARTTLS (587)',
      tls: 'starttls',
      env: () => ({ SMTP_SECURE: 'false' }),
      oauth: true,
    },
    {
      name: 'SMTP Passwort, direktes TLS (465)',
      tls: 'implicit',
      env: () => ({ SMTP_SECURE: 'true' }),
      oauth: false,
    },
  ] as const;
  for (const f of faelle) {
    it(`${f.name}: Stufe connection/certificate, kein AUTH beim Server, Störung vermerkt`, async () => {
      server = await startSmtpServer(() => true, { tls: f.tls });
      const fetchMock = fetchStub();
      if (f.oauth) smtpEnv(server.port, f.env());
      else passwortEnv(server.port, f.env());
      const err = await ohneVertrauen(() => sendEmail(mail).catch((e: unknown) => e));
      expect(mailStage(err)).toBe('connection');
      expect(err).toMatchObject({ art: 'certificate' });
      expect((err as { detail?: string }).detail).toMatch(/certificate|verify/i);
      expect(server.received.some((l) => /^AUTH/i.test(l))).toBe(false);
      expect(server.messages).toHaveLength(0);
      expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(1); // no second fetch, no retry
      const s = versandStoerung();
      expect(s).toMatchObject({ stage: 'connection', art: 'certificate' });
      expect(
        bewerteAlarmEmpfaenger({
          email: 'b@example.org',
          smtp: true,
          test: { email: 'b@example.org', at: '2026-01-01T00:00:00.000Z' },
          stoerung: s,
        }).grund
      ).toBe('zertifikatNichtVertraut');
    });
  }

  for (const f of [
    { name: 'IMAP OAuth2, direktes TLS (993)', tls: 'implicit', ssl: true, oauth: true },
    { name: 'IMAP OAuth2, STARTTLS (143)', tls: 'starttls', ssl: false, oauth: true },
    { name: 'IMAP Passwort, direktes TLS (993)', tls: 'implicit', ssl: true, oauth: false },
  ] as const) {
    it(`${f.name}: „Testen“ sagt connection/certificate, nicht „kein STARTTLS“`, async () => {
      const imap = await startImapServer(() => true, { tls: f.tls, oauth: f.oauth });
      try {
        fetchStub();
        process.env['APP_SECRET_IMAP_PW'] = 'pw';
        kanal(
          f.oauth
            ? imapConfig(imap.port, { ssl: f.ssl })
            : { host: '127.0.0.1', port: imap.port, ssl: f.ssl, username: 'u' }
        );
        if (!f.oauth) {
          queryMock.mockImplementation((sql: string) =>
            Promise.resolve(
              /FROM app\.application_intake WHERE id/.test(sql)
                ? {
                    rows: [
                      {
                        app_id: 3,
                        intake_type: 'imap',
                        config: { host: '127.0.0.1', port: imap.port, ssl: f.ssl, username: 'u' },
                        secret_ref: 'env:APP_SECRET_IMAP_PW',
                      },
                    ],
                  }
                : { rows: [], rowCount: 0 }
            )
          );
        }
        const r = await ohneVertrauen(() => testIntake(7));
        expect(r).toMatchObject({ ok: false, stage: 'connection', art: 'certificate' });
        expect((r as { detail?: string }).detail).toMatch(/certificate|verify/i);
        expect(imap.received.some((l) => /AUTHENTICATE|LOGIN/i.test(l))).toBe(false);
      } finally {
        delete process.env['APP_SECRET_IMAP_PW'];
        await imap.close();
      }
    });
  }
});

describe('Server nicht erreichbar: eigene Stufe, als Störung vermerkt', () => {
  it('SMTP mit Passwort und mit OAuth2', async () => {
    fetchStub();
    for (const env of [passwortEnv, smtpEnv]) {
      versandGelungen();
      env(await freierPort());
      const err = await sendEmail(mail).catch((e: unknown) => e);
      expect(mailStage(err)).toBe('connection');
      expect(err).toMatchObject({ art: 'unreachable' });
      expect(versandStoerung()).toMatchObject({ stage: 'connection', art: 'unreachable' });
      expect(versandStoerung()?.detail).toMatch(/ECONNREFUSED/);
    }
  });

  it('IMAP „Testen“', async () => {
    fetchStub();
    kanal(imapConfig(await freierPort()));
    expect(await testIntake(7)).toMatchObject({
      ok: false,
      stage: 'connection',
      art: 'unreachable',
    });
  });
});

describe('eigene Sätze nur strukturiert — im Server-Feld steht nur, was der Server sagte', () => {
  const app = createApp();
  const adminToken = signToken({
    userId: 1,
    username: 'pruefer',
    displayName: 'Prüfer',
    domain: 'morfira',
    roles: ['admin'],
    isAdmin: true,
    isSuperAdmin: true,
  } as never);

  it('Test-Mail ohne TLS: Art `no_tls`, Server-Feld = Antwort auf STARTTLS', async () => {
    server = await startSmtpServer(() => true, { tls: 'none' });
    fetchStub();
    smtpEnv(server.port, { SMTP_SECURE: 'false' });
    kanal({});
    const res = await request(app)
      .post('/api/admin/operations/test-mail')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.body.data).toMatchObject({ ok: false, stage: 'protocol', art: 'no_tls' });
    expect(res.body.data.server).toEqual({ text: '502 5.5.2 Command not implemented' });
    expect(JSON.stringify(res.body.data.server)).not.toMatch(/TLS is required/);
  });

  it('Test-Mail, Server ohne XOAUTH2: Art `no_oauth_mechanism` mit den angebotenen Verfahren', async () => {
    server = await startSmtpServer(() => true, { auth: 'PLAIN LOGIN' });
    fetchStub();
    smtpEnv(server.port);
    kanal({});
    const res = await request(app)
      .post('/api/admin/operations/test-mail')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.body.data).toMatchObject({
      stage: 'protocol',
      art: 'no_oauth_mechanism',
      angeboten: 'PLAIN LOGIN',
      server: {},
    });
  });

  it('IMAP ohne TLS: Art `no_tls`, kein eigener Satz im Server-Feld', async () => {
    const imap = await startImapServer(() => true, { tls: 'none' });
    try {
      fetchStub();
      kanal(imapConfig(imap.port, { ssl: false }));
      const r = await testIntake(7);
      expect(r).toMatchObject({ ok: false, stage: 'protocol', art: 'no_tls', server: {} });
    } finally {
      await imap.close();
    }
  });
});
