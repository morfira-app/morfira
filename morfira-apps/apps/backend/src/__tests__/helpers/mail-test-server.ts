import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import { TEST_TLS } from './test-tls.js';

/**
 * Small in-process mail servers for the tests of the mail sign-in (ADR 0438) — just enough IMAP and
 * SMTP that the **real** libraries (`imapflow`, `nodemailer`) log in and do their work. They really
 * accept the SASL login and check it: `XOAUTH2` (decoded:
 * `user=…^Aauth=Bearer …^A^A`), for IMAP additionally `LOGIN`, for SMTP `AUTH PLAIN`.
 *
 * - **TLS** (`tls`): `'implicit'` (encrypted right away), `'starttls'` (plaintext, upgrade via
 *   `STARTTLS`) or `'none'` (no TLS, no `STARTTLS` offered). Certificate: `test-tls.ts`.
 *   Each login records whether it arrived encrypted.
 * - **Rejection** (`reject`): `'challenge'` like Google/Dovecot (first an encoded JSON response, after
 *   the client's empty line the error) or `'direct'` as in Microsoft's example (`535 5.7.3 …`
 *   or `NO AUTHENTICATE failed.` immediately).
 * - Plus the quirks of real servers from the acceptance test: line limit (`maxLine`, Dovecot: `500 5.5.2
 *   Line too long`), connection drop after the error response (`closeAfterChallenge`, Dovecot 2.3),
 *   a server that repeats the token or the whole encoded login in its response (`echo`).
 *
 * The logins (`logins`) and everything that arrived (`received`, decrypted after the upgrade) are
 * recorded — so a test can say which token arrived and whether there was a login line at all.
 */

export type TlsArt = 'implicit' | 'starttls' | 'none';

export interface MailLogin {
  mechanism: 'XOAUTH2' | 'LOGIN' | 'PLAIN';
  user: string;
  /** The bearer token for `XOAUTH2`, the password otherwise. */
  secret: string;
  accepted: boolean;
  /** Did the login arrive over an encrypted connection? */
  secure: boolean;
  /** SMTP: one or two lines (`AUTH XOAUTH2 <b64>` or `AUTH XOAUTH2`, `334`, `<b64>`). */
  form?: 'einzeilig' | 'zweizeilig';
}

export interface MailTestServer {
  port: number;
  logins: MailLogin[];
  /** How many connections the server accepted. */
  connections: number;
  /** For SMTP: the accepted messages (raw). */
  messages: string[];
  /** All lines that clients sent (after an upgrade the decrypted ones). */
  received: string[];
  close: () => Promise<void>;
}

/** Decides per login: accept or reject. */
export type Accept = (login: Omit<MailLogin, 'accepted' | 'secure' | 'form'>) => boolean;

export interface ServerOptionen {
  tls?: TlsArt;
  reject?: 'challenge' | 'direct';
  /** Does the server repeat the token (`token`) or the encoded login (`b64`) in its rejection? */
  echo?: 'token' | 'b64';
}

/** The JSON response with which a server rejects an `XOAUTH2` login (Google/Dovecot form). */
export const XOAUTH2_FEHLER = {
  status: '401',
  schemes: 'bearer',
  scope: 'https://outlook.office365.com/.default',
};
const CHALLENGE = Buffer.from(JSON.stringify(XOAUTH2_FEHLER)).toString('base64');

function decodeXoauth2(b64: string): { user: string; token: string } | null {
  // Exactly the form `user=<user>^Aauth=Bearer <token>^A^A` (^A = 0x01), otherwise it counts as broken.
  const teile = Buffer.from(b64, 'base64').toString('utf8').split('\u0001');
  const [user, auth, leer1, leer2, ...rest] = teile;
  if (rest.length > 0 || leer1 !== '' || leer2 !== '') return null;
  if (!user?.startsWith('user=') || !auth?.startsWith('auth=Bearer ')) return null;
  return { user: user.slice('user='.length), token: auth.slice('auth=Bearer '.length) };
}

/** A connection whose socket switches on upgrade. */
interface Leitung {
  write: (s: string) => void;
  secure: () => boolean;
  /** STARTTLS: read and write encrypted from now on. */
  upgrade: () => void;
  end: () => void;
  destroy: () => void;
}

function listen(
  tlsArt: TlsArt,
  handler: (
    leitung: Leitung,
    state: MailTestServer,
    onLine: (f: (l: string) => void) => void
  ) => void
): Promise<MailTestServer> {
  const sockets = new Set<Socket>();
  const state: MailTestServer = {
    port: 0,
    logins: [],
    connections: 0,
    messages: [],
    received: [],
    close: () => Promise.resolve(),
  };
  const server: Server = createServer((roh) => {
    state.connections += 1;
    sockets.add(roh);
    roh.on('close', () => sockets.delete(roh));
    roh.on('error', () => undefined);
    let sock: Socket = roh;
    let verschluesselt = false;
    let zeilen: (l: string) => void = () => undefined;
    let buf = '';
    const lesen = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        state.received.push(line);
        zeilen(line);
      }
    };
    const wechsle = () => {
      sock.removeAllListeners('data');
      const sicher = new TLSSocket(sock, {
        isServer: true,
        key: TEST_TLS.key,
        cert: TEST_TLS.cert,
      });
      sicher.on('error', () => undefined);
      sicher.on('data', lesen);
      sock = sicher;
      verschluesselt = true;
    };
    if (tlsArt === 'implicit') wechsle();
    else roh.on('data', lesen);
    const leitung: Leitung = {
      write: (s) => sock.write(s),
      secure: () => verschluesselt,
      upgrade: wechsle,
      end: () => sock.end(),
      destroy: () => sock.destroy(),
    };
    handler(leitung, state, (f) => (zeilen = f));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      state.port = (server.address() as AddressInfo).port;
      state.close = () =>
        new Promise<void>((done) => {
          for (const s of sockets) s.destroy();
          server.close(() => done());
        });
      resolve(state);
    });
  });
}

/**
 * IMAP: greeting with capabilities, `STARTTLS` (if offered), `AUTHENTICATE XOAUTH2` (if
 * `oauth`), otherwise `LOGIN`; after that an empty mailbox is enough (`EXAMINE`, `UID FETCH`, `LOGOUT`);
 * unknown commands get `OK`. `bad`: `BAD` for every `AUTHENTICATE` (protocol error).
 */
export function startImapServer(
  accept: Accept,
  {
    oauth = true,
    tls = 'implicit',
    reject = 'challenge',
    echo,
    bad = false,
  }: ServerOptionen & { oauth?: boolean; bad?: boolean } = {}
): Promise<MailTestServer> {
  return listen(tls, (leitung, state, onLine) => {
    let pendingAuth: { tag: string; token: string; b64: string } | null = null;
    const caps = () =>
      `IMAP4rev1${tls === 'starttls' && !leitung.secure() ? ' STARTTLS' : ''}${oauth ? ' AUTH=XOAUTH2' : ''}`;
    const send = (s: string) => leitung.write(s);
    const echoText = (token: string, b64: string) =>
      echo === 'token' ? ` (token ${token} rejected)` : echo === 'b64' ? ` (${b64})` : '';
    send(`* OK [CAPABILITY ${caps()}] Morfira test IMAP ready\r\n`);
    onLine((line) => {
      if (pendingAuth) {
        // The empty line ends the rejected SASL exchange.
        const p = pendingAuth;
        pendingAuth = null;
        send(
          `${p.tag} NO [AUTHENTICATIONFAILED] AUTHENTICATE failed.${echoText(p.token, p.b64)}\r\n`
        );
        return;
      }
      const [tag = '*', cmdRaw = '', ...args] = line.split(' ');
      const cmd = cmdRaw.toUpperCase();
      if (cmd === 'CAPABILITY') {
        send(`* CAPABILITY ${caps()}\r\n${tag} OK CAPABILITY completed\r\n`);
      } else if (cmd === 'STARTTLS' && tls === 'starttls' && !leitung.secure()) {
        send(`${tag} OK Begin TLS negotiation now\r\n`);
        leitung.upgrade();
      } else if (cmd === 'AUTHENTICATE' && (args[0] ?? '').toUpperCase() === 'XOAUTH2') {
        const b64 = args[1] ?? '';
        if (bad) {
          send(`${tag} BAD Invalid SASL argument ${b64}\r\n`);
          return;
        }
        const decoded = decodeXoauth2(b64);
        const login = {
          mechanism: 'XOAUTH2' as const,
          user: decoded?.user ?? '',
          secret: decoded?.token ?? '',
        };
        const ok = decoded !== null && accept(login);
        state.logins.push({ ...login, accepted: ok, secure: leitung.secure() });
        if (ok) {
          send(`${tag} OK [CAPABILITY IMAP4rev1] AUTHENTICATE completed.\r\n`);
        } else if (reject === 'direct') {
          send(`${tag} NO AUTHENTICATE failed.${echoText(login.secret, b64)}\r\n`);
        } else {
          pendingAuth = { tag, token: login.secret, b64 };
          send(`+ ${CHALLENGE}\r\n`);
        }
      } else if (cmd === 'LOGIN') {
        const unq = (s: string | undefined) => (s ?? '').replace(/^"|"$/g, '');
        const login = { mechanism: 'LOGIN' as const, user: unq(args[0]), secret: unq(args[1]) };
        const ok = accept(login);
        state.logins.push({ ...login, accepted: ok, secure: leitung.secure() });
        send(
          ok
            ? `${tag} OK [CAPABILITY IMAP4rev1] LOGIN completed\r\n`
            : `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n`
        );
      } else if (cmd === 'EXAMINE' || cmd === 'SELECT') {
        send(
          '* FLAGS (\\Seen)\r\n* 0 EXISTS\r\n* 0 RECENT\r\n' +
            '* OK [UIDVALIDITY 42] UIDs valid\r\n* OK [UIDNEXT 1] Predicted next UID\r\n' +
            `${tag} OK [READ-ONLY] ${cmd} completed\r\n`
        );
      } else if (cmd === 'LOGOUT') {
        send(`* BYE Logging out\r\n${tag} OK LOGOUT completed\r\n`);
        leitung.end();
      } else {
        send(`${tag} OK ${cmd} completed\r\n`);
      }
    });
  });
}

/**
 * SMTP: `EHLO` with `STARTTLS` (if offered) and `AUTH …`, the login in one or two lines, then
 * `MAIL`/`RCPT`/`DATA`/`QUIT`. `auth`: the offered mechanisms (`null` = no `AUTH` at all).
 */
export function startSmtpServer(
  accept: Accept,
  {
    tls = 'implicit',
    reject = 'challenge',
    echo,
    auth = 'XOAUTH2 PLAIN',
    maxLine,
    closeAfterChallenge = false,
    syntaxErrorOnInitialResponse = false,
    authSyntaxError = false,
  }: ServerOptionen & {
    auth?: string | null;
    /** Longer lines are answered by the server with `500 5.5.2 Line too long` (Dovecot). */
    maxLine?: number;
    /** After the error response and the client's empty line, close the connection (Dovecot 2.3). */
    closeAfterChallenge?: boolean;
    /** Reject `AUTH XOAUTH2 <b64>` in one line with `501` (server without SASL-IR). */
    syntaxErrorOnInitialResponse?: boolean;
    /** Answer every `AUTH XOAUTH2` with `501 5.5.2 Syntax error` (protocol error). */
    authSyntaxError?: boolean;
  } = {}
): Promise<MailTestServer> {
  return listen(tls, (leitung, state, onLine) => {
    let warteAufAnmeldung = false;
    let pendingAuth: { token: string; b64: string } | null = null;
    let inData = false;
    let data: string[] = [];
    const send = (s: string) => leitung.write(s);
    const echoText = (token: string, b64: string) =>
      echo === 'token' ? ` bad token ${token}` : echo === 'b64' ? ` for ${b64}` : '';

    const pruefe = (b64: string, form: 'einzeilig' | 'zweizeilig') => {
      const decoded = decodeXoauth2(b64);
      const login = {
        mechanism: 'XOAUTH2' as const,
        user: decoded?.user ?? '',
        secret: decoded?.token ?? '',
      };
      const ok = decoded !== null && accept(login);
      state.logins.push({ ...login, accepted: ok, secure: leitung.secure(), form });
      if (ok) send('235 2.7.0 Authentication successful\r\n');
      else if (reject === 'direct') {
        send(`535 5.7.3 Authentication unsuccessful${echoText(login.secret, b64)}\r\n`);
      } else {
        pendingAuth = { token: login.secret, b64 };
        send(`334 ${CHALLENGE}\r\n`);
      }
    };

    send('220 morfira-test ESMTP ready\r\n');
    onLine((line) => {
      if (inData) {
        if (line === '.') {
          inData = false;
          state.messages.push(data.join('\r\n'));
          data = [];
          send('250 2.0.0 OK queued\r\n');
        } else {
          data.push(line);
        }
        return;
      }
      // The limit applies to command lines; the SASL response on the following line may be longer
      // (RFC 4954 section 4 — Dovecot behaved that way in the acceptance test too).
      if (!warteAufAnmeldung && maxLine !== undefined && line.length + 2 > maxLine) {
        warteAufAnmeldung = false;
        send('500 5.5.2 Line too long\r\n');
        return;
      }
      if (pendingAuth) {
        const p = pendingAuth;
        pendingAuth = null;
        if (closeAfterChallenge) {
          leitung.destroy();
          return;
        }
        send(`535 5.7.3 Authentication unsuccessful${echoText(p.token, p.b64)}\r\n`);
        return;
      }
      if (warteAufAnmeldung) {
        warteAufAnmeldung = false;
        pruefe(line, 'zweizeilig');
        return;
      }
      const [cmdRaw = '', ...args] = line.split(' ');
      const cmd = cmdRaw.toUpperCase();
      if (cmd === 'EHLO' || cmd === 'HELO') {
        const zeilen = ['250-morfira-test'];
        if (tls === 'starttls' && !leitung.secure()) zeilen.push('250-STARTTLS');
        if (auth !== null) zeilen.push(`250-AUTH ${auth}`);
        zeilen.push('250 8BITMIME');
        send(`${zeilen.join('\r\n')}\r\n`);
      } else if (cmd === 'STARTTLS' && tls === 'starttls' && !leitung.secure()) {
        send('220 2.0.0 Ready to start TLS\r\n');
        leitung.upgrade();
      } else if (cmd === 'AUTH' && (args[0] ?? '').toUpperCase() === 'XOAUTH2') {
        if (authSyntaxError) {
          send('501 5.5.2 Syntax error in parameters\r\n');
        } else if (args[1] === undefined) {
          warteAufAnmeldung = true;
          send('334 \r\n');
        } else if (syntaxErrorOnInitialResponse) {
          send('501 5.5.4 Initial response not supported\r\n');
        } else {
          pruefe(args[1], 'einzeilig');
        }
      } else if (cmd === 'AUTH' && (args[0] ?? '').toUpperCase() === 'PLAIN') {
        const [, user = '', pass = ''] = Buffer.from(args[1] ?? '', 'base64')
          .toString('utf8')
          .split('\0');
        const login = { mechanism: 'PLAIN' as const, user, secret: pass };
        const ok = accept(login);
        state.logins.push({ ...login, accepted: ok, secure: leitung.secure() });
        send(ok ? '235 2.7.0 Authentication successful\r\n' : '535 5.7.8 Bad credentials\r\n');
      } else if (cmd === 'AUTH') {
        send('504 5.5.4 Unrecognized authentication type\r\n');
      } else if (cmd === 'MAIL' || cmd === 'RCPT' || cmd === 'RSET' || cmd === 'NOOP') {
        send('250 2.1.0 OK\r\n');
      } else if (cmd === 'DATA') {
        inData = true;
        send('354 Go ahead\r\n');
      } else if (cmd === 'QUIT') {
        send('221 2.0.0 Bye\r\n');
        leitung.end();
      } else {
        send('502 5.5.2 Command not implemented\r\n');
      }
    });
  });
}
