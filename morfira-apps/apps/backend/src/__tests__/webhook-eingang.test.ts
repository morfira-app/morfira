import { createHmac } from 'node:crypto';
import net, { type AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0441 — the **real Express path** of an incoming webhook: `createApp()` with the
 * JSON parser including the `verify` callback, the raw parser in the hook router and the route. A
 * fixed byte stream is sent (Supertest sends a string unchanged) so that it shows that the check
 * runs over the **raw** body and not over re-serialized JSON.
 *
 * Shown: correct signature (JSON, form, text, also via a differently written address), wrong,
 * missing, outdated timestamp, one changed byte, unresolvable secret, invalid declaration — each
 * without a run, without an event to workflows, with the same response and the reason only in the
 * log. Handshake (body and query) without a run; an unsigned handshake does not get past the
 * signature check. The secret appears in no response, no log entry and no log line.
 */

const queryMock = vi.fn();
const runActionMock = vi.fn();
const emitMock = vi.fn();
const resolveSecretMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({ runAction: runActionMock }));
vi.mock('../services/workflows/event-bus.js', () => ({ emitWorkflowEvent: emitMock }));
vi.mock('../services/secrets/service.js', () => ({ resolveSecret: resolveSecretMock }));

const { createApp } = await import('../app.js');
const { logger } = await import('../logger.js');
const app = createApp();

const SECRET = 'geheimnis-der-gegenstelle-4711';
const SECRET_REF = '${secret:db:HOOK_SECRET}';

let actionConfig: Record<string, unknown> = {};
let protokoll: Array<{ name: string; payload: Record<string, unknown> }> = [];
const logZeilen: unknown[] = [];

beforeEach(() => {
  actionConfig = {};
  protokoll = [];
  logZeilen.length = 0;
  queryMock.mockReset().mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes('webhook_token_hash')) {
      return { rows: [{ id: 5, app_id: 1, verantwortlich: 'erika', config: actionConfig }] };
    }
    if (sql.includes('INSERT INTO app.application_event')) {
      protokoll.push({
        name: params?.[0] as string,
        payload: JSON.parse(params?.[2] as string) as Record<string, unknown>,
      });
    }
    return { rows: [], rowCount: 0 };
  });
  runActionMock
    .mockReset()
    .mockResolvedValue({ runId: 42, status: 'success', vars: {}, events: [], artifacts: [] });
  emitMock.mockReset();
  resolveSecretMock
    .mockReset()
    .mockImplementation(async (ref: string) => (ref === 'db:HOOK_SECRET' ? SECRET : undefined));
  for (const level of ['info', 'warn', 'error'] as const) {
    vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => {
      logZeilen.push(args);
    }) as never);
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const hmacHex = (secret: string, data: string) =>
  createHmac('sha256', secret).update(data, 'utf8').digest('hex');

const github = {
  method: 'hmac_sha256',
  header: 'X-Hub-Signature-256',
  secretRef: SECRET_REF,
  prefix: 'sha256=',
};

/** Neither did the action run nor did an event go to workflows — and the response reveals nothing. */
function erwarteAblehnung(res: request.Response, reason: string) {
  expect(res.status).toBe(401);
  expect(res.body).toEqual({
    code: 'UNAUTHORIZED',
    message: 'Webhook rejected',
    requestId: expect.any(String),
  });
  expect(runActionMock).not.toHaveBeenCalled();
  expect(emitMock).not.toHaveBeenCalled();
  expect(protokoll).toEqual([
    { name: 'webhook:rejected', payload: { appId: 1, actionId: 5, reason } },
  ]);
}

function erwarteGeheimnisNirgends(res: request.Response) {
  expect(res.text).not.toContain(SECRET);
  expect(JSON.stringify(protokoll)).not.toContain(SECRET);
  expect(JSON.stringify(logZeilen)).not.toContain(SECRET);
}

describe('Signaturprüfung am echten Express-Weg', () => {
  // Deliberately written unusually: whitespace, order, escapes — `JSON.stringify` of the parsed
  // body would give different bytes.
  const RAW_JSON = '{ "b":[1, 2],"a" : "\\u00e4",  "x":1.0 }';

  it('nimmt eine richtige Signatur über den rohen JSON-Körper an', async () => {
    actionConfig = { webhook: { signature: github, forwardHeaders: ['X-GitHub-Event'] } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', 'push')
      .set('Authorization', 'Bearer darf-nicht-weiter')
      .set('X-Hub-Signature-256', `sha256=${hmacHex(SECRET, RAW_JSON)}`)
      .send(RAW_JSON);

    expect(res.status).toBe(200);
    expect(runActionMock).toHaveBeenCalledWith(
      1,
      5,
      expect.objectContaining({ input: { vars: { b: [1, 2], a: 'ä', x: 1 } } })
    );
    // The workflow gets body and allowed headers — never credentials or signature.
    expect(emitMock).toHaveBeenCalledWith(
      'webhook:received',
      {
        appId: 1,
        actionId: 5,
        bodyVerified: true,
        body: { b: [1, 2], a: 'ä', x: 1 },
        bodyBytes: Buffer.byteLength(RAW_JSON),
        headers: { 'content-type': 'application/json', 'x-github-event': 'push' },
      },
      { unprotokolliert: ['body'] }
    );
    erwarteGeheimnisNirgends(res);
  });

  it('reicht die deklarierte Signatur-Kopfzeile nie an Workflows weiter, auch wenn sie gelistet ist', async () => {
    const sig = createHmac('sha256', SECRET).update(RAW_JSON).digest('base64');
    actionConfig = {
      webhook: {
        signature: { ...github, header: 'X-Shop-Hmac', prefix: undefined, encoding: 'base64' },
        forwardHeaders: ['X-Shop-Hmac', 'X-Shop-Topic'],
      },
    };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Shop-Hmac', sig)
      .set('X-Shop-Topic', 'orders/create')
      .send(RAW_JSON);
    expect(res.status).toBe(200);
    expect(emitMock.mock.calls[0]?.[1]).toMatchObject({
      headers: { 'content-type': 'application/json', 'x-shop-topic': 'orders/create' },
    });
    expect(JSON.stringify(emitMock.mock.calls[0]?.[1])).not.toContain(sig);
  });

  it('lehnt eine Signatur über neu serialisiertem JSON ab (Beleg: geprüft wird roh)', async () => {
    actionConfig = { webhook: { signature: github } };
    const neu = JSON.stringify(JSON.parse(RAW_JSON));
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${hmacHex(SECRET, neu)}`)
      .send(RAW_JSON);
    erwarteAblehnung(res, 'signature_mismatch');
  });

  it('lehnt eine falsche Signatur ab, ohne Lauf und ohne Auskunft', async () => {
    actionConfig = { webhook: { signature: github } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${hmacHex('anderes-geheimnis', RAW_JSON)}`)
      .send(RAW_JSON);
    erwarteAblehnung(res, 'signature_mismatch');
    erwarteGeheimnisNirgends(res);
  });

  it('lehnt eine fehlende Signatur ab', async () => {
    actionConfig = { webhook: { signature: github } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .send(RAW_JSON);
    erwarteAblehnung(res, 'signature_missing');
  });

  it('lehnt ein verändertes Byte im Körper ab', async () => {
    actionConfig = { webhook: { signature: github } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${hmacHex(SECRET, RAW_JSON)}`)
      .send(RAW_JSON.replace('1.0', '1.1'));
    erwarteAblehnung(res, 'signature_mismatch');
  });

  it('prüft auch über eine anders geschriebene Adresse (Express routet ohne Groß/klein)', async () => {
    actionConfig = { webhook: { signature: github } };
    const res = await request(app)
      .post('/API/Hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${hmacHex(SECRET, RAW_JSON)}`)
      .send(RAW_JSON);
    expect(res.status).toBe(200);
  });

  it('prüft einen Text-Körper (GitHub-Prüfvektor) und reicht ihn ungeparst als Größe weiter', async () => {
    actionConfig = { webhook: { signature: github } };
    resolveSecretMock.mockResolvedValue("It's a Secret to Everybody");
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'text/plain')
      .set(
        'X-Hub-Signature-256',
        'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17'
      )
      .send('Hello, World!');
    expect(res.status).toBe(200);
    expect(runActionMock).toHaveBeenCalledWith(
      1,
      5,
      expect.objectContaining({ input: { vars: {} } })
    );
    expect(emitMock.mock.calls[0]?.[1]).toMatchObject({
      body: null,
      bodyBytes: 13,
      bodyOmitted: 'not_parsed',
    });
  });

  describe('Zeitstempel + Körper (Slack-Prüfvektor, Formular-Körper)', () => {
    const SLACK_BODY =
      'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c';
    const slack = {
      method: 'hmac_sha256',
      header: 'X-Slack-Signature',
      secretRef: SECRET_REF,
      prefix: 'v0=',
      signedPayload: 'v0:{timestamp}:{body}',
      timestampHeader: 'X-Slack-Request-Timestamp',
    };
    const senden = () =>
      request(app)
        .post('/api/hooks/tok')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .set('X-Slack-Request-Timestamp', '1531420618')
        .set(
          'X-Slack-Signature',
          'v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503'
        )
        .send(SLACK_BODY);

    beforeEach(() => {
      actionConfig = { webhook: { signature: slack } };
      resolveSecretMock.mockResolvedValue('8f742231b10e8888abcd99yyyzzz85a5');
    });

    it('nimmt die Zustellung im Toleranzfenster an; das Formular wird zu vars', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date((1531420618 + 120) * 1000));
      const res = await senden();
      expect(res.status).toBe(200);
      const vars = (
        runActionMock.mock.calls[0]?.[2] as { input: { vars: Record<string, unknown> } }
      ).input.vars;
      expect(vars).toMatchObject({ command: '/webhook-collect', user_name: 'roadrunner' });
    });

    it('lehnt einen veralteten Zeitstempel ab (Wiedereinspielen)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date((1531420618 + 301) * 1000));
      erwarteAblehnung(await senden(), 'timestamp_outside_tolerance');
    });
  });

  it('Stripe-Form t=…,v1=… am echten Weg', async () => {
    actionConfig = {
      webhook: {
        signature: {
          method: 'hmac_sha256',
          header: 'Stripe-Signature',
          secretRef: SECRET_REF,
          signedPayload: '{timestamp}.{body}',
          fields: { signature: 'v1', timestamp: 't' },
        },
      },
    };
    const t = String(Math.floor(Date.now() / 1000));
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', `t=${t},v1=${hmacHex(SECRET, `${t}.${RAW_JSON}`)}`)
      .send(RAW_JSON);
    expect(res.status).toBe(200);
  });

  it('lehnt ab, wenn sich das Geheimnis nicht auflösen lässt — durchlassen wäre der Fehler', async () => {
    actionConfig = { webhook: { signature: { ...github, secretRef: '${secret:db:FEHLT}' } } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${hmacHex('', RAW_JSON)}`)
      .send(RAW_JSON);
    erwarteAblehnung(res, 'secret_unavailable');
  });

  it('lehnt ab, wenn die Auflösung wirft (z. B. nicht freigegebene Umgebungsvariable)', async () => {
    actionConfig = { webhook: { signature: github } };
    resolveSecretMock.mockRejectedValue(
      Object.assign(new Error(`Environment variable ${SECRET} is not released`), {
        code: 'SECRET_ENV_NOT_ALLOWED',
      })
    );
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${hmacHex(SECRET, RAW_JSON)}`)
      .send(RAW_JSON);
    erwarteAblehnung(res, 'secret_unavailable');
    erwarteGeheimnisNirgends(res);
  });

  it('lehnt eine ungültige Deklaration ab, statt ungeprüft durchzulassen', async () => {
    actionConfig = { webhook: { signature: { ...github, secretRef: 'klartext' } } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .send(RAW_JSON);
    erwarteAblehnung(res, 'declaration_invalid');
  });

  it('ohne Deklaration bleibt alles wie vorher (Token im Pfad genügt)', async () => {
    const res = await request(app).post('/api/hooks/tok').send({ x: 1 });
    expect(res.status).toBe(200);
    expect(emitMock.mock.calls[0]?.[1]).toMatchObject({ bodyVerified: false, body: { x: 1 } });
  });

  it('gibt einem Workflow keinen übergroßen Körper, der Aktion schon', async () => {
    const gross = JSON.stringify({ text: 'x'.repeat(300 * 1024) });
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .send(gross);
    expect(res.status).toBe(200);
    expect(emitMock.mock.calls[0]?.[1]).toMatchObject({ body: null, bodyOmitted: 'too_large' });
    const vars = (runActionMock.mock.calls[0]?.[2] as { input: { vars: { text: string } } }).input
      .vars;
    expect(vars.text).toHaveLength(300 * 1024);
  });

  it('die Grenze des Parsers bleibt 1 MB — auch für Körper, die nicht JSON sind', async () => {
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'text/plain')
      .send('x'.repeat(1024 * 1024 + 1));
    expect(res.status).toBe(413);
    expect(runActionMock).not.toHaveBeenCalled();
  });
});

describe('Bestätigungs-Handshake', () => {
  const slackHandshake = {
    source: 'body',
    whenField: 'type',
    whenEquals: 'url_verification',
    challengeField: 'challenge',
    respond: 'text',
  };
  const BODY =
    '{"token":"alt","challenge":"3eZbrw1aBm2rZgRNFdxV2595E9CY3gmd","type":"url_verification"}';

  it('beantwortet einen signierten Handshake, ohne Lauf und ohne Workflow-Ereignis', async () => {
    actionConfig = { webhook: { signature: github, handshake: slackHandshake } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .set('X-Hub-Signature-256', `sha256=${hmacHex(SECRET, BODY)}`)
      .send(BODY);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.text).toBe('3eZbrw1aBm2rZgRNFdxV2595E9CY3gmd');
    expect(runActionMock).not.toHaveBeenCalled();
    expect(emitMock).not.toHaveBeenCalled();
    expect(protokoll).toEqual([
      { name: 'webhook:handshake', payload: { appId: 1, actionId: 5, bodyVerified: true } },
    ]);
  });

  it('ein unsignierter Handshake kommt an der Signaturprüfung nicht vorbei', async () => {
    actionConfig = { webhook: { signature: github, handshake: slackHandshake } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .send(BODY);
    erwarteAblehnung(res, 'signature_missing');
    expect(res.text).not.toContain('3eZbrw1aBm2rZgRNFdxV2595E9CY3gmd');
  });

  it('JSON-Antwort mit dem Feldnamen der Challenge', async () => {
    actionConfig = { webhook: { handshake: { ...slackHandshake, respond: 'json' } } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .send(BODY);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ challenge: '3eZbrw1aBm2rZgRNFdxV2595E9CY3gmd' });
  });

  it('Query-Handshake (Microsoft Graph): validationToken URL-dekodiert als Text', async () => {
    actionConfig = {
      webhook: { handshake: { source: 'query', param: 'validationToken', respond: 'text' } },
    };
    const res = await request(app)
      .post('/api/hooks/tok?validationToken=Validation%3A%20Testing%20client')
      .set('Content-Type', 'text/plain; charset=utf-8')
      .send('');
    expect(res.status).toBe(200);
    expect(res.text).toBe('Validation: Testing client');
    expect(runActionMock).not.toHaveBeenCalled();
    expect(protokoll[0]?.name).toBe('webhook:handshake');
  });

  it('eine untaugliche Challenge startet nichts und wird abgelehnt', async () => {
    actionConfig = { webhook: { handshake: slackHandshake } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json')
      .send({ type: 'url_verification', challenge: 'x'.repeat(600) });
    expect(res.status).toBe(400);
    expect(runActionMock).not.toHaveBeenCalled();
    expect(emitMock).not.toHaveBeenCalled();
    expect(protokoll[0]?.payload['reason']).toBe('handshake_invalid');
  });
});

/**
 * Edges of the HTTP path (ADR 0441, addendum): duplicate headers and the absolute form of the
 * request target cannot be sent with Supertest — so over a raw socket.
 */
describe('Ränder des HTTP-Wegs', () => {
  let server: Server;
  let port = 0;
  beforeAll(async () => {
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server.close());

  /** Sends a raw HTTP/1.1 request and returns the status line. */
  const roh = (text: string): Promise<string> =>
    new Promise((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1', () => s.write(text));
      let out = '';
      s.on('data', (d) => (out += d.toString()));
      s.on('end', () => resolve(out.split('\r\n')[0] ?? ''));
      s.on('error', reject);
    });
  const BODY = '{"a":1}';
  const kopf = (zeilen: string[], body = BODY, ziel = '/api/hooks/tok') =>
    `POST ${ziel} HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\n` +
    `Content-Length: ${Buffer.byteLength(body)}\r\n${zeilen.map((z) => `${z}\r\n`).join('')}` +
    `Connection: close\r\n\r\n${body}`;

  it('doppelte Signatur-Kopfzeile (eine richtig, eine falsch) wird abgelehnt', async () => {
    actionConfig = { webhook: { signature: github } };
    const status = await roh(
      kopf([
        `X-Hub-Signature-256: sha256=${hmacHex(SECRET, BODY)}`,
        `X-Hub-Signature-256: sha256=${'0'.repeat(64)}`,
      ])
    );
    expect(status).toContain(' 401 ');
    expect(runActionMock).not.toHaveBeenCalled();
    expect(protokoll[0]?.payload['reason']).toBe('signature_malformed');
  });

  it('doppelte Zeitstempel-Kopfzeile wird abgelehnt', async () => {
    const ts = String(Math.floor(Date.now() / 1000));
    actionConfig = {
      webhook: {
        signature: {
          method: 'hmac_sha256',
          header: 'X-Slack-Signature',
          secretRef: SECRET_REF,
          prefix: 'v0=',
          signedPayload: 'v0:{timestamp}:{body}',
          timestampHeader: 'X-Slack-Request-Timestamp',
        },
      },
    };
    const status = await roh(
      kopf([
        `X-Slack-Request-Timestamp: ${ts}`,
        'X-Slack-Request-Timestamp: 1',
        `X-Slack-Signature: v0=${hmacHex(SECRET, `v0:${ts}:${BODY}`)}`,
      ])
    );
    expect(status).toContain(' 401 ');
    expect(protokoll[0]?.payload['reason']).toBe('timestamp_invalid');
  });

  it('absolute Form des Request-Targets: die rohen Bytes werden trotzdem festgehalten', async () => {
    actionConfig = { webhook: { signature: github } };
    const status = await roh(
      kopf([`X-Hub-Signature-256: sha256=${hmacHex(SECRET, BODY)}`], BODY, 'http://x/api/hooks/tok')
    );
    expect(status).toContain(' 200 ');
    expect(runActionMock).toHaveBeenCalledTimes(1);
  });

  it('unbekannte Content-Encoding: 415 ohne Fehler-Log, bei unbekanntem Token gar nicht gelesen', async () => {
    actionConfig = { webhook: { signature: github } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'text/plain')
      .set('Content-Encoding', 'x-unbekannt')
      .send('abc');
    expect(res.status).toBe(415);
    expect(res.body.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect(JSON.stringify(logZeilen)).not.toContain('encoding.unsupported');
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('ein unbekannter Zeichensatz: 415 mit passendem Text', async () => {
    actionConfig = { webhook: { signature: github } };
    const res = await request(app)
      .post('/api/hooks/tok')
      .set('Content-Type', 'application/json; charset=x-unbekannt')
      .send(BODY);
    expect(res.status).toBe(415);
    expect(res.body.message).toBe('Unsupported charset');
  });

  it('ein unbekanntes Token liest keinen Körper (kein 413 bei 2 MB, sondern 404)', async () => {
    queryMock.mockImplementation(async () => ({ rows: [] }));
    const res = await request(app)
      .post('/api/hooks/unbekannt')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.alloc(2 * 1024 * 1024));
    expect(res.status).toBe(404);
  });

  /** Raw request with a binary body (Supertest serializes a buffer with a JSON type as JSON). */
  const rohBinaer = (zeilen: string[], body: Buffer): Promise<string> =>
    new Promise((resolve, reject) => {
      const s = net.connect(port, '127.0.0.1', () => {
        s.write(
          `POST /api/hooks/tok HTTP/1.1\r\nHost: x\r\nContent-Length: ${body.length}\r\n` +
            `${zeilen.map((z) => `${z}\r\n`).join('')}Connection: close\r\n\r\n`
        );
        s.write(body);
      });
      let out = '';
      s.on('data', (d) => (out += d.toString()));
      s.on('end', () => resolve(out.split('\r\n')[0] ?? ''));
      s.on('error', reject);
    });

  it('gzip-Körper: geprüft wird über den entpackten Körper', async () => {
    actionConfig = { webhook: { signature: github } };
    const status = await rohBinaer(
      [
        'Content-Type: application/json',
        'Content-Encoding: gzip',
        `X-Hub-Signature-256: sha256=${hmacHex(SECRET, BODY)}`,
      ],
      gzipSync(BODY)
    );
    expect(status).toContain(' 200 ');
    expect(runActionMock).toHaveBeenCalledWith(
      1,
      5,
      expect.objectContaining({ input: { vars: { a: 1 } } })
    );
  });

  it('ein kaputter gzip-Körper ist ein Fehler des Absenders (400), kein Serverfehler', async () => {
    const status = await rohBinaer(
      ['Content-Type: application/json', 'Content-Encoding: gzip'],
      Buffer.from('kein gzip')
    );
    expect(status).toContain(' 400 ');
    expect(JSON.stringify(logZeilen)).not.toContain('unhandled error');
  });

  it('Wiedereinspielen ist dokumentiertes Verhalten: dieselbe Zustellung läuft zweimal (ADR 0441, Folgen)', async () => {
    actionConfig = { webhook: { signature: github } };
    const sende = () =>
      request(app)
        .post('/api/hooks/tok')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', `sha256=${hmacHex(SECRET, BODY)}`)
        .send(BODY);
    expect((await sende()).status).toBe(200);
    expect((await sende()).status).toBe(200);
    expect(runActionMock).toHaveBeenCalledTimes(2);
  });
});
