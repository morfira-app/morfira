import { isOAuth2UserRequest, openOAuth2Session } from './http-connectors/auth.js';
import type { OAuth2TokenSession, OAuth2TokenSource } from './http-connectors/auth.js';
import {
  getOAuth2AccessToken,
  reportRejectedOAuth2Token,
} from './http-connectors/oauth2-client.js';
import type { MailTokenOwner, OAuth2ClientRequest } from './http-connectors/oauth2-client.js';

/**
 * OAuth2 on the mail paths (ADR 0438): document intake over IMAP and sending over SMTP optionally
 * sign in with an access token obtained through client credentials (SASL `XOAUTH2`). The token comes
 * from **the same** store as for the HTTP connector (ADR 0435) — with its own owner in the key, so
 * mail and connector tokens never share an entry.
 *
 * This file holds only what both mail paths have in common: the token source, the rule "rejected ⇒
 * once with a fresh token, never a loop", and reading the server's reply. How the token reaches the
 * server is each path's own business (`imapflow` via `auth.accessToken`, SMTP sending via its own
 * `XOAUTH2` flow in `email.ts`).
 */

/** The token source of the mail paths: the in-process store, owned by the channel or by sending. */
export function mailTokenSource(
  owner: MailTokenOwner,
  {
    allowHosts,
    freshToken = false,
  }: { allowHosts?: string[] | undefined; freshToken?: boolean } = {}
): OAuth2TokenSource {
  const scope = { mail: owner, allowHosts };
  // Only the first fetch may be forced (test button, test mail: show the current state).
  let erzwingen = freshToken;
  return {
    token: (req) => {
      const force = erzwingen;
      erzwingen = false;
      // Mail only knows client credentials (ADR 0438); there is no connected account (ADR 0442) here.
      if (isOAuth2UserRequest(req))
        return Promise.reject(new Error('mail: oauth2_user is not supported'));
      return getOAuth2AccessToken(req, scope, { force });
    },
    rejected: (req, sent) =>
      isOAuth2UserRequest(req) ? 'keep' : reportRejectedOAuth2Token(req, sent, scope),
  };
}

/**
 * Opens the token session of a mail path — the first token is fetched right away; if that fails, it
 * throws `OAuth2TokenError` **before** the mail server was contacted (its own stage in every message).
 */
export function openMailTokenSession(
  req: OAuth2ClientRequest,
  owner: MailTokenOwner,
  opts: { allowHosts?: string[] | undefined; freshToken?: boolean } = {}
): Promise<OAuth2TokenSession> {
  return openOAuth2Session(req, mailTokenSource(owner, opts));
}

/** What a mail server says about a rejected sign-in — readable, short, without a token. */
export interface MailServerAnswer {
  /** The server's reply line (`NO …`, `535 5.7.3 …`). */
  text?: string;
  /** From the encoded `XOAUTH2` reply (base64 JSON): `status`, `schemes`, `scope`. */
  status?: string;
  schemes?: string;
  scope?: string;
}

/**
 * The mail server **rejected** the sign-in (`imap`: `NO` on `AUTHENTICATE`; `smtp`: `535`, a `5.7.x`
 * code or the encoded error reply `334 <base64-JSON>`) — the "sign-in" stage, as opposed to a failed
 * token fetch (`OAuth2TokenError`, "token" stage) and to a protocol or capability error
 * (`MailProtocolError`). Only it can be down to a token; only after it is a token discarded from the
 * store and retried once with a fresh one.
 */
export class MailLoginRejectedError extends Error {
  constructor(
    public readonly protocol: 'imap' | 'smtp',
    public readonly host: string,
    public readonly server: MailServerAnswer,
    /** `false` where the library appends the reply line to the message itself (nodemailer). */
    textInMessage = true
  ) {
    super(
      mailMessage(
        `${protocol.toUpperCase()} login rejected by ${host}`,
        textInMessage ? server : { ...server, text: undefined }
      )
    );
    this.name = 'MailLoginRejectedError';
  }
}

/** Why the sign-in did not happen without the token being at fault — the UI translates the kind. */
export type MailProtokollArt =
  /** No encrypted connection: no TLS, no STARTTLS — over which a bearer token could go. */
  | 'no_tls'
  /** The server does not offer `XOAUTH2`/`OAUTHBEARER` (`angeboten`: what it does offer). */
  | 'no_oauth_mechanism'
  /** The server does not understand the command line (`500`/`501`/`504`, IMAP `BAD`); `server.text` says what. */
  | 'server_reply';

const PROTOKOLL_SATZ: Record<MailProtokollArt, string> = {
  no_tls:
    'TLS is required to send an OAuth2 access token, and the connection could not be encrypted — nothing was sent',
  no_oauth_mechanism:
    'the server offers no OAuth mechanism (XOAUTH2/OAUTHBEARER) — nothing was sent',
  server_reply: 'the server did not accept the sign-in command',
};

/**
 * The sign-in did not happen at all, and that is **not** down to the token: the server offers no
 * `XOAUTH2`/`OAUTHBEARER`, does not understand the command line (`500`/`501`/`504`, IMAP `BAD`), or
 * there is no encrypted connection over which a bearer token could go. Its own stage `protocol` — a
 * token in the store stays untouched, and nobody is sent off to the mailbox permissions.
 *
 * Structured (ADR 0438, final round): `art` says what is missing — the UI builds the sentence in its
 * own language from it; `server` carries **only** what the server said, `detail` the library's
 * reason, `angeboten` the methods the server offers. `message` is the English version for the log.
 */
export class MailProtocolError extends Error {
  public readonly server: MailServerAnswer;
  public readonly detail: string | undefined;
  public readonly angeboten: string | undefined;
  constructor(
    public readonly protocol: 'imap' | 'smtp',
    public readonly host: string,
    public readonly art: MailProtokollArt,
    teile: { server?: MailServerAnswer; detail?: string; angeboten?: string } = {},
    /** `false` where the library appends the reply line to the message itself (nodemailer). */
    textInMessage = true
  ) {
    const server = teile.server ?? {};
    super(
      mailMessage(
        `${protocol.toUpperCase()} sign-in not possible at ${host} — ${PROTOKOLL_SATZ[art]}`,
        {
          ...(textInMessage ? server : { ...server, text: undefined }),
        }
      ) +
        (teile.angeboten !== undefined ? ` (offered: ${teile.angeboten || 'none'})` : '') +
        (teile.detail ? ` (${teile.detail})` : '')
    );
    this.name = 'MailProtocolError';
    this.server = server;
    this.detail = teile.detail;
    this.angeboten = teile.angeboten;
  }
}

/** Why the connection to the mail server did not happen at all — before any sign-in. */
export type MailVerbindungsArt =
  /** The mail server's certificate is not trusted (unknown CA, expired, wrong name). */
  | 'certificate'
  /** Timeout while connecting or during the greeting. */
  | 'timeout'
  /** Host unreachable, not resolvable, connection refused or aborted. */
  | 'unreachable';

const VERBINDUNG_SATZ: Record<MailVerbindungsArt, string> = {
  certificate: 'the certificate of the mail server is not trusted',
  timeout: 'the mail server did not answer in time',
  unreachable: 'the mail server could not be reached',
};

/**
 * The connection to the mail server did not happen (stage `connection`) — independent of the sign-in
 * method, before any sign-in. Not a token problem: nothing is discarded or retried; but a sending
 * path that does not connect at all is exactly the fault the operations check must show. `detail` is
 * the library's reason (e.g. `unable to verify the first certificate`).
 */
export class MailConnectionError extends Error {
  constructor(
    public readonly protocol: 'imap' | 'smtp',
    public readonly host: string,
    public readonly art: MailVerbindungsArt,
    public readonly detail: string | undefined
  ) {
    super(
      `${protocol.toUpperCase()} connection to ${host} failed — ${VERBINDUNG_SATZ[art]}${detail ? ` (${detail})` : ''}`
    );
    this.name = 'MailConnectionError';
  }
}

/** Node/OpenSSL error codes for a certificate that is not trusted. */
const ZERTIFIKAT_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'CERT_UNTRUSTED',
  'CERT_REVOKED',
  'CERT_SIGNATURE_FAILURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'HOSTNAME_MISMATCH',
]);
/** nodemailer overwrites the code (`ESOCKET`) — then only the runtime's text is left. */
const ZERTIFIKAT_TEXT =
  /certificate|self[- ]signed|unable to verify|altnames|does not match certificate/i;
const ZEIT_CODES = new Set(['ETIMEDOUT', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT']);
/** Codes that only exist while connecting — they count in every phase. */
const AUFBAU_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/**
 * Classifies an error of the connection phase — or `null` if it does not belong there. `phase`:
 * `'verbindung'` when the caller knows the error occurred before the sign-in (IMAP `connect()`);
 * otherwise nodemailer's `command === 'CONN'` or a network code decides. Certificate errors always
 * count, also on the STARTTLS upgrade. Never throws.
 */
export function verbindungsFehler(
  err: unknown,
  protocol: 'imap' | 'smtp',
  host: string,
  { phase }: { phase?: 'verbindung' } = {}
): MailConnectionError | null {
  try {
    if (!err || typeof err !== 'object') return null;
    if (
      err instanceof MailConnectionError ||
      err instanceof MailProtocolError ||
      err instanceof MailLoginRejectedError
    ) {
      return null;
    }
    const kette: Record<string, unknown>[] = [];
    for (let e: unknown = err, i = 0; e && typeof e === 'object' && i < 4; i++) {
      kette.push(e as Record<string, unknown>);
      const o = e as { cause?: unknown; _err?: unknown };
      e = o.cause ?? o._err;
    }
    const codes = kette.map((e) => String(e['code'] ?? '')).filter(Boolean);
    const texte = kette.map((e) => String(e['message'] ?? '')).join(' ');
    const detail = serverText((err as { message?: unknown }).message);
    if (codes.some((c) => ZERTIFIKAT_CODES.has(c)) || ZERTIFIKAT_TEXT.test(texte)) {
      return new MailConnectionError(protocol, host, 'certificate', detail);
    }
    const inVerbindung =
      phase === 'verbindung' || (err as { command?: unknown }).command === 'CONN';
    if (codes.some((c) => ZEIT_CODES.has(c)) && inVerbindung) {
      return new MailConnectionError(protocol, host, 'timeout', detail);
    }
    if (inVerbindung || codes.some((c) => AUFBAU_CODES.has(c))) {
      return new MailConnectionError(protocol, host, 'unreachable', detail);
    }
    return null;
  } catch {
    return null;
  }
}

function mailMessage(
  kopf: string,
  s: { [K in keyof MailServerAnswer]?: string | undefined }
): string {
  const teile = [
    s.text,
    s.status ? `status ${s.status}` : '',
    s.schemes ? `schemes ${s.schemes}` : '',
    s.scope ? `scope ${s.scope}` : '',
  ].filter(Boolean);
  return `${kopf}${teile.length > 0 ? ` — ${teile.join('; ')}` : ''}`;
}

// ── Redaction: no token, no secret in any text that leaves the mail path ────────────────────────

/** Anything shorter is not redacted — such a short piece would be a chance hit rather than a secret. */
const MIN_FORM = 8;
/** A base64 run this long in a server text is no longer a sentence but a data block. */
const BASE64_LAUF = /[A-Za-z0-9+/]{40,}={0,2}/g;

/**
 * The forms in which a secret (access token, client secret, the whole sign-in line) can appear in a
 * text: raw, as base64 in full and — because it can start at any position in a longer encoded line —
 * as base64 in all three alignments (without the edge characters, which depend on the neighboring
 * bytes). Longest first, so a partial form never cuts a longer one apart.
 */
export function geheimnisFormen(...werte: (string | undefined)[]): string[] {
  const formen = new Set<string>();
  for (const wert of werte) {
    if (!wert || wert.length < MIN_FORM) continue;
    const bytes = Buffer.from(wert, 'utf8');
    formen.add(wert);
    formen.add(bytes.toString('base64'));
    for (let k = 0; k < 3; k++) {
      let b64 = Buffer.concat([Buffer.alloc(k), bytes]).toString('base64');
      b64 = b64.slice(k === 0 ? 0 : k + 1).replace(/=+$/, '');
      if ((k + bytes.length) % 3 !== 0) b64 = b64.slice(0, -1);
      if (b64.length >= MIN_FORM) formen.add(b64);
    }
  }
  return [...formen].sort((x, y) => y.length - x.length);
}

/** Replaces every form with `***`. Never throws. */
export function tilgeText(text: string, formen: readonly string[]): string {
  let out = text;
  for (const f of formen) if (f && out.includes(f)) out = out.split(f).join('***');
  return out;
}

/** Second line of defense: shorten long base64 runs in a server text — also ones we do not know. */
function kuerzeBase64(text: string): string {
  return text.replace(BASE64_LAUF, (m) => `[base64 ${m.length}]`);
}

/**
 * Server text for a message: one line, printable, shortened — secrets redacted in all their forms,
 * long base64 runs abbreviated. No server repeats a token on purpose; a message we pass on, we check
 * anyway.
 */
export function serverText(
  raw: unknown,
  formen: readonly string[] = [],
  max = 300
): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const einzeilig = Array.from(raw, (ch) => {
    const c = ch.charCodeAt(0);
    return c < 0x20 || (c >= 0x7f && c <= 0x9f) ? ' ' : ch;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const out = kuerzeBase64(tilgeText(einzeilig, formen));
  if (!out) return undefined;
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/** Replace a property without throwing (a `DOMException` does not let `message` be assigned). */
function setze(o: object, key: string, value: string): boolean {
  try {
    const alt = Object.getOwnPropertyDescriptor(o, key);
    Object.defineProperty(o, key, {
      value,
      writable: true,
      configurable: true,
      enumerable: alt?.enumerable ?? false,
    });
    return (o as Record<string, unknown>)[key] === value;
  } catch {
    return false;
  }
}

/**
 * Sanitizes an error object of the mail paths **before** it leaves them: message, `response`, every
 * other string property, nested objects (`server`, `oauthError`) and the cause chain (`cause`).
 * Secrets are redacted, and in messages and replies long base64 runs are shortened as well (not in
 * the `stack` — it holds paths). **Never throws**: if `message` cannot be replaced, a sanitized
 * replacement error of the same name is returned.
 */
export function bereinigeFehler(err: unknown, formen: readonly string[]): unknown {
  const gesehen = new Set<object>();
  const gehe = (o: unknown, tiefe: number): void => {
    if (!o || typeof o !== 'object' || tiefe > 4 || gesehen.has(o)) return;
    gesehen.add(o);
    let keys: string[];
    try {
      keys = [...new Set([...Object.getOwnPropertyNames(o), 'message', 'stack'])];
    } catch {
      return;
    }
    for (const key of keys) {
      let v: unknown;
      try {
        v = (o as Record<string, unknown>)[key];
      } catch {
        continue;
      }
      if (typeof v === 'string') {
        const neu = key === 'stack' ? tilgeText(v, formen) : kuerzeBase64(tilgeText(v, formen));
        if (neu !== v && !setze(o, key, neu)) {
          try {
            delete (o as Record<string, unknown>)[key];
          } catch {
            /* not deletable — the replacement error below covers `message` */
          }
        }
      } else if (v && typeof v === 'object') {
        gehe(v, tiefe + 1);
      }
    }
  };
  try {
    gehe(err, 0);
    if (err instanceof Error) {
      const msg = String(err.message ?? '');
      const sauber = kuerzeBase64(tilgeText(msg, formen));
      if (msg !== sauber) {
        const ersatz = new Error(sauber);
        ersatz.name = err.name;
        return ersatz;
      }
    }
    return err;
  } catch {
    return new Error('mail error (details withheld: could not be cleaned)');
  }
}

/**
 * Remembers every token a session issues — so the redaction knows what to look for. `formen(…more)`
 * returns the forms of all issued tokens and of the further values (secret).
 */
export function beobachteSitzung(
  session: OAuth2TokenSession,
  /** Mailbox of the sign-in — then the whole `XOAUTH2` line per token also counts as a form. */
  user?: string
): {
  session: OAuth2TokenSession;
  formen: (...weitere: (string | undefined)[]) => string[];
} {
  const tokens = new Set<string>([session.initial]);
  return {
    session: {
      initial: session.initial,
      async next() {
        const t = await session.next();
        tokens.add(t);
        return t;
      },
      async rejected(retry) {
        const t = await session.rejected(retry);
        if (t) tokens.add(t);
        return t;
      },
    },
    formen: (...weitere) =>
      geheimnisFormen(
        ...tokens,
        ...(user ? [...tokens].map((t) => `user=${user}\x01auth=Bearer ${t}\x01\x01`) : []),
        ...weitere
      ),
  };
}

/**
 * The first reply of a SASL `XOAUTH2` sign-in: `user=<user>^Aauth=Bearer <token>^A^A`, base64
 * (Google and Microsoft form; `^A` = 0x01). Only for the wire — the value carries the token.
 */
export function xoauth2InitialResponse(user: string, token: string): string {
  return Buffer.from(`user=${user}\x01auth=Bearer ${token}\x01\x01`, 'utf8').toString('base64');
}

/**
 * When a server rejects an `XOAUTH2` sign-in, it first sends an **encoded** reply (base64 of a JSON
 * object, e.g. `{"status":"401","schemes":"bearer","scope":"…"}`). Made readable, short, only the
 * known fields — `null` if it is not such an object.
 */
export function decodeXoauth2Challenge(
  input: unknown,
  formen: readonly string[] = []
): Pick<MailServerAnswer, 'status' | 'schemes' | 'scope'> | null {
  let obj: unknown = input;
  if (typeof input === 'string') {
    const b64 = input.trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) return null;
    try {
      obj = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const out: Pick<MailServerAnswer, 'status' | 'schemes' | 'scope'> = {};
  for (const k of ['status', 'schemes', 'scope'] as const) {
    const v = typeof o[k] === 'number' ? String(o[k]) : o[k];
    const t = serverText(v, formen, 200);
    if (t) out[k] = t;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Did the mail server reject the sign-in (and can a fresh token change anything)? */
export function isTokenRejection(err: unknown): boolean {
  return err instanceof MailLoginRejectedError;
}

/**
 * One attempt with the current token — if the mail server rejects it, the rule from ADR 0435 decides
 * (`OAuth2TokenSession.rejected`): if it came **from the store**, it is discarded and the attempt
 * repeated **exactly once** with a fresh one; if it was only just fetched (or the cool-down is
 * running), the first rejection stands. If the server also rejects the retry, that is merely noted —
 * no loop, no token fetch per attempt on a permanent rejection. If the new token fetch itself fails,
 * its `OAuth2TokenError` travels on ("token" stage).
 */
export async function withMailToken<T>(
  session: OAuth2TokenSession,
  attempt: (token: string) => Promise<T>
): Promise<T> {
  const token = await session.next();
  try {
    return await attempt(token);
  } catch (err) {
    if (!isTokenRejection(err)) throw err;
    const neu = await session.rejected(true);
    if (neu === null) throw err;
    try {
      return await attempt(neu);
    } catch (err2) {
      if (isTokenRejection(err2)) await session.rejected(false);
      throw err2;
    }
  }
}
