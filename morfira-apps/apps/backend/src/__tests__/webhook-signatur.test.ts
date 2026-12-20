import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { actionWebhookSchema, webhookSignatureSchema } from '@morfira/zod-schemas';

import {
  erkenneHandshake,
  feldListe,
  pruefeWebhookSignatur,
  signierteBasis,
} from '../services/actions/webhook-signatur.js';

/**
 * The pure check of a webhook (ADR 0441) against the providers' **published test vectors** — no call
 * to a real service:
 *
 * - GitHub, "Validating webhook deliveries": secret `It's a Secret to Everybody`, body
 *   `Hello, World!`, `X-Hub-Signature-256: sha256=757107ea…3e17`.
 * - Atlassian, "Jira Cloud platform → Webhooks" (section on `secret`): same secret, body
 *   `Hello World!`, method `sha256`, signature `a4771c39…63c9` in `X-Hub-Signature: sha256=…`.
 * - Slack, "Verifying requests from Slack": signing secret `8f742231b10e8888abcd99yyyzzz85a5`,
 *   timestamp `1531420618`, body of a slash command, `v0=a2114d57…b503`.
 * - Stripe does not publish a complete test vector (only the form `t=…,v1=…`); the test builds
 *   it from the calculation described there, `HMAC-SHA256(secret, t + "." + body)`.
 */

const GITHUB_SECRET = "It's a Secret to Everybody";
const GITHUB_SIG = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17';
const JIRA_SIG = 'sha256=a4771c39fbe90f317c7824e83ddef3caae9cb3d976c214ace1f2937e133263c9';
const SLACK_SECRET = '8f742231b10e8888abcd99yyyzzz85a5';
const SLACK_TS = '1531420618';
const SLACK_BODY =
  'token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1DC2JH3J&team_domain=testteamnow&channel_id=G8PSS9T3V&channel_name=foobar&user_id=U2CERLKJA&user_name=roadrunner&command=%2Fwebhook-collect&text=&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2FT1DC2JH3J%2F397700885554%2F96rGlfmibIGlgcZRskXaIFfN&trigger_id=398738663015.47445629121.803a0bc887a14d10d2c447fce8b6703c';
const SLACK_SIG = 'v0=a2114d57b48eac39b9ad189dd8316235a7b4a8d21a10bd27519666489c69b503';

const github = webhookSignatureSchema.parse({
  method: 'hmac_sha256',
  header: 'X-Hub-Signature-256',
  secretRef: '${secret:db:GITHUB_HOOK}',
  prefix: 'sha256=',
});
const jira = webhookSignatureSchema.parse({
  method: 'hmac_sha256',
  header: 'X-Hub-Signature',
  secretRef: '${secret:db:JIRA_HOOK}',
  prefix: 'sha256=',
});
const slack = webhookSignatureSchema.parse({
  method: 'hmac_sha256',
  header: 'X-Slack-Signature',
  secretRef: '${secret:db:SLACK_SIGNING}',
  prefix: 'v0=',
  signedPayload: 'v0:{timestamp}:{body}',
  timestampHeader: 'X-Slack-Request-Timestamp',
});
const stripe = webhookSignatureSchema.parse({
  method: 'hmac_sha256',
  header: 'Stripe-Signature',
  secretRef: '${secret:db:STRIPE_WHSEC}',
  signedPayload: '{timestamp}.{body}',
  fields: { signature: 'v1', timestamp: 't' },
});

const jetzt = 1_798_765_432;
const pruefe = (
  decl: typeof github,
  body: string,
  headers: Record<string, string>,
  secret: string | undefined,
  nowSeconds = jetzt
) =>
  pruefeWebhookSignatur(decl, {
    rawBody: Buffer.from(body, 'utf8'),
    headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
    secret,
    nowSeconds,
  });

describe('Prüfvektoren der Anbieter', () => {
  it('GitHub: X-Hub-Signature-256 mit sha256=-Präfix', () => {
    expect(
      pruefe(github, 'Hello, World!', { 'X-Hub-Signature-256': GITHUB_SIG }, GITHUB_SECRET)
    ).toEqual({ ok: true });
  });

  it('Jira/Atlassian: X-Hub-Signature mit method=signature', () => {
    expect(pruefe(jira, 'Hello World!', { 'X-Hub-Signature': JIRA_SIG }, GITHUB_SECRET)).toEqual({
      ok: true,
    });
  });

  it('Slack: v0:{timestamp}:{body} mit eigener Zeitstempel-Kopfzeile', () => {
    expect(
      pruefe(
        slack,
        SLACK_BODY,
        { 'X-Slack-Signature': SLACK_SIG, 'X-Slack-Request-Timestamp': SLACK_TS },
        SLACK_SECRET,
        Number(SLACK_TS) + 60
      )
    ).toEqual({ ok: true });
  });

  it('Stripe: t=…,v1=… — ein passender v1 unter mehreren genügt, v0 zählt nie', () => {
    const body = '{"id":"evt_1","object":"event"}';
    const secret = 'whsec_test_0123456789';
    const t = String(jetzt - 10);
    const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
    const fremd = createHmac('sha256', 'anderes-geheimnis').update(`${t}.${body}`).digest('hex');
    const header = `t=${t},v1=${fremd},v1=${v1},v0=${fremd},destination=we_1`;
    expect(pruefe(stripe, body, { 'Stripe-Signature': header }, secret)).toEqual({ ok: true });
    // Only v0 with the correct signature: a downgrade is not accepted.
    expect(
      pruefe(stripe, body, { 'Stripe-Signature': `t=${t},v1=${fremd},v0=${v1}` }, secret)
    ).toEqual({ ok: false, reason: 'signature_mismatch' });
  });

  it('Base64-Kodierung (z. B. Shopify-Form) wird getragen', () => {
    const decl = webhookSignatureSchema.parse({
      method: 'hmac_sha256',
      header: 'X-Shop-Hmac-Sha256',
      secretRef: '${secret:db:SHOP}',
      encoding: 'base64',
    });
    const sig = createHmac('sha256', 'shop-secret-1').update('{"a":1}').digest('base64');
    expect(pruefe(decl, '{"a":1}', { 'X-Shop-Hmac-Sha256': sig }, 'shop-secret-1')).toEqual({
      ok: true,
    });
    expect(pruefe(decl, '{"a":2}', { 'X-Shop-Hmac-Sha256': sig }, 'shop-secret-1')).toEqual({
      ok: false,
      reason: 'signature_mismatch',
    });
  });
});

describe('Ablehnungen und ihr Grund', () => {
  it('falsche, fehlende, verformte Signatur und verändertes Body-Byte', () => {
    expect(
      pruefe(github, 'Hello, World?', { 'X-Hub-Signature-256': GITHUB_SIG }, GITHUB_SECRET)
    ).toEqual({ ok: false, reason: 'signature_mismatch' });
    expect(pruefe(github, 'Hello, World!', {}, GITHUB_SECRET)).toEqual({
      ok: false,
      reason: 'signature_missing',
    });
    expect(
      pruefe(github, 'Hello, World!', { 'X-Hub-Signature-256': 'sha256=zz' }, GITHUB_SECRET)
    ).toEqual({ ok: false, reason: 'signature_malformed' });
    // Without the prefix it is not the declared form.
    expect(
      pruefe(github, 'Hello, World!', { 'X-Hub-Signature-256': GITHUB_SIG.slice(7) }, GITHUB_SECRET)
    ).toEqual({ ok: false, reason: 'signature_malformed' });
  });

  it('falsches Geheimnis, fehlendes, zu kurzes', () => {
    expect(
      pruefe(github, 'Hello, World!', { 'X-Hub-Signature-256': GITHUB_SIG }, 'ganz-anders')
    ).toEqual({ ok: false, reason: 'signature_mismatch' });
    expect(
      pruefe(github, 'Hello, World!', { 'X-Hub-Signature-256': GITHUB_SIG }, undefined)
    ).toEqual({ ok: false, reason: 'secret_unavailable' });
    expect(pruefe(github, 'Hello, World!', { 'X-Hub-Signature-256': GITHUB_SIG }, 'kurz')).toEqual({
      ok: false,
      reason: 'secret_too_short',
    });
  });

  it('Zeitstempel: veraltet, fehlend, keine Zahl — und erst nach der Signatur', () => {
    const h = { 'X-Slack-Signature': SLACK_SIG, 'X-Slack-Request-Timestamp': SLACK_TS };
    expect(pruefe(slack, SLACK_BODY, h, SLACK_SECRET, Number(SLACK_TS) + 301)).toEqual({
      ok: false,
      reason: 'timestamp_outside_tolerance',
    });
    expect(pruefe(slack, SLACK_BODY, h, SLACK_SECRET, Number(SLACK_TS) - 301)).toEqual({
      ok: false,
      reason: 'timestamp_outside_tolerance',
    });
    expect(pruefe(slack, SLACK_BODY, h, SLACK_SECRET, Number(SLACK_TS) + 300)).toEqual({
      ok: true,
    });
    expect(
      pruefe(slack, SLACK_BODY, { 'X-Slack-Signature': SLACK_SIG }, SLACK_SECRET, Number(SLACK_TS))
    ).toEqual({ ok: false, reason: 'timestamp_missing' });
    expect(
      pruefe(
        slack,
        SLACK_BODY,
        { ...h, 'X-Slack-Request-Timestamp': '15314e8' },
        SLACK_SECRET,
        Number(SLACK_TS)
      )
    ).toEqual({ ok: false, reason: 'timestamp_invalid' });
    // A newly set timestamp breaks the signature — it is signed along with it.
    expect(
      pruefe(
        slack,
        SLACK_BODY,
        { ...h, 'X-Slack-Request-Timestamp': String(Number(SLACK_TS) + 1) },
        SLACK_SECRET,
        Number(SLACK_TS)
      )
    ).toEqual({ ok: false, reason: 'signature_mismatch' });
    // Wrong signature and outdated timestamp: the reason is the signature.
    expect(pruefe(slack, 'x', h, SLACK_SECRET, Number(SLACK_TS) + 9999)).toEqual({
      ok: false,
      reason: 'signature_mismatch',
    });
  });

  it('Verfahren „token": gleicher Wert, zeitkonstant über Abdrücke', () => {
    const decl = webhookSignatureSchema.parse({
      method: 'token',
      header: 'X-Gitlab-Token',
      secretRef: '${secret:db:GITLAB}',
    });
    expect(pruefe(decl, '{}', { 'X-Gitlab-Token': 'gitlab-geheim' }, 'gitlab-geheim')).toEqual({
      ok: true,
    });
    expect(pruefe(decl, '{}', { 'X-Gitlab-Token': 'gitlab-geheimX' }, 'gitlab-geheim')).toEqual({
      ok: false,
      reason: 'signature_mismatch',
    });
  });
});

describe('Bausteine', () => {
  it('signierteBasis lässt die Bytes des Körpers unverändert', () => {
    const roh = Buffer.from([0x7b, 0xff, 0x00, 0x7d]);
    const basis = signierteBasis('v0:{timestamp}:{body}', roh, '12');
    expect(basis.equals(Buffer.concat([Buffer.from('v0:12:'), roh]))).toBe(true);
  });

  it('feldListe sammelt mehrfache Schlüssel', () => {
    expect(feldListe('t=1, v1=a,v1=b,kaputt,v0=c')).toEqual(
      new Map([
        ['t', ['1']],
        ['v1', ['a', 'b']],
        ['v0', ['c']],
      ])
    );
  });
});

describe('Handshake', () => {
  const slackHs = {
    source: 'body',
    whenField: 'type',
    whenEquals: 'url_verification',
    challengeField: 'challenge',
    respond: 'text',
  } as const;

  it('erkennt den Körper-Handshake und lässt andere Zustellungen durch', () => {
    expect(erkenneHandshake(slackHs, { type: 'url_verification', challenge: 'abc' }, {})).toEqual({
      kind: 'answer',
      respond: 'text',
      key: 'challenge',
      challenge: 'abc',
    });
    expect(erkenneHandshake(slackHs, { type: 'event_callback', challenge: 'abc' }, {})).toEqual({
      kind: 'none',
    });
    expect(erkenneHandshake(slackHs, { type: 'url_verification', challenge: 'a\nb' }, {})).toEqual({
      kind: 'invalid',
    });
    expect(
      erkenneHandshake(slackHs, { type: 'url_verification', challenge: 'x'.repeat(513) }, {})
    ).toEqual({ kind: 'invalid' });
  });

  it('erkennt den Query-Handshake (Microsoft Graph validationToken)', () => {
    const graph = { source: 'query', param: 'validationToken', respond: 'text' } as const;
    expect(erkenneHandshake(graph, undefined, { validationToken: 'tok en' })).toMatchObject({
      kind: 'answer',
      challenge: 'tok en',
    });
    expect(erkenneHandshake(graph, undefined, {})).toEqual({ kind: 'none' });
    expect(erkenneHandshake(graph, undefined, { validationToken: ['a', 'b'] })).toEqual({
      kind: 'invalid',
    });
  });
});

describe('Deklaration (Schema)', () => {
  const basis = { method: 'hmac_sha256', header: 'X-Sig', secretRef: '${secret:db:K}' } as const;
  const gueltig = (v: unknown) => webhookSignatureSchema.safeParse(v).success;

  it('nimmt nur einen Geheimnis-Verweis, nie Klartext', () => {
    expect(gueltig(basis)).toBe(true);
    expect(gueltig({ ...basis, secretRef: 'klartext-geheimnis' })).toBe(false);
    expect(gueltig({ ...basis, secretRef: 'vorne ${secret:db:K}' })).toBe(false);
  });

  it('verlangt {body} genau einmal und koppelt {timestamp} an eine Quelle', () => {
    expect(gueltig({ ...basis, signedPayload: '{timestamp}' })).toBe(false);
    expect(gueltig({ ...basis, signedPayload: '{body}{body}' })).toBe(false);
    expect(gueltig({ ...basis, signedPayload: '{timestamp}.{body}' })).toBe(false);
    expect(gueltig({ ...basis, timestampHeader: 'X-Ts' })).toBe(false);
    expect(
      gueltig({ ...basis, signedPayload: '{timestamp}.{body}', timestampHeader: 'X-Ts' })
    ).toBe(true);
    expect(gueltig({ ...basis, signedPayload: '{id}.{body}' })).toBe(false);
    expect(gueltig({ ...basis, toleranceSeconds: 60 })).toBe(false);
  });

  it('Verfahren „token" nimmt keine HMAC-Angaben', () => {
    expect(gueltig({ ...basis, method: 'token' })).toBe(true);
    expect(gueltig({ ...basis, method: 'token', encoding: 'hex' })).toBe(false);
  });

  it('reicht Anmelde- und Signatur-Kopfzeilen nie weiter', () => {
    const fw = (h: string) => actionWebhookSchema.safeParse({ forwardHeaders: [h] }).success;
    expect(fw('X-GitHub-Event')).toBe(true);
    expect(fw('X-Event-Key')).toBe(true);
    for (const h of [
      'Authorization',
      'Cookie',
      'X-Hub-Signature-256',
      'X-Gitlab-Token',
      'X-Api-Key',
      'X-Forwarded-For',
    ]) {
      expect(fw(h), h).toBe(false);
    }
  });
});
