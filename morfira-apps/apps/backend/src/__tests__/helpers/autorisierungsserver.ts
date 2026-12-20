import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * An in-process authorization server for the Authorization Code tests (ADR 0442) — real HTTP,
 * so that the path through `guardedFetch` is checked too. It checks what a real one checks: PKCE (`S256`),
 * redirect URI, client authentication, code only once; it rotates refresh tokens and detects one
 * used twice (then `invalid_grant` and the whole family revoked, RFC 9700 section 4.14).
 *
 * The test plays the browser step itself: It reads the authorization URL and has `gibCode` issue a
 * code for the challenge and redirect URI — like a provider where the
 * human has consented.
 */

export interface AsOptionen {
  clientId: string;
  /** Missing ⇒ public client (only `client_id`). */
  clientSecret?: string;
  rotieren?: boolean;
  /** Issue a refresh token? (Google without `access_type=offline`: no) */
  mitErneuerung?: boolean;
  /** `id_token` with this `aud` (default: the client ID). */
  idTokenAud?: string;
  /** `iss` in the `id_token` (default: its own address). */
  idTokenIss?: string;
  lebensdauerS?: number;
  /**
   * Redirect URIs registered with the provider. If set, `gibCode` issues a code for no other one
   * — like an honest provider (finding M1).
   */
  registrierteRueckrufe?: string[];
}

interface CodeEintrag {
  challenge: string;
  redirectUri: string;
  benutzt: boolean;
}

export interface Autorisierungsserver {
  url: string;
  /** Alle Anfragen an `/token`, gelesen. */
  tokenAnfragen: Array<{ form: URLSearchParams; authorization?: string }>;
  widerrufen: string[];
  apiAnfragen: Array<{ authorization?: string }>;
  /** Every request, raw: method, path, `Authorization` header, body. */
  alle: string[];
  gibCode(challenge: string, redirectUri: string): string;
  /** Hold back the next response from `/token` for this long. */
  verzoegerung: number;
  /** Answer the next n responses from `/token` with 500. */
  fehlerAntworten: number;
  /** Invalidate all access tokens (the API then answers 401). */
  zugriffEntwerten(): void;
  /** Invalidate all refresh tokens (revocation at the provider). */
  erneuerungEntwerten(): void;
  gueltigeErneuerung(): string[];
  close(): Promise<void>;
}

function b64url(s: string | Buffer): string {
  return Buffer.from(s)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function lies(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const teile: Buffer[] = [];
    req.on('data', (c: Buffer) => teile.push(c));
    req.on('end', () => resolve(Buffer.concat(teile).toString('utf8')));
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export async function starteAutorisierungsserver(o: AsOptionen): Promise<Autorisierungsserver> {
  const codes = new Map<string, CodeEintrag>();
  const zugriff = new Set<string>();
  const erneuerung = new Set<string>();
  /** Refresh tokens already rotated (used up) — a second use revokes everything. */
  const verbraucht = new Set<string>();
  let n = 0;

  const as: Autorisierungsserver = {
    url: '',
    tokenAnfragen: [],
    widerrufen: [],
    apiAnfragen: [],
    alle: [],
    verzoegerung: 0,
    fehlerAntworten: 0,
    gibCode(challenge, redirectUri) {
      if (o.registrierteRueckrufe && !o.registrierteRueckrufe.includes(redirectUri)) {
        throw new Error(`redirect_uri not registered: ${redirectUri}`);
      }
      const code = `code-${b64url(randomBytes(12))}`;
      codes.set(code, { challenge, redirectUri, benutzt: false });
      return code;
    },
    zugriffEntwerten() {
      zugriff.clear();
    },
    erneuerungEntwerten() {
      erneuerung.clear();
    },
    gueltigeErneuerung() {
      return [...erneuerung];
    },
    close: () => new Promise((r) => server.close(() => r())),
  };

  const ausgeben = (mitIdToken: boolean): Record<string, unknown> => {
    n += 1;
    const access = `zugriff-${n}-${b64url(randomBytes(9))}`;
    zugriff.add(access);
    const body: Record<string, unknown> = {
      access_token: access,
      token_type: 'Bearer',
      expires_in: o.lebensdauerS ?? 3600,
    };
    if (o.mitErneuerung !== false) {
      const refresh = `erneuerung-${n}-${b64url(randomBytes(9))}`;
      erneuerung.add(refresh);
      body['refresh_token'] = refresh;
    }
    if (mitIdToken) {
      const nutzlast = {
        iss: o.idTokenIss ?? as.url,
        aud: o.idTokenAud ?? o.clientId,
        sub: 'konto-4711',
        name: 'Erika Mustermann',
        email: 'erika@example.org',
      };
      body['id_token'] = `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify(nutzlast))}.`;
    }
    return body;
  };

  const clientOk = (form: URLSearchParams, authorization: string | undefined): boolean => {
    if (o.clientSecret === undefined) return form.get('client_id') === o.clientId;
    if (authorization?.startsWith('Basic ')) {
      const [id, secret] = Buffer.from(authorization.slice(6), 'base64').toString().split(':');
      return (
        decodeURIComponent(id ?? '') === o.clientId &&
        decodeURIComponent(secret ?? '') === o.clientSecret
      );
    }
    return form.get('client_id') === o.clientId && form.get('client_secret') === o.clientSecret;
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const pfad = (req.url ?? '').split('?')[0];
      const authorization = req.headers['authorization'];
      const roh = await lies(req);
      as.alle.push(`${req.method} ${req.url} ${authorization ?? ''} ${roh}`);
      if (pfad === '/token') {
        const form = new URLSearchParams(roh);
        as.tokenAnfragen.push({ form, ...(authorization ? { authorization } : {}) });
        if (as.verzoegerung > 0) await new Promise((r) => setTimeout(r, as.verzoegerung));
        if (as.fehlerAntworten > 0) {
          as.fehlerAntworten -= 1;
          json(res, 500, { error: 'server_error' });
          return;
        }
        if (!clientOk(form, authorization)) {
          json(res, 401, { error: 'invalid_client' });
          return;
        }
        const grant = form.get('grant_type');
        if (grant === 'authorization_code') {
          const c = codes.get(form.get('code') ?? '');
          if (!c || c.benutzt) {
            json(res, 400, { error: 'invalid_grant', error_description: 'code unknown or used' });
            return;
          }
          c.benutzt = true;
          if (c.redirectUri !== form.get('redirect_uri')) {
            json(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
            return;
          }
          const ch = b64url(
            createHash('sha256')
              .update(form.get('code_verifier') ?? '')
              .digest()
          );
          if (ch !== c.challenge) {
            json(res, 400, {
              error: 'invalid_grant',
              error_description: 'PKCE verification failed',
            });
            return;
          }
          json(res, 200, ausgeben(true));
          return;
        }
        if (grant === 'refresh_token') {
          const r = form.get('refresh_token') ?? '';
          if (verbraucht.has(r)) {
            // Reuse of a rotated token: revoke the whole family.
            erneuerung.clear();
            json(res, 400, { error: 'invalid_grant', error_description: 'refresh token reused' });
            return;
          }
          if (!erneuerung.has(r)) {
            json(res, 400, { error: 'invalid_grant', error_description: 'refresh token invalid' });
            return;
          }
          if (o.rotieren !== false) {
            erneuerung.delete(r);
            verbraucht.add(r);
            json(res, 200, ausgeben(false));
          } else {
            const body = ausgeben(false);
            // Without rotation the old one stays valid; the provider does not send a new one.
            if (typeof body['refresh_token'] === 'string') erneuerung.delete(body['refresh_token']);
            delete body['refresh_token'];
            json(res, 200, body);
          }
          return;
        }
        json(res, 400, { error: 'unsupported_grant_type' });
        return;
      }
      if (pfad === '/revoke') {
        const form = new URLSearchParams(roh);
        const t = form.get('token') ?? '';
        as.widerrufen.push(t);
        erneuerung.delete(t);
        res.writeHead(200);
        res.end();
        return;
      }
      if (pfad?.startsWith('/api/')) {
        as.apiAnfragen.push({ ...(authorization ? { authorization } : {}) });
        const t = (authorization ?? '').replace(/^Bearer /, '');
        if (!zugriff.has(t)) {
          json(res, 401, { error: 'invalid_token' });
          return;
        }
        json(res, 200, [{ ok: true }]);
        return;
      }
      res.writeHead(404);
      res.end();
    })();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  as.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return as;
}
