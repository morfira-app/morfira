import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { escapeHtml, type ResolveTokensOptions } from '@morfira/token-resolver';

import { readSmtpEnv } from '../config.js';
import { logger } from '../logger.js';
import type { MailAttachment } from './email-attachments.js';
import type { OAuth2ClientRequest } from './http-connectors/oauth2-client.js';
import { OAuth2TokenError } from './http-connectors/oauth2-error.js';
import {
  MailConnectionError,
  MailLoginRejectedError,
  MailProtocolError,
  beobachteSitzung,
  bereinigeFehler,
  decodeXoauth2Challenge,
  geheimnisFormen,
  openMailTokenSession,
  serverText,
  verbindungsFehler,
  withMailToken,
  xoauth2InitialResponse,
} from './mail-oauth2.js';
import type { MailServerAnswer } from './mail-oauth2.js';
import type { OAuth2Fehler } from './http-connectors/oauth2-error.js';
import { readEnvSecret, resolveSecret } from './secrets/index.js';
import {
  istTokenAdresse,
  meldeVersandStoerung,
  smtpOAuth2,
  versandGelungen,
} from './smtp-konfig.js';
import type { SmtpOAuth2 } from './smtp-konfig.js';

/**
 * Shared SMTP dispatch for the `send_email` step of the **action** and **workflow** engines, the
 * operational alerts and the operations check's test mail. Env-gated (`SMTP_*`, read via
 * `readSmtpEnv` at the env seam): without `SMTP_HOST` there is no transport.
 *
 * Two login kinds (ADR 0438):
 *  - **Password** (default, as before ADR 0438): `SMTP_USER` + `SMTP_PASS`, the password via the
 *    secrets seam (`resolveSecret`, a granted reference of the product, ADR 0164).
 *  - **OAuth2 client credentials**, as soon as `SMTP_OAUTH2_TOKEN_URL` is set: an access token from
 *    the in-process store (the same as for the connector, ADR 0435; owner `smtp`) logs in
 *    `SMTP_USER` via SASL `XOAUTH2`. The code reads the client secret directly
 *    (`readEnvSecret('SMTP_OAUTH2_CLIENT_SECRET')`) — it is **not** a granted reference, so it is not readable by
 *    any `${secret:env:…}` of an app configuration (like `OIDC_CLIENT_SECRET`).
 *
 * The transport is built once and kept; with OAuth2 it carries no login, but each
 * attempt builds its own transport from the same settings with the token that is valid **now**.
 * This way every dispatch uses a valid token without fetching it anew per mail — the store
 * renews before expiry. (Until nodemailer 10.1.1 the token traveled as `auth` per message; since 10.1.2
 * nodemailer only takes `type`, `user`, `pass` and the token fields from it, not `method`
 * and `options` — the login then fell back to `PLAIN` with the token as the password. A dispatch without
 * a pool opens its own connection per mail anyway, so the own transport costs nothing.)
 */
let cachedTransport: Transporter | null = null;
let transportResolved = false;

/**
 * Whether a dispatch path is set up — without it no mail can leave the house, not even an
 * alert mail (operations check, ADR 0377). Says nothing about whether the server accepts the login;
 * only a test mail shows that.
 */
export function isEmailConfigured(): boolean {
  return Boolean(readSmtpEnv().host);
}

/**
 * The dispatch's token request from the environment. If identifier or secret is missing, it fails **before**
 * the fetch — like an empty reference at the connector (ADR 0435): the message names the variable, never a
 * value, and nothing goes to the token address.
 */
function smtpTokenRequest(o: SmtpOAuth2): OAuth2ClientRequest {
  // A missing setting is not an empty secret reference: the message names the variable (in the
  // bundle it is called `APPS_…`, the interface adds that), and nothing goes to the token address.
  const fehlt = (variable: string): never => {
    throw new OAuth2TokenError(`OAuth2: ${variable} is not set — nothing was sent`, {
      grund: 'missing_setting',
      status: 0,
      ref: variable,
    });
  };
  if (!istTokenAdresse(o.tokenUrl)) {
    throw new OAuth2TokenError('SMTP_OAUTH2_TOKEN_URL is not an absolute http(s) address', {
      grund: 'unresolved_address',
      status: 0,
    });
  }
  const clientId = o.clientId ?? fehlt('SMTP_OAUTH2_CLIENT_ID');
  const clientSecret =
    readEnvSecret('SMTP_OAUTH2_CLIENT_SECRET') ?? fehlt('SMTP_OAUTH2_CLIENT_SECRET');
  return {
    tokenUrl: o.tokenUrl,
    clientId,
    clientSecret,
    ...(o.scope ? { scope: o.scope } : {}),
    clientAuth: o.clientAuth,
  };
}

/** What the own `XOAUTH2` flow needs from the context of a nodemailer `customAuth` handler. */
interface XOAuth2Kontext {
  auth: {
    credentials: {
      user: string;
      pass?: string | undefined;
      options?: { [key: string]: unknown } | undefined;
    };
  };
  authMethods: string[];
  sendCommand(cmd: string): Promise<{ status: number; text: string; response: string }>;
}

/**
 * What an attempt knows about its login — travels in the `auth.options` of its transport to the flow. If
 * the server closes the connection after its rejection (Dovecot 2.3 does that at the empty response line),
 * nodemailer only reports "Connection closed unexpectedly"; the rejection already read should
 * win. That is why the flow stores it here before it continues speaking.
 */
interface XOAuth2Versuch {
  ergebnis?: MailLoginRejectedError | MailProtocolError;
}

/**
 * Name under which the own flow hangs at nodemailer. Deliberately **not** `XOAUTH2`: under that
 * name nodemailer (10.0) replaces the chosen method without a token generator of its own with the first
 * offered one (`PLAIN`) — the login would drop out with "Missing credentials" before it began.
 * On the wire it is still `AUTH XOAUTH2`.
 */
const XOAUTH2_ABLAUF = 'MORFIRA-XOAUTH2';

/**
 * Maximum length of an SMTP command line including CRLF (RFC 5321 section 4.5.3.1.4). If the initial
 * response would raise `AUTH` above it, it **must not** be sent along (RFC 4954 section 4); tokens
 * of usual length (an RS256 JWT has over 1,000 characters) therefore always go on two lines.
 */
const SMTP_ZEILE_MAX = 512;

/** A code that says: credentials rejected (`535`, extended `5.7.x`, e.g. `535 5.7.3`, `534 5.7.9`). */
function istAblehnung(status: number, response: string): boolean {
  return status === 535 || /^\d{3}[ -]5\.7\.\d+/.test(response);
}

/**
 * SASL `XOAUTH2` for SMTP (ADR 0438), as a flow of its own instead of nodemailer's OAuth2 module.
 *
 * - **Form per RFC 4954:** the initial response is only in the `AUTH` line if the whole
 *   line stays within the limit of 512 characters; otherwise `AUTH XOAUTH2`, on `334` the encoded login
 *   in the follow-up line — Microsoft's example for SMTP shows it that way too. If a server rejects the single-line
 *   form with a syntax error (`500`/`501`/`504`), one retry is made on two lines.
 * - **Rejection or protocol error:** only `535`, a code `5.7.x` and the encoded error response
 *   (`334 <base64-JSON>` after the login) are a rejection (`MailLoginRejectedError` — only it
 *   can discard a token from the store). Everything else is `MailProtocolError`.
 * - The encoded error response is read and the exchange is ended with an empty line; the
 *   result is stored in the attempt beforehand, in case the server closes the connection in the process.
 */
const xoauth2Anmeldung =
  (host: string) =>
  async (ctx: XOAuth2Kontext): Promise<void> => {
    const user = ctx.auth.credentials.user;
    // The token travels in the `pass` of the attempt's login — nodemailer only passes it through to here
    // (without a logger, which the transport does not have, it writes it nowhere).
    const token = ctx.auth.credentials.pass ?? '';
    const versuch = (ctx.auth.credentials.options?.['versuch'] ?? {}) as XOAuth2Versuch;
    const formen = geheimnisFormen(token, `user=${user}\x01auth=Bearer ${token}\x01\x01`);
    const ende = (e: MailLoginRejectedError | MailProtocolError): never => {
      versuch.ergebnis = e;
      throw e;
    };
    if (!ctx.authMethods.includes('XOAUTH2')) {
      ende(
        new MailProtocolError('smtp', host, 'no_oauth_mechanism', {
          angeboten: ctx.authMethods.join(' '),
        })
      );
    }
    const anmeldung = xoauth2InitialResponse(user, token);
    const einzeilig = `AUTH XOAUTH2 ${anmeldung}`;

    let antwort: { status: number; text: string; response: string };
    if (einzeilig.length + 2 <= SMTP_ZEILE_MAX) {
      antwort = await ctx.sendCommand(einzeilig);
      if (antwort.status === 500 || antwort.status === 501 || antwort.status === 504) {
        antwort = await zweizeilig();
      }
    } else {
      antwort = await zweizeilig();
    }

    async function zweizeilig(): Promise<{ status: number; text: string; response: string }> {
      const weiter = await ctx.sendCommand('AUTH XOAUTH2');
      if (weiter.status !== 334) {
        const text = serverText(weiter.response, formen);
        ende(
          new MailProtocolError(
            'smtp',
            host,
            'server_reply',
            text ? { server: { text } } : {},
            false
          )
        );
      }
      return ctx.sendCommand(anmeldung);
    }

    if (antwort.status === 235) return;
    if (antwort.status === 334) {
      // The encoded error response (Google/Dovecot form). First record it, then end the exchange.
      const challenge = decodeXoauth2Challenge(antwort.text, formen);
      const abgelehnt = new MailLoginRejectedError('smtp', host, challenge ?? {}, false);
      versuch.ergebnis = abgelehnt;
      const schluss = await ctx.sendCommand('');
      const text = serverText(schluss.response, formen);
      // nodemailer appends the last response line to the message itself — hence without it here.
      ende(
        new MailLoginRejectedError(
          'smtp',
          host,
          { ...(text ? { text } : {}), ...(challenge ?? {}) },
          false
        )
      );
    }
    const text = serverText(antwort.response, formen);
    ende(
      istAblehnung(antwort.status, antwort.response)
        ? new MailLoginRejectedError('smtp', host, text ? { text } : {}, false)
        : new MailProtocolError(
            'smtp',
            host,
            'server_reply',
            text ? { server: { text } } : {},
            false
          )
    );
  };

/**
 * The settings of an OAuth2 transport, without login.
 * - `requireTLS`: a bearer token never goes out unencrypted. Without direct TLS, STARTTLS is
 *   required; if the server cannot do it, nodemailer aborts before `AUTH`.
 * - `forceAuth`: if the server offers no `AUTH`, the login is attempted anyway (and fails
 *   visibly) — otherwise the mail would go out unauthenticated, and the dispatch would report success.
 */
function oauth2Transport(env: ReturnType<typeof readSmtpEnv>, host: string) {
  return {
    host,
    port: env.port,
    secure: env.secure,
    ...(env.secure ? {} : { requireTLS: true }),
    forceAuth: true,
    customAuth: { [XOAUTH2_ABLAUF]: xoauth2Anmeldung(host) },
  };
}

export async function getEmailTransport(): Promise<Transporter | null> {
  if (transportResolved) return cachedTransport;
  transportResolved = true;
  const env = readSmtpEnv();
  if (env.host) {
    if (smtpOAuth2(env)) {
      // No login on the held transport: every attempt builds its own (`sendEmail`).
      cachedTransport = nodemailer.createTransport(oauth2Transport(env, env.host));
    } else {
      // The password is the only secret here — resolve it through the env secrets provider.
      const pass = await resolveSecret('SMTP_PASS');
      cachedTransport = nodemailer.createTransport({
        host: env.host,
        port: env.port,
        secure: env.secure,
        ...(env.user ? { auth: { user: env.user, pass: pass ?? '' } } : {}),
      });
    }
  }
  return cachedTransport;
}

/** For tests only: forget the held transport (the environment is read anew on the next dispatch). */
export function resetEmailTransport(): void {
  cachedTransport = null;
  transportResolved = false;
}

export interface SendEmailOptions {
  to: string;
  subject: string;
  body: string;
  html?: boolean;
  /** Already resolved attachments (`resolveEmailAttachments`, ADR 0313). */
  attachments?: MailAttachment[];
  /**
   * Fetch the access token fresh instead of from the store (only the test mail): whoever just added a
   * permission wants to check the state now. Without OAuth2 it has no effect.
   */
  freshToken?: boolean;
}

/**
 * How the tokens in the **text** of a mail are inserted (ADR 0173) — one rule for both engines.
 * In HTML mode the values are escaped: they come from run variables, often from a
 * webhook body, and an inserted `<a href=…>Confirm account</a>` would otherwise be sent via the platform's
 * SMTP — with its sender, hence credible. The template's HTML stays HTML.
 */
export function emailBodyEncoding(step: { html?: boolean | undefined }): ResolveTokensOptions {
  return step.html ? { encode: escapeHtml } : {};
}

/**
 * The stage at which a dispatch failed (ADR 0438) — for messages and the operations check:
 * `token` = the token fetch (the mail server was never asked), `login` = the server rejected the
 * login, `protocol` = the login did not come about without the token being the cause (no TLS,
 * no `AUTH XOAUTH2`, syntax error), `connection` = the connection did not come about at all (certificate
 * not trusted, not reachable, timeout — with every login kind), `send` = everything after
 * (recipient, content).
 */
export type MailStage = 'token' | 'connection' | 'login' | 'protocol' | 'send';

export function mailStage(err: unknown): MailStage {
  if (err instanceof OAuth2TokenError) return 'token';
  if (err instanceof MailConnectionError) return 'connection';
  if (err instanceof MailLoginRejectedError) return 'login';
  if (err instanceof MailProtocolError) return 'protocol';
  // Password login: nodemailer reports a rejected login as `EAUTH`.
  if (err && typeof err === 'object' && (err as { code?: unknown }).code === 'EAUTH')
    return 'login';
  return 'send';
}

/**
 * The parts of a failed dispatch for interface and operations check (ADR 0438) — **without**
 * sentences of their own: `art` is a key that the interface translates; `server` is only what the server
 * said; `detail` the reason from the library or the remote system; `token` the parts of a failed
 * token fetch.
 */
export interface MailFehlerTeile {
  stage: MailStage;
  art?: string;
  server?: MailServerAnswer;
  detail?: string;
  angeboten?: string;
  token?: OAuth2Fehler;
}

export function mailFehlerTeile(err: unknown): MailFehlerTeile {
  const stage = mailStage(err);
  if (err instanceof OAuth2TokenError) {
    const gegenstelle = [err.info.error, err.info.description].filter(Boolean).join(': ');
    const detail = gegenstelle || err.info.detail || err.info.ref;
    return { stage, art: err.info.grund, token: err.info, ...(detail ? { detail } : {}) };
  }
  if (err instanceof MailConnectionError) {
    return { stage, art: err.art, ...(err.detail ? { detail: err.detail } : {}) };
  }
  if (err instanceof MailLoginRejectedError) {
    return { stage, server: err.server };
  }
  if (err instanceof MailProtocolError) {
    return {
      stage,
      art: err.art,
      server: err.server,
      ...(err.detail ? { detail: err.detail } : {}),
      ...(err.angeboten !== undefined ? { angeboten: err.angeboten } : {}),
    };
  }
  if (stage === 'login') {
    const text = serverText((err as { response?: unknown }).response);
    return { stage, ...(text ? { server: { text } } : {}) };
  }
  return { stage };
}

/** Sends an email through the configured SMTP transport. Throws when SMTP is not configured. */
export async function sendEmail(opts: SendEmailOptions): Promise<{ messageId: string }> {
  const transport = await getEmailTransport();
  if (!transport) throw new Error('send_email: SMTP is not configured (set SMTP_HOST)');
  const env = readSmtpEnv();
  const from = env.from ?? env.user ?? 'morfira@localhost';
  const mail = {
    from,
    to: opts.to,
    subject: opts.subject,
    ...(opts.html ? { html: opts.body } : { text: opts.body }),
    // Only what nodemailer needs — a resource's checksum (ADR 0319) does not belong in the mail.
    ...(opts.attachments && opts.attachments.length > 0
      ? {
          attachments: opts.attachments.map(({ filename, contentType, content }) => ({
            filename,
            contentType,
            content,
          })),
        }
      : {}),
  };
  // What the scrubbing needs to know: every issued token, the login line, the client secret.
  let formen: () => string[] = () => [];
  const host = env.host ?? '?';
  try {
    const o = smtpOAuth2(env);
    let messageId: string;
    if (o) {
      if (!env.user) {
        throw new Error('send_email: SMTP OAuth2 needs SMTP_USER (the mailbox to sign in as)');
      }
      const user = env.user;
      const req = smtpTokenRequest(o);
      formen = () => geheimnisFormen(req.clientSecret);
      const beobachtet = beobachteSitzung(
        await openMailTokenSession(
          req,
          { kind: 'smtp' },
          // The token address comes from the operator's environment, not from an app: its host is
          // thereby granted, also in the internal network (like a service of the deployment).
          {
            allowHosts: [new URL(o.tokenUrl).hostname.replace(/^\[|\]$/g, '')],
            freshToken: opts.freshToken ?? false,
          }
        ),
        user
      );
      formen = () => beobachtet.formen(req.clientSecret);
      const info = await withMailToken(beobachtet.session, async (token) => {
        const versuch: XOAuth2Versuch = {};
        // Login on the attempt's transport, not on the message: there nodemailer discards
        // (from 10.1.2) `method` and `options` (see above).
        const anmeldung = nodemailer.createTransport({
          ...oauth2Transport(env, host),
          auth: { user, pass: token, method: XOAUTH2_ABLAUF, options: { versuch } },
        });
        try {
          return await anmeldung.sendMail(mail);
        } catch (err) {
          // The rejection read wins against a "Connection closed" afterwards.
          if (versuch.ergebnis) throw versuch.ergebnis;
          // A certificate that is not trusted is a case of its own — also on the STARTTLS upgrade.
          const verbindung = verbindungsFehler(err, 'smtp', host);
          if (verbindung?.art === 'certificate') throw verbindung;
          // `requireTLS`: no STARTTLS at the server ⇒ aborted before a token went out. The
          // server's response to `STARTTLS` (if it gave one) is server text.
          if ((err as { code?: unknown }).code === 'ETLS') {
            const text = serverText((err as { response?: unknown }).response);
            throw new MailProtocolError('smtp', host, 'no_tls', text ? { server: { text } } : {});
          }
          throw err;
        } finally {
          anmeldung.close();
        }
      });
      messageId = info.messageId;
    } else {
      const info = await transport.sendMail(mail);
      messageId = info.messageId;
    }
    versandGelungen();
    return { messageId };
  } catch (roh) {
    // Every error of the mail path only goes on sanitized — into step error, test mail, log and
    // operations check (ADR 0438).
    // If the connection did not come about at all (certificate, network, time) — with every login kind —, that is
    // a stage of its own and a fault of the dispatch path, not an error of a single mail.
    const gereinigt = bereinigeFehler(roh, formen());
    const err = verbindungsFehler(gereinigt, 'smtp', host) ?? gereinigt;
    const teile = mailFehlerTeile(err);
    if (teile.stage !== 'send') {
      const message = err instanceof Error ? err.message : String(err);
      const detail = stoerungsDetail(teile);
      meldeVersandStoerung(teile.stage, message, {
        ...(teile.art ? { art: teile.art } : {}),
        ...(detail ? { detail } : {}),
      });
      logger.warn({ stage: teile.stage, art: teile.art }, 'mail delivery failed before sending');
    }
    // A failed token fetch stays an `OAuth2TokenError` (non-admins then only see the
    // kind, ADR 0435) — with the path in the message, so that nobody looks at the wrong service.
    if (err instanceof OAuth2TokenError) {
      throw new OAuth2TokenError(`send_email: SMTP OAuth2 — ${err.message}`, err.info);
    }
    throw err;
  }
}

/** What the operations check shows as the detail: only foreign text (server, library, remote system). */
function stoerungsDetail(t: MailFehlerTeile): string | undefined {
  const server = [t.server?.text, t.server?.status ? `status ${t.server.status}` : '']
    .filter(Boolean)
    .join('; ');
  return (
    server ||
    t.detail ||
    (t.angeboten !== undefined ? `AUTH ${t.angeboten || '—'}` : undefined) ||
    undefined
  );
}
