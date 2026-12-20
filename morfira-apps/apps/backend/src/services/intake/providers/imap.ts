import type { ImapIntakeConfig } from '@morfira/zod-schemas';
import type { ImapFlow } from 'imapflow';
import type { ParsedMail } from 'mailparser';
import {
  MailLoginRejectedError,
  MailProtocolError,
  decodeXoauth2Challenge,
  verbindungsFehler,
  geheimnisFormen,
  serverText,
  withMailToken,
} from '../../mail-oauth2.js';
import { registerIntakeProvider } from '../registry.js';
import type {
  IntakeProvider,
  IntakeFetchInput,
  IntakeFetchResult,
  IntakeMessage,
  IntakeSyncState,
} from '../types.js';

/**
 * IMAP intake provider (ADR 0038). Fetches a mailbox **read-only** and delivers the new
 * messages together with attachments. Incremental via the stable IMAP UID: only messages with
 * `uid > sync_state.lastSeenUid` are processed; on a `uidValidity` change (server reset) the
 * fetch starts anew. `imapflow` + `mailparser` are loaded **lazily** — no import cost without an active
 * mailbox (like `minio`/`ldapts`).
 *
 * Sign-in with a password (default) or with an OAuth2 access token (`auth.kind =
 * 'oauth2_client'`, ADR 0438): `imapflow` signs in with `auth.accessToken` via SASL (`XOAUTH2`,
 * or `OAUTHBEARER` if the server offers it). If the server rejects a token from memory,
 * it reconnects once with a fresh token (`withMailToken`).
 */

const DEFAULT_MAILBOX = 'INBOX';
/** Upper limit per fetch — protects against unbounded download with a large backlog. */
const MAX_MESSAGES_PER_POLL = 50;

const imapProvider: IntakeProvider = {
  async fetchNew(input: IntakeFetchInput): Promise<IntakeFetchResult> {
    const config = input.config as ImapIntakeConfig;
    const { state } = input;
    const { simpleParser } = await import('mailparser');

    const messages: IntakeMessage[] = [];

    const client = await verbinden(config, input);
    try {
      const mailbox = await client.mailboxOpen(config.mailbox ?? DEFAULT_MAILBOX, {
        readOnly: true,
      });
      const uidValidity = mailbox.uidValidity.toString();
      // uidValidity change ⇒ the server-side UID numbering was reset → start anew.
      const sinceUid = state.uidValidity === uidValidity ? (state.lastSeenUid ?? 0) : 0;

      let maxUid = sinceUid;
      // `N:*` returns (IMAP quirk) at least the highest UID, even if N is larger → filter.
      for await (const raw of client.fetch(
        `${sinceUid + 1}:*`,
        { uid: true, source: true },
        { uid: true }
      )) {
        const uid = Number(raw.uid);
        if (!Number.isFinite(uid) || uid <= sinceUid) continue;
        if (uid > maxUid) maxUid = uid;
        if (!raw.source) continue;
        const parsed = await simpleParser(raw.source);
        messages.push(toIntakeMessage(uid, parsed));
        if (messages.length >= MAX_MESSAGES_PER_POLL) break;
      }
      const nextState: IntakeSyncState = { lastSeenUid: maxUid, uidValidity };
      return { messages, nextState };
    } finally {
      await client.logout().catch(() => client.close());
    }
  },

  async verify(input): Promise<void> {
    const config = input.config as ImapIntakeConfig;
    const client = await verbinden(config, input);
    try {
      await client.mailboxOpen(config.mailbox ?? DEFAULT_MAILBOX, { readOnly: true });
    } finally {
      await client.logout().catch(() => client.close());
    }
  },
};

/**
 * Connects and signs in — with a password or, if the service passes a token session along, via OAuth2
 * (ADR 0438). A rejected sign-in becomes `MailLoginRejectedError` (stage “sign-in”, readable with the
 * server's response), a protocol or capability error `MailProtocolError`; with OAuth2
 * `withMailToken` decides on exactly one retry.
 *
 * **A bearer token goes out only encrypted:** with OAuth2 TLS is mandatory — directly (`ssl`) or
 * via STARTTLS (`doSTARTTLS: true`: `imapflow` aborts before signing in if the server does not
 * offer STARTTLS). Without a switch to turn it off; the password sign-in stays as it was.
 */
async function verbinden(
  config: ImapIntakeConfig,
  input: Omit<IntakeFetchInput, 'state'>
): Promise<ImapFlow> {
  const { ImapFlow } = await import('imapflow');
  const ssl = config.ssl !== false;
  const session = input.mailToken;
  const basis = {
    host: config.host,
    port: config.port ?? (ssl ? 993 : 143),
    secure: ssl,
    ...(session && !ssl ? { doSTARTTLS: true } : {}),
    logger: false as const,
  };
  const mitAnmeldung = async (
    auth: { user: string; pass: string } | { user: string; accessToken: string },
    token?: string
  ): Promise<ImapFlow> => {
    const client = new ImapFlow({ ...basis, auth });
    try {
      await client.connect();
    } catch (err) {
      client.close();
      throw anmeldeFehler(err, config.host, token, config.username);
    }
    return client;
  };
  if (session) {
    return withMailToken(session, (token) =>
      mitAnmeldung({ user: config.username, accessToken: token }, token)
    );
  }
  return mitAnmeldung({ user: config.username, pass: input.password ?? '' });
}

/**
 * Make a failed sign-in readable. `imapflow` marks it with `authenticationFailed` and
 * already decodes the `XOAUTH2` response of the server itself (`oauthError`). `NO` is a rejection,
 * `BAD` a protocol error (the server does not understand the line — the token is not the cause). Everything
 * else (network, time limit) stays as it is. Server texts go out only without a token.
 */
function anmeldeFehler(
  err: unknown,
  host: string,
  token: string | undefined,
  user: string
): unknown {
  if (!err || typeof err !== 'object') return err;
  const e = err as {
    authenticationFailed?: boolean;
    tlsFailed?: boolean;
    message?: string;
    response?: unknown;
    responseText?: unknown;
    responseStatus?: unknown;
    oauthError?: unknown;
  };
  const formen = token
    ? geheimnisFormen(token, `user=${user}\x01auth=Bearer ${token}\x01\x01`)
    : [];
  if (e.authenticationFailed) {
    const text = serverText(e.responseText, formen) ?? serverText(e.response, formen);
    const antwort = {
      ...(text ? { text } : {}),
      ...(token ? (decodeXoauth2Challenge(e.oauthError, formen) ?? {}) : {}),
    };
    return token && String(e.responseStatus ?? '').toUpperCase() === 'BAD'
      ? new MailProtocolError('imap', host, 'server_reply', { server: antwort })
      : new MailLoginRejectedError('imap', host, antwort);
  }
  // A certificate that is not trusted is a case of its own — also on the STARTTLS upgrade, where
  // `imapflow` marks every error with `tlsFailed` (final round of the acceptance). Applies to every
  // auth kind: the connection was not established.
  const verbindung = verbindungsFehler(err, 'imap', host);
  if (verbindung?.art === 'certificate') return verbindung;
  if (token && e.tlsFailed) {
    // No STARTTLS at the server (or the upgrade failed for another reason): without encryption
    // no token goes out.
    const detail = serverText(e.message, formen);
    return new MailProtocolError('imap', host, 'no_tls', detail ? { detail } : {});
  }
  if (token && e.message === 'Unsupported authentication mechanism') {
    return new MailProtocolError('imap', host, 'no_oauth_mechanism');
  }
  // Everything else fell in `connect()`, i.e. before the sign-in: the server was not reachable.
  return verbindungsFehler(err, 'imap', host, { phase: 'verbindung' }) ?? err;
}

function toIntakeMessage(uid: number, mail: ParsedMail): IntakeMessage {
  const attachments = (mail.attachments ?? [])
    .filter((a) => Buffer.isBuffer(a.content))
    .map((a) => ({
      filename: a.filename ?? '',
      mimeType: a.contentType || 'application/octet-stream',
      bytes: a.content as Buffer,
    }));
  return {
    uid,
    messageId: mail.messageId ?? '',
    from: mail.from?.text ?? '',
    subject: mail.subject ?? '',
    date: (mail.date ?? new Date()).toISOString(),
    text: mail.text ?? '',
    attachments,
  };
}

registerIntakeProvider('imap', imapProvider);
