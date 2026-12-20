import { createHash, randomBytes } from 'node:crypto';
import type {
  ConnectorOAuthAccount,
  ConnectorOAuthCompleteInput,
  ConnectorOAuthStart,
  ConnectorOAuthStatus,
  ConnectorOAuthVorschau,
  OAuth2UserAuth,
} from '@morfira/zod-schemas';
import { httpConnectorConfigSchema, OAUTH2_RESERVED_AUTHORIZE_PARAMS } from '@morfira/zod-schemas';
import { resolveTokens } from '@morfira/token-resolver';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import { applyAppVariables } from '../app-variables.js';
import { buildSystemContextTree } from '../context.js';
import { guardedFetch } from '../http-fetch.js';
import { ursprung } from '../oauth.js';
import { decryptSecret, requireMasterKey } from '../secrets/crypto.js';
import { resolveSecretRefs } from '../secrets/index.js';
import {
  mussWertHaben,
  resolveOAuth2Field,
  resolveOAuth2Url,
  resolveOAuth2UserRequest,
} from './auth.js';
import type { OAuth2UserRequest } from './auth.js';
import { callTokenEndpoint, hostOf } from './oauth2-client.js';
import { OAuth2TokenError } from './oauth2-error.js';
import type { OAuth2Fehler } from './oauth2-error.js';
import {
  legeZugriffstokenAb,
  merkeVerbindung,
  oauth2UserStore,
  verschluesseln,
  verwirfZugriffstoken,
} from './oauth2-user.js';
import type { BeendeteVerbindung, OAuth2UserConnection } from './oauth2-user.js';
import { loadHttpConnector } from './service.js';
import type { HttpConnectorRecord } from './service.js';

/**
 * **Connect an account to a connector** (`oauth2_user`, ADR 0442) — start, completion, disconnect
 * and state. Only from Administration, only by a signed-in admin; no assistant tool
 * calls these functions (guard `connector-oauth2-user.test.ts`).
 *
 * Flow: the admin clicks "Verbinden" (Connect) → `startConnect` creates a `state` (random, single-use,
 * ten minutes, bound to connector **and** admin) plus the PKCE verifier (stays on the server) and
 * returns the authorization address → the browser goes to the provider → the provider sends the
 * browser to the **callback page of the UI** (`/oauth/connector-callback`) → this sends
 * `state` and `code` **signed in** to `completeConnect` → only the admin who started it can
 * complete; the code is exchanged via `guardedFetch` without redirect.
 */

/** A started connect process is valid for this long. */
export const STATE_GUELTIG_MS = 10 * 60_000;
/** The path of the callback page in the UI — one address for all connectors. */
export const RUECKRUF_PFAD = '/oauth/connector-callback';
/** How long a revocation may wait — it blocks disconnecting, saving and reconnecting (N3). */
const WIDERRUF_TIMEOUT_MS = 5_000;

/**
 * The callback address of a connector, which the admin enters at the provider — origin from the
 * configuration (never from headers), plus the key of the connector (finding M1): a provider where
 * only the address of **its** connector is registered does not accept the flow of another at all.
 */
export function rueckrufAdresse(schluessel: string): string {
  return `${ursprung()}${RUECKRUF_PFAD}/${encodeURIComponent(schluessel)}`;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A failed connect — `details.grund` (reason) says why; the UI forms the sentence from it. */
export class ConnectorOAuthError extends AppError {
  constructor(
    status: number,
    message: string,
    public readonly grund: string,
    extra: Record<string, unknown> = {}
  ) {
    super(status, 'CONNECTOR_OAUTH_FAILED', message, { grund, ...extra });
    this.name = 'ConnectorOAuthError';
  }
}

/** Throws `invalid_descriptor` with the path of the first finding if the declaration is invalid. */
function pruefeGespeicherteDeklaration(config: unknown): void {
  const geprueft = httpConnectorConfigSchema.safeParse(config);
  if (geprueft.success) return;
  const pfad = (geprueft.error.issues[0]?.path ?? []).map(String);
  throw new ConnectorOAuthError(
    400,
    `The stored connector settings are invalid (${pfad.join('.') || 'config'}) — edit and save the connector`,
    'invalid_descriptor',
    { path: pfad }
  );
}

/** Load the connector — also inactive (an imported one is first connected, then switched on). */
async function ladeOAuth2UserConnector(
  connectorId: number
): Promise<{ connector: HttpConnectorRecord; auth: OAuth2UserAuth }> {
  const besitzer = await pool.query<{ app_id: number | null; config: unknown }>(
    'SELECT app_id, config FROM app.application_http_connector WHERE id = $1',
    [connectorId]
  );
  if (besitzer.rows.length === 0) {
    throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
  }
  // If the stored declaration is invalid (e.g. a revocation address on a foreign origin from
  // stock before this rule), connecting says which field — not just "invalid descriptor".
  pruefeGespeicherteDeklaration(besitzer.rows[0]!.config);
  const connector = await loadHttpConnector(besitzer.rows[0]!.app_id, connectorId, {
    activeOnly: false,
  });
  const auth = connector.config.auth;
  if (auth.kind !== 'oauth2_user') {
    throw new ConnectorOAuthError(
      400,
      'This connector does not use OAuth2 with a connected account (auth.kind oauth2_user)',
      'wrong_kind'
    );
  }
  return { connector, auth };
}

/**
 * The resolver in the context of the **owner** (like the test button): secrets from their stock,
 * `${app.…}` from the variables of the owning app, a global connector without app variables.
 */
async function besitzerAufloeser(
  connector: HttpConnectorRecord,
  username: string
): Promise<(raw: string) => Promise<string>> {
  const context = buildSystemContextTree({ appId: connector.appId ?? 0, username, isAdmin: true });
  if (connector.appId !== null) await applyAppVariables(context, connector.appId);
  const secretScope = connector.appId ?? undefined;
  return async (raw) => resolveTokens(await resolveSecretRefs(raw, secretScope), context, true);
}

interface AufgeloesteAutorisierung {
  authorizeUrl: string;
  clientId: string;
  scope: string;
  authorizeParams: Record<string, string>;
  request: OAuth2UserRequest;
  revocationUrl: string | null;
  issuer: string | null;
}

async function loeseAuf(
  auth: OAuth2UserAuth,
  resolve: (raw: string) => Promise<string>
): Promise<AufgeloesteAutorisierung> {
  // Addresses only with a literal origin, substituted values encoded (finding M2).
  const authorizeUrl = await resolveOAuth2Url(auth.authorizeUrl, 'authorizeUrl', resolve, false);
  mussWertHaben(authorizeUrl, auth.authorizeUrl, 'authorizeUrl');
  const revocationUrl = auth.revocationUrl
    ? await resolveOAuth2Url(auth.revocationUrl, 'revocationUrl', resolve, true)
    : null;
  const issuer = auth.issuer ? await resolveOAuth2Url(auth.issuer, 'issuer', resolve, false) : null;
  const scope = auth.scope ? await resolveOAuth2Field(auth.scope, 'scope', resolve, false) : '';
  const authorizeParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(auth.authorizeParams ?? {})) {
    authorizeParams[k] = await resolveOAuth2Field(v, `authorizeParams.${k}`, resolve, false);
  }
  const request = await resolveOAuth2UserRequest(auth, resolve);
  // The revocation address gets the renewal token and secret — only on the host to which the admin
  // gives code and secret when connecting anyway (finding N1; the schema checks the templates).
  if (
    revocationUrl !== null &&
    new URL(revocationUrl).origin !== new URL(request.tokenUrl).origin
  ) {
    throw new ConnectorOAuthError(
      400,
      'revocationUrl must have the same scheme, host and port as tokenUrl',
      'revocation_origin'
    );
  }
  return {
    authorizeUrl,
    clientId: request.clientId,
    scope,
    authorizeParams,
    request,
    revocationUrl,
    issuer,
  };
}

/** What a started connect process is bound to: if one of them changes, the `state` no longer applies. */
function fingerabdruck(a: AufgeloesteAutorisierung): string {
  return sha256(
    JSON.stringify([
      a.authorizeUrl,
      a.request.tokenUrl,
      a.clientId,
      a.scope,
      a.revocationUrl,
      a.issuer,
      a.request.clientSecret === undefined,
    ])
  );
}

/** The browser opens only an absolute http(s) address without fragment and without an open placeholder. */
function pruefeAutorisierungsAdresse(url: string): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ConnectorOAuthError(400, 'authorizeUrl is not an absolute address', 'authorize_url');
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.hash || url.includes('${')) {
    throw new ConnectorOAuthError(
      400,
      'authorizeUrl must be an absolute http(s) address without a fragment',
      'authorize_url'
    );
  }
  // What the flow sets itself must not be in the query of the template either (K8).
  const reserviert = OAUTH2_RESERVED_AUTHORIZE_PARAMS as readonly string[];
  if ([...u.searchParams.keys()].some((k) => reserviert.includes(k.toLowerCase()))) {
    throw new ConnectorOAuthError(
      400,
      'authorizeUrl carries a parameter the connect flow sets itself',
      'authorize_url'
    );
  }
  return u;
}

/** An `OAuth2TokenError` on resolving (placeholder, empty reference) as an error of connecting. */
function alsVerbindenFehler(err: unknown): never {
  if (err instanceof OAuth2TokenError) {
    throw new ConnectorOAuthError(400, err.message, 'config', { token: err.info });
  }
  throw err;
}

/**
 * What the confirmation shows before the jump (findings M1, N1, N6) — **without** `state` and without
 * audit entry: only the click on "Weiter zum Anbieter" (Continue to the provider) starts connecting (`startConnect`).
 */
export async function vorschauConnect(
  connectorId: number,
  username: string
): Promise<ConnectorOAuthVorschau> {
  const { connector, auth } = await ladeOAuth2UserConnector(connectorId);
  const resolve = await besitzerAufloeser(connector, username);
  const a = await loeseAuf(auth, resolve).catch(alsVerbindenFehler);
  const url = pruefeAutorisierungsAdresse(a.authorizeUrl);
  return {
    authorizeHost: url.host,
    tokenHost: hostOf(a.request.tokenUrl),
    ...(a.revocationUrl ? { revocationHost: hostOf(a.revocationUrl) } : {}),
    ...(a.issuer ? { issuer: a.issuer } : {}),
    publicClient: a.request.clientSecret === undefined,
    redirectUri: rueckrufAdresse(await oauth2UserStore().rueckrufSchluessel(connectorId)),
  };
}

/**
 * Start connecting: create `state` and PKCE verifier, return the authorization address. An
 * admin, not an agent — the route sits behind `requireAdmin`, and the human's browser is the
 * only way to the provider.
 */
export async function startConnect(
  connectorId: number,
  username: string
): Promise<ConnectorOAuthStart> {
  const { connector, auth } = await ladeOAuth2UserConnector(connectorId);
  const resolve = await besitzerAufloeser(connector, username);
  const a = await loeseAuf(auth, resolve).catch(alsVerbindenFehler);
  const url = pruefeAutorisierungsAdresse(a.authorizeUrl);

  const state = base64Url(randomBytes(32));
  // RFC 7636 section 4.1: 43–128 characters from [A-Za-z0-9-._~] — 48 bytes yield 64.
  const verifier = base64Url(randomBytes(48));
  const challenge = base64Url(createHash('sha256').update(verifier).digest());
  const redirectUri = rueckrufAdresse(await oauth2UserStore().rueckrufSchluessel(connectorId));
  const expiresAt = new Date(Date.now() + STATE_GUELTIG_MS);
  await oauth2UserStore().createState({
    stateHash: sha256(state),
    connectorId,
    username,
    verifierCiphertext: verschluesseln(verifier),
    redirectUri,
    fingerprint: fingerabdruck(a),
    expiresAt,
  });

  // Additional parameters first — what the flow sets itself wins (the schema rejects them anyway).
  for (const [k, v] of Object.entries(a.authorizeParams)) url.searchParams.set(k, v);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', a.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  if (a.scope.trim()) url.searchParams.set('scope', a.scope.trim());
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');

  await audit({
    appId: connector.appId,
    username,
    action: 'oauth_connect_start',
    objectType: 'application_http_connector',
    objectId: connectorId,
    after: { name: connector.name, authorizeHost: url.host, tokenHost: hostOf(a.request.tokenUrl) },
  });
  logger.info({ connectorId, authorizeHost: url.host }, 'oauth2 connect started');
  return {
    authorizeUrl: url.toString(),
    redirectUri,
    expiresAt: expiresAt.toISOString(),
    authorizeHost: url.host,
    tokenHost: hostOf(a.request.tokenUrl),
    publicClient: a.request.clientSecret === undefined,
  };
}

/** Origin and path of an address, without query and fragment — for displays. */
function ohneQuery(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return '';
  }
}

/** The origin of an address — `null` if it is not one. */
function ursprungOderNull(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Base64url JSON of the middle part of a JWT — without signature check (see `kontoAus`). */
function jwtNutzlast(jwt: string): Record<string, unknown> | null {
  const teil = jwt.split('.')[1];
  if (!teil) return null;
  try {
    const json = Buffer.from(teil.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const p = JSON.parse(json) as unknown;
    return p && typeof p === 'object' ? (p as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Bidi control characters (U+200E/F, U+202A–E, U+2066–9): they flipped the display (K3). */
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Text of the provider for display and audit: one line, without control and bidi characters, shortened. */
export function kurz(v: unknown, max = 200): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = Array.from(v.replace(BIDI, ''), (ch) => {
    const c = ch.charCodeAt(0);
    return c < 0x20 || (c >= 0x7f && c <= 0x9f) ? ' ' : ch;
  })
    .join('')
    .trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * "Verbunden als …" (Connected as …) — from the `id_token` of the token response, if the provider sends one (scope
 * `openid`). The signature is not checked: the token came directly from the token address, in a
 * response to our code with our verifier (OIDC Core 3.1.3.7 item 6 allows then trusting the
 * server's TLS check) — `tls` says whether that applied. It must be issued for **our** client
 * (`aud`); otherwise no account. It is displayed as a statement of the provider, not as a
 * verified identity. Without `id_token`: account unknown.
 */
export function kontoAus(
  body: Record<string, unknown>,
  clientId: string,
  tokenUrl: string
): ConnectorOAuthAccount {
  const idToken = body['id_token'];
  if (typeof idToken !== 'string') return { source: 'none' };
  const p = jwtNutzlast(idToken);
  if (!p) return { source: 'none' };
  const aud = p['aud'];
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (!audiences.includes(clientId)) return { source: 'none' };
  const label =
    kurz(p['name']) ?? kurz(p['preferred_username']) ?? kurz(p['email']) ?? kurz(p['sub']);
  const subject = kurz(p['sub']);
  return {
    source: 'id_token',
    ...(label ? { label } : {}),
    ...(subject ? { subject } : {}),
    tls: tokenUrl.startsWith('https://'),
  };
}

/**
 * Complete connecting — called by the callback page, **signed in**: the `state` must be free,
 * not expired and started by **this** admin (a foreign admin or an attacker who slips an
 * admin their own code fails on that), and the callback address must be that of **its**
 * connector (key, finding M1). If an issuer is declared, `iss` must match (RFC 9207).
 * After that the code is exchanged.
 */
export async function completeConnect(
  input: ConnectorOAuthCompleteInput,
  username: string
): Promise<ConnectorOAuthStatus & { appId: number | null; previousRevoked?: string }> {
  const s = oauth2UserStore();
  const genommen = await s.takeState(sha256(input.state), username);
  if (!genommen.ok) {
    logger.warn({ grund: genommen.grund }, 'oauth2 connect completion refused');
    throw new ConnectorOAuthError(
      genommen.grund === 'state_foreign' ? 403 : 400,
      {
        state_unknown: 'Unknown connect request — start connecting again',
        state_foreign: 'This connect request was started by another user',
        state_used: 'This connect request was already completed — start connecting again',
      }[genommen.grund],
      genommen.grund
    );
  }
  const st = genommen.row;
  if (st.expiresAt.getTime() < Date.now()) {
    throw new ConnectorOAuthError(
      400,
      'The connect request expired (10 minutes) — start connecting again',
      'state_expired',
      { connectorId: st.connectorId }
    );
  }
  const { connector, auth } = await ladeOAuth2UserConnector(st.connectorId);
  const fehlschlag = async (grund: string, extra: Record<string, unknown> = {}) => {
    await audit({
      appId: connector.appId,
      username,
      action: 'oauth_connect_failed',
      objectType: 'application_http_connector',
      objectId: connector.id,
      after: { name: connector.name, grund, ...extra },
    });
  };

  // The callback address belongs to the connector of this `state` — otherwise the code came back via the flow of
  // another connector (mix-up of two providers, finding M1).
  if (input.schluessel !== (await s.rueckrufSchluessel(connector.id))) {
    await fehlschlag('callback_mismatch');
    throw new ConnectorOAuthError(
      400,
      'The callback address does not belong to the connector this request was started for',
      'callback_mismatch',
      { connectorId: connector.id }
    );
  }

  if (input.error !== undefined) {
    // The provider rejected (RFC 6749 section 4.1.2.1) — its text stays literal, shortened.
    const error = kurz(input.error, 60) ?? 'error';
    const description = kurz(input.errorDescription);
    await fehlschlag('provider_error', { error });
    throw new ConnectorOAuthError(
      400,
      `The provider refused the connection: ${error}${description ? ` — ${description}` : ''}`,
      'provider_error',
      { connectorId: connector.id, error, ...(description ? { description } : {}) }
    );
  }
  if (!input.code) {
    await fehlschlag('missing_code');
    throw new ConnectorOAuthError(400, 'The provider sent no code', 'missing_code', {
      connectorId: connector.id,
    });
  }

  const resolve = await besitzerAufloeser(connector, username);
  const a = await loeseAuf(auth, resolve).catch(alsVerbindenFehler);
  if (fingerabdruck(a) !== st.fingerprint) {
    await fehlschlag('config_changed');
    throw new ConnectorOAuthError(
      400,
      'The connector settings changed while connecting — start connecting again',
      'config_changed',
      { connectorId: connector.id }
    );
  }
  // RFC 9207: whoever declares an issuer gets the check — if `iss` is missing, that counts as foreign.
  // Without a declaration, but with `iss` in the callback: it must come from the origin of the
  // authorization address (finding N7) — with Microsoft, Google and Keycloak that is the case (ADR 0442). Otherwise the
  // callback came from a different provider than the one this connector sent the admin to.
  const erhalten = kurz(input.iss, 120);
  const issFalsch =
    a.issuer !== null
      ? input.iss !== a.issuer
      : input.iss !== undefined && ursprungOderNull(input.iss) !== new URL(a.authorizeUrl).origin;
  if (issFalsch) {
    const grund = input.iss === undefined ? 'issuer_missing' : 'issuer_mismatch';
    await fehlschlag(grund);
    throw new ConnectorOAuthError(
      400,
      `The callback does not name the expected issuer${erhalten ? ` (got ${erhalten})` : ''} — nothing was exchanged`,
      grund,
      {
        connectorId: connector.id,
        ...(erhalten ? { received: erhalten } : {}),
        // Without a declared issuer the origin of the authorization address is meant.
        ...(a.issuer !== null
          ? { expected: a.issuer }
          : { expected: new URL(a.authorizeUrl).origin, expectedArt: 'authorize_origin' }),
      }
    );
  }

  const verifier = decryptSecret(st.verifierCiphertext, requireMasterKey());
  const form: Record<string, string> = {
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: st.redirectUri,
    code_verifier: verifier,
  };
  for (const [k, v] of Object.entries(a.request.tokenParams ?? {})) form[k] = v;
  let antwort;
  try {
    antwort = await callTokenEndpoint(
      {
        tokenUrl: a.request.tokenUrl,
        clientId: a.request.clientId,
        clientSecret: a.request.clientSecret,
        clientAuth: a.request.clientAuth,
        form,
        geheim: [input.code, verifier],
      },
      { connectorId: connector.id, allowHosts: connector.config.allowPrivateHosts },
      'oauth2 authorization code exchanged'
    );
  } catch (err) {
    if (err instanceof OAuth2TokenError) {
      await fehlschlag('exchange_failed', {
        status: err.info.status,
        ...(err.info.error ? { error: err.info.error } : {}),
      });
      throw new ConnectorOAuthError(400, err.message, 'exchange_failed', {
        connectorId: connector.id,
        token: err.info satisfies OAuth2Fehler,
      });
    }
    throw err;
  }

  // An `id_token` from another issuer discards the whole response (RFC 9207 / OIDC).
  if (a.issuer !== null && typeof antwort.body['id_token'] === 'string') {
    const iss = jwtNutzlast(antwort.body['id_token'])?.['iss'];
    if (iss !== a.issuer) {
      const imToken = kurz(iss, 120);
      await fehlschlag('issuer_mismatch');
      throw new ConnectorOAuthError(
        400,
        'The id_token names another issuer — the tokens were discarded',
        'issuer_mismatch',
        { connectorId: connector.id, ...(imToken ? { received: imToken } : {}), expected: a.issuer }
      );
    }
  }

  const refresh = antwort.body['refresh_token'];
  const refreshToken = typeof refresh === 'string' && refresh.length > 0 ? refresh : null;
  const gewaehrt = typeof antwort.body['scope'] === 'string' ? antwort.body['scope'] : a.scope;
  const account = kontoAus(antwort.body, a.request.clientId, a.request.tokenUrl);
  // The previous connection (reconnect): its renewal token is revoked after saving the new one
  // — at the address that **it** recorded (K2).
  const alt = await s.load(connector.id);
  const generation = await s.connect({
    connectorId: connector.id,
    refreshCiphertext: refreshToken ? verschluesseln(refreshToken) : null,
    tokenUrl: a.request.tokenUrl,
    clientId: a.request.clientId,
    revocationUrl: a.revocationUrl,
    issuer: a.issuer,
    clientSecretRef: auth.clientSecretRef ?? null,
    grantedScope: gewaehrt || null,
    account,
    connectedBy: username,
  });
  const verbindung = await s.load(connector.id);
  merkeVerbindung(connector.id, verbindung);
  await legeZugriffstokenAb(connector.id, generation, antwort.accessToken, antwort.lifetimeMs);
  if (alt) verwirfZugriffstoken(connector.id, alt.generation);
  const altWiderruf = alt
    ? await widerrufeVerbindung(
        alt,
        auth.clientAuth,
        connector.appId,
        connector.config.allowPrivateHosts
      )
    : undefined;

  await audit({
    appId: connector.appId,
    username,
    action: 'oauth_connect',
    objectType: 'application_http_connector',
    objectId: connector.id,
    after: {
      name: connector.name,
      account: account.label ?? null,
      subject: account.subject ?? null,
      accountSource: account.source,
      hasRefreshToken: refreshToken !== null,
      generation,
      ...(altWiderruf ? { previousRevoked: altWiderruf.revoked } : {}),
    },
  });
  logger.info(
    { connectorId: connector.id, generation, hasRefreshToken: refreshToken !== null },
    'oauth2 account connected'
  );
  return {
    ...(await statusVon(connector, username)),
    appId: connector.appId,
    // The UI says so if the old access could not be withdrawn at the provider (N3).
    ...(altWiderruf ? { previousRevoked: altWiderruf.revoked } : {}),
  };
}

type Widerruf = 'yes' | 'no' | 'not_declared' | 'failed';

/**
 * Revoke the renewal token of a connection at the provider (RFC 7009) — **only** at the
 * revocation address that was recorded when connecting (finding H1), with the client ID from
 * back then and the secret of the **reference** recorded then (finding N1) — never that of the current
 * declaration. If the recorded revocation address is not on the origin of the recorded
 * token address (a connection from before this rule), nothing is sent. Never throws.
 */
export async function widerrufeVerbindung(
  v: OAuth2UserConnection,
  clientAuth: 'client_secret_post' | 'client_secret_basic' | undefined,
  appId: number | null,
  allowHosts: string[] | undefined
): Promise<{ revoked: Widerruf; status?: number }> {
  if (!v.refreshCiphertext) return { revoked: 'no' };
  if (!v.revocationUrl) return { revoked: 'not_declared' };
  if (ursprungOderNull(v.revocationUrl) !== ursprungOderNull(v.tokenUrl)) {
    logger.warn({ connectorId: v.connectorId }, 'oauth2 revocation refused: foreign origin');
    return { revoked: 'failed', status: 0 };
  }
  try {
    const token = decryptSecret(v.refreshCiphertext, requireMasterKey());
    const geheim = v.clientSecretRef
      ? await resolveSecretRefs(v.clientSecretRef, appId ?? undefined)
      : undefined;
    const form = new URLSearchParams({ token, token_type_hint: 'refresh_token' });
    const headers: Record<string, string> = {
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (!geheim) {
      form.set('client_id', v.clientId);
    } else if (clientAuth === 'client_secret_basic') {
      const enc = (x: string) => new URLSearchParams([['v', x]]).toString().slice(2);
      headers['Authorization'] =
        `Basic ${Buffer.from(`${enc(v.clientId)}:${enc(geheim)}`).toString('base64')}`;
    } else {
      form.set('client_id', v.clientId);
      form.set('client_secret', geheim);
    }
    const { response } = await guardedFetch(
      v.revocationUrl,
      {
        method: 'POST',
        headers,
        body: form.toString(),
        signal: AbortSignal.timeout(WIDERRUF_TIMEOUT_MS),
      },
      { kind: 'public', allowHosts, noRedirect: true }
    );
    await response.body?.cancel();
    return { revoked: response.ok ? 'yes' : 'failed', status: response.status };
  } catch (err) {
    logger.warn(
      { connectorId: v.connectorId, err: err instanceof Error ? err.name : 'unknown' },
      'oauth2 revocation failed'
    );
    return { revoked: 'failed', status: 0 };
  }
}

/** The row of the connector (also inactive, without approval check) — for disconnecting and Administration hooks. */
async function connectorZeile(
  connectorId: number
): Promise<{ app_id: number | null; name: string; config: unknown } | undefined> {
  const r = await pool.query<{ app_id: number | null; name: string; config: unknown }>(
    'SELECT app_id, name, config FROM app.application_http_connector WHERE id = $1',
    [connectorId]
  );
  return r.rows[0];
}

function oauth2UserAuthAus(config: unknown): OAuth2UserAuth | null {
  const a = (config as { auth?: OAuth2UserAuth } | null)?.auth;
  return a?.kind === 'oauth2_user' ? a : null;
}

/** Delete the connection, discard the access token, revoke — the shared core of all paths. */
async function beende(
  connectorId: number,
  zeile: { app_id: number | null; name: string; config: unknown },
  username: string,
  anlass: 'disconnect' | 'connector_deleted' | 'auth_kind_changed' | 'app_version_restored'
): Promise<{ removed: boolean; revoked: Widerruf; status?: number }> {
  const entfernt = await oauth2UserStore().remove(connectorId);
  merkeVerbindung(connectorId, null);
  if (!entfernt) return { removed: false, revoked: 'no' };
  verwirfZugriffstoken(connectorId, entfernt.generation);
  const cfg = (zeile.config ?? {}) as { allowPrivateHosts?: string[] };
  const w = await widerrufeVerbindung(
    entfernt,
    oauth2UserAuthAus(zeile.config)?.clientAuth,
    zeile.app_id,
    cfg.allowPrivateHosts
  );
  await audit({
    appId: zeile.app_id,
    username,
    action: 'oauth_disconnect',
    objectType: 'application_http_connector',
    objectId: connectorId,
    before: {
      name: zeile.name,
      account: entfernt.account.label ?? null,
      connectedBy: entfernt.connectedBy,
      connectedAt: entfernt.connectedAt,
    },
    after: { anlass, ...w },
  });
  logger.info({ connectorId, revoked: w.revoked, anlass }, 'oauth2 account disconnected');
  return { removed: true, ...w };
}

/**
 * Disconnect: delete the renewal token, discard the access token, revoke at the provider — at the
 * revocation address recorded when connecting, never at that of the current configuration (finding H1).
 * A renewal that is running right now finds no connection of its generation afterwards.
 */
export async function disconnect(
  connectorId: number,
  username: string
): Promise<{ removed: boolean; revoked: Widerruf; status?: number }> {
  const zeile = await connectorZeile(connectorId);
  if (!zeile) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
  return beende(connectorId, zeile, username, 'disconnect');
}

/** Before deleting a connector: end and revoke the connection (K2) — the cascade would do it silently. */
export async function vorConnectorLoeschen(connectorId: number, username: string): Promise<void> {
  const zeile = await connectorZeile(connectorId);
  if (zeile) await beende(connectorId, zeile, username, 'connector_deleted');
}

/** The address and ID fields a connection hangs on — for the audit of a change. */
const BINDUNGS_FELDER = [
  'authorizeUrl',
  'tokenUrl',
  'revocationUrl',
  'issuer',
  'clientIdRef',
  'clientSecretRef',
] as const;

/**
 * After changing a connector: if the sign-in kind moves away from `oauth2_user`, the
 * connection ends (with revocation, K2) — "Trennen" (Disconnect) would otherwise no longer be reachable. If the PUT on a
 * **connected** connection changes an address or ID, the audit says which field (without values).
 */
export async function nachConnectorAenderung(
  connectorId: number,
  alteConfig: unknown,
  username: string
): Promise<{ ended: { revoked: Widerruf } } | undefined> {
  const zeile = await connectorZeile(connectorId);
  if (!zeile) return undefined;
  const v = await oauth2UserStore().load(connectorId);
  if (!v) return undefined;
  const neu = oauth2UserAuthAus(zeile.config);
  if (!neu) {
    // Revoke with the declaration from before — the new one knows no client sign-in anymore.
    const r = await beende(
      connectorId,
      { ...zeile, config: alteConfig },
      username,
      'auth_kind_changed'
    );
    return { ended: { revoked: r.revoked } };
  }
  const alt = oauth2UserAuthAus(alteConfig);
  const geaendert = BINDUNGS_FELDER.filter((f) => (alt?.[f] ?? null) !== (neu[f] ?? null));
  if (geaendert.length === 0) return undefined;
  await audit({
    appId: zeile.app_id,
    username,
    action: 'oauth_binding_changed',
    objectType: 'application_http_connector',
    objectId: connectorId,
    after: {
      name: zeile.name,
      fields: geaendert,
      note: 'tokenUrl/clientIdRef/clientSecretRef: reconnect required; revocationUrl/issuer: apply after reconnecting',
    },
  });
  return undefined;
}

/** Does this connector have a connected account? (For follow-up questions that announce the end, N6.) */
export async function hatVerbindung(connectorId: number): Promise<boolean> {
  return (await oauth2UserStore().load(connectorId)) !== null;
}

/**
 * After restoring (finding N2): does the restored version match the binding **recorded when
 * connecting** — resolved token address, client ID, secret reference? Then the
 * connection stays; otherwise it ends with revocation at the recorded address. The comparison is not with
 * the version before restoring: whoever fixes a typo in the token address by restoring the
 * matching version keeps their connection.
 */
export async function pruefeUebertrageneVerbindungen(
  uebertragen: Array<{ name: string; connectorId: number }>,
  username: string
): Promise<{ behalten: string[]; beendet: string[] }> {
  const behalten: string[] = [];
  const beendet: string[] = [];
  for (const u of uebertragen) {
    const zeile = await connectorZeile(u.connectorId);
    const v = await oauth2UserStore().load(u.connectorId);
    if (!zeile || !v) continue;
    let passt = false;
    const auth = oauth2UserAuthAus(zeile.config);
    if (auth) {
      try {
        const connector = await loadHttpConnector(zeile.app_id, u.connectorId, {
          activeOnly: false,
        });
        const req = await resolveOAuth2UserRequest(
          auth,
          await besitzerAufloeser(connector, username)
        );
        passt =
          req.tokenUrl === v.tokenUrl &&
          req.clientId === v.clientId &&
          (req.clientSecretRef ?? null) === v.clientSecretRef;
      } catch {
        passt = false;
      }
    }
    if (passt) {
      behalten.push(u.name);
    } else {
      await beende(u.connectorId, zeile, username, 'app_version_restored');
      beendet.push(u.name);
    }
  }
  return { behalten, beendet };
}

/**
 * After restoring an app version (finding M3): revoke the connections that restoring
 * ended (another or no connector of the same name), and log it.
 */
export async function widerrufeBeendete(
  beendet: BeendeteVerbindung[],
  username: string
): Promise<void> {
  for (const b of beendet) {
    merkeVerbindung(b.verbindung.connectorId, null);
    verwirfZugriffstoken(b.verbindung.connectorId, b.verbindung.generation);
    const w = await widerrufeVerbindung(
      b.verbindung,
      b.auth?.clientAuth,
      b.appId,
      b.allowPrivateHosts
    );
    await audit({
      appId: b.appId,
      username,
      action: 'oauth_disconnect',
      objectType: 'application_http_connector',
      objectId: b.verbindung.connectorId,
      before: {
        name: b.name,
        account: b.verbindung.account.label ?? null,
        connectedBy: b.verbindung.connectedBy,
      },
      after: { anlass: 'app_version_restored', ...w },
    });
  }
}

async function statusVon(
  connector: HttpConnectorRecord,
  username: string
): Promise<ConnectorOAuthStatus> {
  const s = oauth2UserStore();
  const redirectUri = rueckrufAdresse(await s.rueckrufSchluessel(connector.id));
  const c = await s.load(connector.id);
  if (!c) return { connectorId: connector.id, state: 'not_connected', redirectUri };
  const basis = {
    connectorId: connector.id,
    account: c.account,
    connectedBy: c.connectedBy,
    connectedAt: c.connectedAt,
    ...(c.refreshedAt ? { refreshedAt: c.refreshedAt } : {}),
    hasRefreshToken: c.refreshCiphertext !== null,
    redirectUri,
  };
  if (c.status === 'reconnect_required') {
    return { ...basis, state: 'reconnect_required', reason: c.statusReason ?? 'unknown' };
  }
  // If token address or client ID were changed since connecting, the token goes nowhere
  // anymore — Administration says so before a run fails on it. A changed
  // revocation address applies only after reconnecting; Administration says that too.
  const auth = connector.config.auth;
  if (auth.kind === 'oauth2_user') {
    try {
      const resolve = await besitzerAufloeser(connector, username);
      const req = await resolveOAuth2UserRequest(auth, resolve);
      const geaendert = [
        ...(req.tokenUrl !== c.tokenUrl ? ['tokenUrl'] : []),
        ...(req.clientId !== c.clientId ? ['clientIdRef'] : []),
        ...((req.clientSecretRef ?? null) !== c.clientSecretRef ? ['clientSecretRef'] : []),
      ];
      if (geaendert.length > 0) {
        return {
          ...basis,
          state: 'reconnect_required',
          reason: 'config_changed',
          changedFields: geaendert,
        };
      }
      const widerruf = auth.revocationUrl
        ? await resolveOAuth2Url(auth.revocationUrl, 'revocationUrl', resolve, true)
        : null;
      if (widerruf !== c.revocationUrl) {
        // Name both addresses (N1): where it is revoked today and where after reconnecting —
        // origin and path, without query (a resolved value could be in there).
        return {
          ...basis,
          state: 'connected',
          revocationChanged: true,
          ...(c.revocationUrl
            ? {
                revocationHostBound: hostOf(c.revocationUrl),
                revocationUrlBound: ohneQuery(c.revocationUrl),
              }
            : {}),
          ...(widerruf
            ? {
                revocationHostConfigured: hostOf(widerruf),
                revocationUrlConfigured: ohneQuery(widerruf),
              }
            : {}),
        };
      }
    } catch {
      return { ...basis, state: 'reconnect_required', reason: 'config_changed' };
    }
  }
  return { ...basis, state: 'connected' };
}

/** The state for Administration. */
export async function connectionStatus(
  connectorId: number,
  username: string
): Promise<ConnectorOAuthStatus> {
  const besitzer = await pool.query<{ app_id: number | null }>(
    'SELECT app_id FROM app.application_http_connector WHERE id = $1',
    [connectorId]
  );
  if (besitzer.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
  const connector = await loadHttpConnector(besitzer.rows[0]!.app_id, connectorId, {
    activeOnly: false,
  });
  return statusVon(connector, username);
}
