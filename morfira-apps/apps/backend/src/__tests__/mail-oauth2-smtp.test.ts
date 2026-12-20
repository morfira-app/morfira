import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Mail sending via SMTP with OAuth2 client credentials (ADR 0438).
 *
 * Checked with the **real** library (`nodemailer`) against a small in-process SMTP server that really
 * accepts and decodes `AUTH XOAUTH2` (`helpers/mail-test-server.ts`); the token address is a stubbed
 * `fetch`. In addition the paths that use sending (`send_email` of both engines, operations alerts,
 * test mail), the rating in the operations check and the rules for the secret.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const email = await import('../services/email.js');
const { sendEmail, resetEmailTransport, mailStage } = email;
const { versandStoerung, versandGelungen, smtpKonfigBefund } =
  await import('../services/smtp-konfig.js');
const { readSmtpEnv } = await import('../config.js');
const { resetOAuth2TokenCache } = await import('../services/http-connectors/oauth2-client.js');
const { OAuth2TokenError } = await import('../services/http-connectors/oauth2-error.js');
const { MailLoginRejectedError } = await import('../services/mail-oauth2.js');
const { isEnvSecretAllowed } = await import('../services/secrets/providers/env.js');
const { resolveSecretRefs } = await import('../services/secrets/index.js');
const { bewerteAlarmEmpfaenger } = await import('../services/betriebs-check/bewertungen.js');
const { raiseOpsAlert } = await import('../services/ops/alerts.js');
await import('../services/actions/steps-io.js');
await import('../services/workflows/steps.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { logger } = await import('../logger.js');
const { response } = await import('./helpers/http-response.js');
const { startSmtpServer, XOAUTH2_FEHLER } = await import('./helpers/mail-test-server.js');
const { vertraueTestZertifikat } = await import('./helpers/test-tls.js');

// With OAuth2 a token only goes out encrypted: the test servers speak TLS, and their certificate
// (generated in memory) is trusted for the duration of the file.
let vertrauen: { zurueck: () => void };
beforeAll(() => {
  vertrauen = vertraueTestZertifikat();
});
afterAll(() => vertrauen.zurueck());
type MailTestServer = Awaited<ReturnType<typeof startSmtpServer>>;

const TOKEN_URL = 'https://93.184.216.36/tenant/oauth2/v2.0/token';
const GEHEIMNIS = 'smtp-client-geheimnis-456';
const POSTFACH = 'versand@firma.example';

const SMTP_KEYS = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
  'SMTP_OAUTH2_TOKEN_URL',
  'SMTP_OAUTH2_CLIENT_ID',
  'SMTP_OAUTH2_CLIENT_SECRET',
  'SMTP_OAUTH2_SCOPE',
  'SMTP_OAUTH2_CLIENT_AUTH',
  'SECRET_ENV_ALLOW',
];
const gesichert = Object.fromEntries(SMTP_KEYS.map((k) => [k, process.env[k]]));

let server: MailTestServer | undefined;
let tokenNr = 0;
/** A token of realistic shape (tokens are long; nobody sensibly erases two characters). */
const T = (n: number) => `zugriffstoken-T${n}-0123456789abcdef`;
let tokenBodies: string[] = [];
let tokenAntwort: () => Response;
const logZeilen: string[] = [];

function setzeEnv(werte: Record<string, string>) {
  for (const k of SMTP_KEYS) delete process.env[k];
  Object.assign(process.env, werte);
  resetEmailTransport();
}

function oauthEnv(port: number, over: Record<string, string> = {}) {
  setzeEnv({
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(port),
    SMTP_SECURE: 'true',
    SMTP_USER: POSTFACH,
    SMTP_OAUTH2_TOKEN_URL: TOKEN_URL,
    SMTP_OAUTH2_CLIENT_ID: 'morfira-versand',
    SMTP_OAUTH2_CLIENT_SECRET: GEHEIMNIS,
    SMTP_OAUTH2_SCOPE: 'https://outlook.office365.com/.default',
    ...over,
  });
}

function fetchStub() {
  const fetchMock = vi.fn(
    (url: string, init?: { body?: unknown; headers?: Record<string, string> }) => {
      if (String(url) === TOKEN_URL) {
        tokenBodies.push(String(init?.body ?? ''));
        return Promise.resolve(tokenAntwort());
      }
      return Promise.reject(new Error(`unexpected fetch ${String(url)}`));
    }
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const mail = { to: 'kunde@example.org', subject: 'Hallo', body: 'Text' };

beforeEach(() => {
  resetOAuth2TokenCache();
  versandGelungen();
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
      logZeilen.push(
        JSON.stringify(args, (_k, v: unknown) => (v instanceof Error ? v.message : v))
      );
    }) as never);
  }
});
afterEach(async () => {
  for (const k of SMTP_KEYS) {
    if (gesichert[k] === undefined) delete process.env[k];
    else process.env[k] = gesichert[k];
  }
  resetEmailTransport();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await server?.close();
  server = undefined;
});

function nichtsVerraten(...texte: string[]) {
  const alles = [...logZeilen, ...texte].join('\n');
  expect(alles).not.toContain(GEHEIMNIS);
  for (let i = 1; i <= tokenNr; i++) {
    expect(alles).not.toContain(T(i));
    expect(alles).not.toContain(Buffer.from(T(i)).toString('base64').slice(0, 20));
  }
}

// ── Environment ─────────────────────────────────────────────────────────────────────────────

describe('Konfiguration aus der Umgebung', () => {
  it('ohne die neuen Angaben bleibt alles wie bisher (Port 587, leere Werte zählen nicht)', () => {
    expect(readSmtpEnv({ SMTP_HOST: 'mail.example' })).toEqual({
      host: 'mail.example',
      port: 587,
      secure: false,
    });
    // Compose passes unset values through as '': '' for the port becomes 0 (nodemailer chooses itself).
    expect(
      readSmtpEnv({ SMTP_HOST: 'h', SMTP_PORT: '', SMTP_FROM: '', SMTP_OAUTH2_TOKEN_URL: '' })
    ).toEqual({ host: 'h', port: 0, secure: false });
  });

  it('meldet eine unvollständige OAuth2-Konfiguration mit Variablennamen, nie mit Werten', () => {
    setzeEnv({ SMTP_HOST: 'h', SMTP_OAUTH2_TOKEN_URL: TOKEN_URL });
    expect(smtpKonfigBefund()).toBe(
      'SMTP OAuth2 — missing: SMTP_USER, SMTP_OAUTH2_CLIENT_ID, SMTP_OAUTH2_CLIENT_SECRET'
    );
    oauthEnv(25, { SMTP_OAUTH2_CLIENT_AUTH: 'private_key_jwt' });
    expect(smtpKonfigBefund()).toMatch(/SMTP_OAUTH2_CLIENT_AUTH must be/);
    oauthEnv(25);
    expect(smtpKonfigBefund()).toBeNull();
    setzeEnv({ SMTP_HOST: 'h', SMTP_USER: 'u' });
    expect(smtpKonfigBefund()).toBeNull();
  });

  it('das Client-Geheimnis ist kein Verweis des Produkts — keine App-Konfiguration kann es lesen', async () => {
    oauthEnv(25, { SECRET_ENV_ALLOW: 'SMTP_OAUTH2_CLIENT_SECRET' });
    expect(isEnvSecretAllowed('SMTP_OAUTH2_CLIENT_SECRET')).toBe(false);
    await expect(resolveSecretRefs('${secret:env:SMTP_OAUTH2_CLIENT_SECRET}')).rejects.toThrow(
      /not released/
    );
  });
});

// ── Behavior against a real SMTP ───────────────────────────────────────────────────────────

describe('SMTP-Versand mit echter Bibliothek', () => {
  it('ohne OAuth2-Angaben: Anmeldung mit Passwort wie bisher, kein Token-Abruf', async () => {
    server = await startSmtpServer((l) => l.user === 'alt@example' && l.secret === 'pw-alt', {
      tls: 'none',
    });
    const fetchMock = fetchStub();
    setzeEnv({
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(server.port),
      SMTP_USER: 'alt@example',
      SMTP_PASS: 'pw-alt',
    });
    const r = await sendEmail(mail);
    expect(r.messageId).toMatch(/@/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(server.logins).toEqual([
      { mechanism: 'PLAIN', user: 'alt@example', secret: 'pw-alt', accepted: true, secure: false },
    ]);
    expect(server.messages).toHaveLength(1);
  });

  it('der geholte Token meldet SMTP_USER per XOAUTH2 an; das Geheimnis geht nur an die Token-Adresse', async () => {
    server = await startSmtpServer((l) => l.user === POSTFACH && l.secret === T(1));
    fetchStub();
    oauthEnv(server.port);
    const r = await sendEmail(mail);
    expect(r.messageId).toMatch(/@/);
    expect(server.logins).toEqual([
      {
        mechanism: 'XOAUTH2',
        user: POSTFACH,
        secret: T(1),
        accepted: true,
        secure: true,
        // A short token fits in the 512-character line, so it is single-line (RFC 4954).
        form: 'einzeilig',
      },
    ]);
    expect(server.messages).toHaveLength(1);
    expect(server.messages[0]).toContain(`From: ${POSTFACH}`);
    const form = new URLSearchParams(tokenBodies[0]);
    expect(form.get('client_id')).toBe('morfira-versand');
    expect(form.get('client_secret')).toBe(GEHEIMNIS);
    expect(form.get('scope')).toBe('https://outlook.office365.com/.default');
    expect(server.received.join('')).not.toContain(GEHEIMNIS);
    nichtsVerraten();
  });

  it('client_secret_basic: Kennung und Geheimnis in der Basic-Kopfzeile, nicht im Körper', async () => {
    server = await startSmtpServer(() => true);
    const fetchMock = fetchStub();
    oauthEnv(server.port, { SMTP_OAUTH2_CLIENT_AUTH: 'client_secret_basic' });
    await sendEmail(mail);
    const init = fetchMock.mock.calls[0]![1] as { headers: Record<string, string> };
    expect(init.headers['Authorization']).toMatch(/^Basic /);
    expect(tokenBodies[0]).not.toContain(GEHEIMNIS);
  });

  it('jede Mail nimmt den geltenden Token — ein Abruf für mehrere Mails, Erneuerung nach Ablauf', async () => {
    server = await startSmtpServer(() => true);
    tokenAntwort = () =>
      response({
        status: 200,
        body: JSON.stringify({ access_token: T(++tokenNr), expires_in: 120 }),
        contentType: 'application/json',
      });
    const fetchMock = fetchStub();
    oauthEnv(server.port);
    await sendEmail(mail);
    await sendEmail(mail);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const echt = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => echt() + 61_000);
    await sendEmail(mail);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(server.logins.map((l) => l.secret)).toEqual([T(1), T(1), T(2)]);
    expect(server.messages).toHaveLength(3);
  });

  it('lehnt der Server einen Token aus dem Speicher ab: verworfen, genau einmal mit frischem neu', async () => {
    let erlaubt = T(1);
    server = await startSmtpServer((l) => l.secret === erlaubt);
    const fetchMock = fetchStub();
    oauthEnv(server.port);
    await sendEmail(mail);
    erlaubt = T(2);
    await sendEmail(mail);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(server.logins.map((l) => [l.secret, l.accepted])).toEqual([
      [T(1), true],
      [T(1), false],
      [T(2), true],
    ]);
    expect(server.messages).toHaveLength(2);
    expect(versandStoerung()).toBeNull();
  });

  it('dauerhafte Ablehnung: keine Schleife, kein Token-Abruf je Versuch; die Server-Antwort ist lesbar', async () => {
    server = await startSmtpServer(() => false);
    const fetchMock = fetchStub();
    oauthEnv(server.port);
    const e1 = await sendEmail(mail).catch((e: unknown) => e);
    const e2 = await sendEmail(mail).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(MailLoginRejectedError);
    expect(e2).toBeInstanceOf(MailLoginRejectedError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(server.logins).toHaveLength(2);
    expect(server.messages).toHaveLength(0);
    const err = e1 as InstanceType<typeof MailLoginRejectedError>;
    expect(mailStage(err)).toBe('login');
    expect(err.server).toMatchObject({
      text: '535 5.7.3 Authentication unsuccessful',
      status: XOAUTH2_FEHLER.status,
      scope: XOAUTH2_FEHLER.scope,
    });
    expect(err.message).toContain('SMTP login rejected by 127.0.0.1');
    expect(versandStoerung()).toMatchObject({ stage: 'login' });
    nichtsVerraten(err.message, (e2 as Error).message);
  });

  it('scheitert der Token-Abruf, sagt die Meldung das — der Mail-Server wird nie gefragt', async () => {
    server = await startSmtpServer(() => true);
    tokenAntwort = () =>
      response({
        status: 400,
        body: JSON.stringify({ error: 'invalid_scope', error_description: 'AADSTS70011' }),
        contentType: 'application/json',
      });
    fetchStub();
    oauthEnv(server.port);
    const err = await sendEmail(mail).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OAuth2TokenError);
    expect(mailStage(err)).toBe('token');
    expect((err as Error).message).toMatch(/^send_email: SMTP OAuth2 — OAuth2 token request to /);
    expect((err as InstanceType<typeof OAuth2TokenError>).info).toMatchObject({
      grund: 'rejected',
      error: 'invalid_scope',
    });
    expect(server.connections).toBe(0);
    expect(versandStoerung()).toMatchObject({ stage: 'token' });
    nichtsVerraten((err as Error).message);
  });

  it('ein fehlendes Geheimnis sendet nichts — weder an die Token-Adresse noch an den Mail-Server', async () => {
    server = await startSmtpServer(() => true);
    const fetchMock = fetchStub();
    oauthEnv(server.port);
    delete process.env['SMTP_OAUTH2_CLIENT_SECRET'];
    const err = await sendEmail(mail).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OAuth2TokenError);
    expect((err as InstanceType<typeof OAuth2TokenError>).info).toMatchObject({
      grund: 'missing_setting',
      ref: 'SMTP_OAUTH2_CLIENT_SECRET',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(server.connections).toBe(0);
  });

  it('die Test-Mail holt frisch; ein späterer gelungener Versand löscht die Störung', async () => {
    let erlaubt = T(1);
    server = await startSmtpServer((l) => l.secret === erlaubt);
    const fetchMock = fetchStub();
    oauthEnv(server.port);
    await sendEmail(mail);
    erlaubt = 'nichts';
    await sendEmail({ ...mail, freshToken: true }).catch(() => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(versandStoerung()).toMatchObject({ stage: 'login' });
    erlaubt = T(3);
    await sendEmail({ ...mail, freshToken: true });
    expect(versandStoerung()).toBeNull();
  });
});

// ── All sending paths ─────────────────────────────────────────────────────────────────────

describe('alle Versandwege können OAuth2', () => {
  it('send_email in Aktion und Workflow, Betriebsalarm', async () => {
    server = await startSmtpServer((l) => l.secret === T(1));
    const fetchMock = fetchStub();
    oauthEnv(server.port);

    const aktion = getStepHandler('send_email')!;
    await aktion(
      { type: 'send_email', to: 'a@example.org', subject: 'Aktion', body: 'x' } as never,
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
    );
    const workflow = getWorkflowStepHandler('send_email')!;
    await workflow(
      { id: 's', type: 'send_email', to: 'w@example.org', subject: 'Workflow', body: 'x' } as never,
      { context: { app: {}, sys: {}, user: {}, vars: {} }, vars: {}, signal: undefined } as never
    );
    const fertig = new Promise<void>((resolve) => {
      raiseOpsAlert({ key: 'test', message: 'Alarm' } as never, {
        getSetting: () => Promise.resolve('betrieb@example.org'),
        send: async (to, subject, body) => {
          await sendEmail({ to, subject, body });
          resolve();
        },
        emit: () => undefined,
      });
    });
    await fertig;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(server.logins.map((l) => [l.mechanism, l.secret])).toEqual([
      ['XOAUTH2', T(1)],
      ['XOAUTH2', T(1)],
      ['XOAUTH2', T(1)],
    ]);
    expect(server.messages.map((m) => /Subject: (.*)/.exec(m)?.[1])).toEqual([
      'Aktion',
      'Workflow',
      'Morfira Betriebs-Alarm: test',
    ]);
  });

  it('Bauform: nodemailer nur in email.ts — kein Versandweg an der Anmeldung vorbei', () => {
    const SRC = fileURLToPath(new URL('..', import.meta.url));
    const dateien = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
          return name === '__tests__' || name === 'node_modules' ? [] : dateien(p);
        }
        return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [p] : [];
      });
    const mit = (re: RegExp) =>
      dateien(SRC)
        .filter((p) => re.test(readFileSync(p, 'utf8')))
        .map((p) => relative(SRC, p).split('\\').join('/'));
    expect(mit(/from 'nodemailer'/)).toEqual(['services/email.ts']);
    expect(mit(/\bcreateTransport\(/)).toEqual(['services/email.ts']);
  });
});

// ── Operations check ──────────────────────────────────────────────────────────────────────

describe('Betriebs-Check: Alarme kommen an?', () => {
  const test = { email: 'betrieb@example.org', at: '2026-11-11T10:00:00.000Z' };
  const basis = { email: 'betrieb@example.org', smtp: true, test };

  it('ohne Störung und Konfigurationsfehler wie bisher', () => {
    expect(bewerteAlarmEmpfaenger(basis)).toEqual({ status: 'ok', grund: 'getestet' });
    expect(bewerteAlarmEmpfaenger({ ...basis, konfig: null, stoerung: null })).toEqual({
      status: 'ok',
      grund: 'getestet',
    });
  });

  it('unvollständige OAuth2-Angaben sind so schlimm wie kein Versand', () => {
    expect(bewerteAlarmEmpfaenger({ ...basis, konfig: 'SMTP OAuth2 — missing: X' })).toEqual({
      status: 'todo',
      grund: 'versandUnvollstaendig',
    });
  });

  it('ein Versand, der nach der Test-Mail am Zugang scheiterte, sagt die Stufe', () => {
    const spaeter = '2026-11-11T11:00:00.000Z';
    expect(bewerteAlarmEmpfaenger({ ...basis, stoerung: { at: spaeter, stage: 'token' } })).toEqual(
      { status: 'todo', grund: 'tokenGescheitert' }
    );
    expect(bewerteAlarmEmpfaenger({ ...basis, stoerung: { at: spaeter, stage: 'login' } })).toEqual(
      { status: 'todo', grund: 'anmeldungAbgelehnt' }
    );
    // Before the successful test mail: superseded.
    const frueher = '2026-11-11T09:00:00.000Z';
    expect(
      bewerteAlarmEmpfaenger({ ...basis, stoerung: { at: frueher, stage: 'token' } }).status
    ).toBe('ok');
  });
});
