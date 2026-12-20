import { createHash, randomBytes } from 'node:crypto';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { hashToken } from '../mcp/client.js';
import { guardedFetch, readBodyBytes } from './http-fetch.js';
import { getInstanceSetting, persoenlicheZugaengeErlaubt } from './instance-settings.js';
import { createPersoenlicherZugang } from './mcp-clients.js';

/**
 * **Morfira as an OAuth authorization server for foreign agents** (ADR 0426;
 * MCP specification 2026-07-28).
 *
 * A client signs in via OAuth 2.1 with PKCE (`S256`): a signed-in person consents, and
 * this creates **a personal access** (ADR 0423) — with their permissions, the operator's switch,
 * at most 90 days, the same proof and the same oversight. OAuth is only a more convenient way to
 * this access; it opens nothing that a self-created token does not also
 * open. So everything hangs on the access: whoever revokes it in “Mein Konto” (My account) ends every token.
 *
 * Client identifiers: a **client ID metadata document** (CIMD — the identifier is an
 * HTTPS address, the document there names the name and redirects) or **dynamic registration**
 * (RFC 7591, deprecated in the specification, can be switched off). A registration alone grants nothing.
 */

export class OAuthFehler extends Error {
  constructor(
    readonly code:
      | 'invalid_request'
      | 'invalid_client'
      | 'invalid_grant'
      | 'unsupported_grant_type'
      | 'invalid_client_metadata'
      | 'invalid_redirect_uri'
      | 'access_denied'
      | 'temporarily_unavailable',
    message: string
  ) {
    super(message);
  }
}

/** Access tokens are valid for one hour (E27). */
export const ZUGRIFF_SEKUNDEN = 3600;
/** An authorization code is valid for ten minutes and is redeemed once. */
const CODE_SEKUNDEN = 600;
/** A CIMD document is kept in the store for at most this long, then fetched again. */
const CIMD_FRISCH_STUNDEN = 24;
const CIMD_GROESSE = 16 * 1024;
const CIMD_ZEIT_MS = 5000;

export const DCR_KEY = 'mcp.oauth_dcr';

/** The origin of the instance — from the configuration, never from request headers. */
export function ursprung(): string {
  return (config.frontendUrl ?? config.corsOrigin).split(',')[0]!.trim().replace(/\/+$/, '');
}

/** The protected resource: the MCP entry point. */
export function mcpRessource(): string {
  return `${ursprung()}/mcp`;
}

/** Where the 401 points (RFC 9728, `WWW-Authenticate: Bearer resource_metadata="…"`). */
export function ressourcenMetadatenAdresse(): string {
  return `${ursprung()}/.well-known/oauth-protected-resource/mcp`;
}

/** Protected Resource Metadata (RFC 9728). */
export function ressourcenMetadaten(): Record<string, unknown> {
  return {
    resource: mcpRessource(),
    authorization_servers: [ursprung()],
    bearer_methods_supported: ['header'],
    scopes_supported: ['mcp'],
    resource_name: 'Morfira',
  };
}

/** Is dynamic registration on (default: yes, E26 — can be switched off)? */
export async function dcrAn(): Promise<boolean> {
  try {
    return (await getInstanceSetting(DCR_KEY)) !== 'false';
  } catch {
    return false;
  }
}

/** Authorization Server Metadata (RFC 8414). */
export function serverMetadaten(mitDcr: boolean): Record<string, unknown> {
  const u = ursprung();
  return {
    issuer: u,
    authorization_endpoint: `${u}/oauth/authorize`,
    token_endpoint: `${u}/api/oauth/token`,
    ...(mitDcr ? { registration_endpoint: `${u}/api/oauth/register` } : {}),
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['mcp'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

// ── Redirects and clients ───────────────────────────────────────────────────────────────────

/** The hosts that count as “this machine” (RFC 8252 §7.3). */
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** Only HTTPS or `localhost` (specification), without a fragment. */
export function weiterleitungErlaubt(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 2000) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && LOOPBACK.includes(u.hostname);
}

function istLocalhost(uri: string): boolean {
  return new URL(uri).protocol === 'http:';
}

/**
 * Does the requested redirect match a registered one? In principle character-exact — with one
 * exception per RFC 8252 §7.3: if a loopback redirect is registered **without a port**, any
 * port is accepted. A desktop client opens its return channel on a free port that it only
 * learns at sign-in; Claude Code therefore names `http://localhost/callback` in its CIMD document and comes with
 * `http://localhost:53840/callback` (finding B16, spike V16 — the sign-in failed every time).
 * Scheme, host, path and query stay exact; a registered port stays binding, and
 * `localhost` and `127.0.0.1` are different entries.
 */
export function weiterleitungPasst(eingetragen: readonly string[], angefragt: string): boolean {
  if (eingetragen.includes(angefragt)) return true;
  let a: URL;
  try {
    a = new URL(angefragt);
  } catch {
    return false;
  }
  if (a.protocol !== 'http:' || !LOOPBACK.includes(a.hostname) || a.hash) return false;
  if (a.username || a.password) return false;
  return eingetragen.some((e) => {
    let r: URL;
    try {
      r = new URL(e);
    } catch {
      return false;
    }
    return (
      r.protocol === 'http:' &&
      r.port === '' &&
      r.hostname === a.hostname &&
      r.pathname === a.pathname &&
      r.search === a.search &&
      !r.username &&
      !r.password
    );
  });
}

export interface OAuthClient {
  clientId: string;
  art: 'cimd' | 'dcr';
  name: string | null;
  redirectUris: string[];
}

function zuClient(r: Record<string, unknown>): OAuthClient {
  return {
    clientId: r['client_id'] as string,
    art: r['art'] as 'cimd' | 'dcr',
    name: (r['client_name'] as string | null) ?? null,
    redirectUris: (Array.isArray(r['redirect_uris']) ? r['redirect_uris'] : []).map(String),
  };
}

const zufall = (n = 32) => randomBytes(n).toString('base64url');

/** Dynamic registration (RFC 7591) — public clients with PKCE only, no secrets. */
export async function registrieren(
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!(await dcrAn())) {
    throw new OAuthFehler('invalid_request', 'Dynamische Registrierung ist abgeschaltet.');
  }
  const uris = body['redirect_uris'];
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
    throw new OAuthFehler('invalid_redirect_uri', 'redirect_uris fehlt.');
  }
  if (!uris.every(weiterleitungErlaubt)) {
    throw new OAuthFehler('invalid_redirect_uri', 'Weiterleitungen nur über HTTPS oder localhost.');
  }
  const methode = body['token_endpoint_auth_method'] ?? 'none';
  if (methode !== 'none') {
    throw new OAuthFehler(
      'invalid_client_metadata',
      'Nur öffentliche Clients (PKCE, ohne Geheimnis).'
    );
  }
  const name =
    typeof body['client_name'] === 'string' ? body['client_name'].trim().slice(0, 200) : null;
  const clientId = `dcr_${zufall(18)}`;
  await pool.query(
    `INSERT INTO app.oauth_client (client_id, art, client_name, redirect_uris)
     VALUES ($1, 'dcr', $2, $3::jsonb)`,
    [clientId, name, JSON.stringify(uris)]
  );
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name ?? undefined,
    redirect_uris: uris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  };
}

/**
 * Load the client for the identifier. An HTTPS identifier is a CIMD document: fetched via the hardened
 * fetch path (ADR 0170 — public addresses only, checked per hop, size and time limit), validated
 * (`client_id` = address, redirects allowed) and remembered for one day.
 */
export async function clientLaden(clientId: unknown): Promise<OAuthClient> {
  if (typeof clientId !== 'string' || !clientId || clientId.length > 2000) {
    throw new OAuthFehler('invalid_client', 'client_id fehlt.');
  }
  const { rows } = await pool.query(
    `SELECT client_id, art, client_name, redirect_uris, abgerufen_am FROM app.oauth_client
      WHERE client_id = $1`,
    [clientId]
  );
  const r = rows[0] as Record<string, unknown> | undefined;
  if (!clientId.startsWith('https://')) {
    if (!r) throw new OAuthFehler('invalid_client', 'Unbekannter Client.');
    return zuClient(r);
  }
  const frisch =
    r?.['abgerufen_am'] &&
    Date.now() - new Date(r['abgerufen_am'] as Date).getTime() < CIMD_FRISCH_STUNDEN * 3_600_000;
  if (r && frisch) return zuClient(r);
  return cimdHolen(clientId);
}

async function cimdHolen(adresse: string): Promise<OAuthClient> {
  let doc: Record<string, unknown>;
  try {
    const { response, url } = await guardedFetch(
      adresse,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(CIMD_ZEIT_MS) },
      { kind: 'public' }
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    doc = JSON.parse((await readBodyBytes(response, url, CIMD_GROESSE)).toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch (err) {
    throw new OAuthFehler(
      'invalid_client',
      `Client-Metadaten nicht abrufbar: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (doc['client_id'] !== adresse) {
    throw new OAuthFehler('invalid_client', 'client_id im Dokument passt nicht zur Adresse.');
  }
  const uris = doc['redirect_uris'];
  if (!Array.isArray(uris) || uris.length === 0 || !uris.every(weiterleitungErlaubt)) {
    throw new OAuthFehler('invalid_client', 'Das Dokument nennt keine gültigen Weiterleitungen.');
  }
  const name =
    typeof doc['client_name'] === 'string' ? doc['client_name'].trim().slice(0, 200) : null;
  await pool.query(
    `INSERT INTO app.oauth_client (client_id, art, client_name, redirect_uris, metadata, abgerufen_am)
     VALUES ($1, 'cimd', $2, $3::jsonb, $4::jsonb, now())
     ON CONFLICT (client_id) DO UPDATE SET client_name = EXCLUDED.client_name,
       redirect_uris = EXCLUDED.redirect_uris, metadata = EXCLUDED.metadata, abgerufen_am = now()`,
    [adresse, name, JSON.stringify(uris), JSON.stringify(doc)]
  );
  return { clientId: adresse, art: 'cimd', name, redirectUris: uris };
}

// ── Authorization (consent page) ─────────────────────────────────────────────────────────────

export interface Anfrage {
  client_id?: unknown;
  redirect_uri?: unknown;
  response_type?: unknown;
  code_challenge?: unknown;
  code_challenge_method?: unknown;
  state?: unknown;
  resource?: unknown;
}

export interface GeprüfteAnfrage {
  client: OAuthClient;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  /** Redirect to `localhost` — the page warns (specification). */
  localhost: boolean;
}

/** The S256 challenge is a SHA-256 in base64url without padding — exactly 43 characters. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/**
 * The verifier per RFC 7636 §4.1: 43–128 characters from `[A-Za-z0-9-._~]`. Including `.` and `~` — the
 * MCP SDK (`pkce-challenge`) draws from exactly this alphabet (finding B9, spike V8).
 */
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

/**
 * Validates an authorization request. As long as client and redirect are not established, it **never**
 * redirects (an error there would go to an address that nobody has checked) — the page shows
 * it itself.
 */
export async function anfragePruefen(a: Anfrage): Promise<GeprüfteAnfrage> {
  const client = await clientLaden(a.client_id);
  if (
    typeof a.redirect_uri !== 'string' ||
    !weiterleitungPasst(client.redirectUris, a.redirect_uri)
  ) {
    throw new OAuthFehler(
      'invalid_redirect_uri',
      'Die Weiterleitung ist für diesen Client nicht eingetragen.'
    );
  }
  if (a.response_type !== 'code') {
    throw new OAuthFehler('invalid_request', "response_type muss 'code' sein.");
  }
  if (
    a.code_challenge_method !== 'S256' ||
    typeof a.code_challenge !== 'string' ||
    !CHALLENGE.test(a.code_challenge)
  ) {
    throw new OAuthFehler('invalid_request', 'PKCE mit S256 ist Pflicht.');
  }
  if (a.resource !== undefined && a.resource !== null && a.resource !== mcpRessource()) {
    throw new OAuthFehler(
      'invalid_request',
      `Unbekannte Ressource; diese Instanz schützt ${mcpRessource()}.`
    );
  }
  return {
    client,
    redirectUri: a.redirect_uri,
    codeChallenge: a.code_challenge,
    state: typeof a.state === 'string' ? a.state : null,
    localhost: istLocalhost(a.redirect_uri),
  };
}

function weiterleitung(ziel: string, werte: Record<string, string | null>): string {
  const u = new URL(ziel);
  for (const [k, v] of Object.entries(werte)) if (v !== null) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * The person consents (or declines). Consenting creates a **personal access** (ADR 0423) —
 * only if the operator allows personal accesses (E17) — and returns the redirect with a code.
 * Declining redirects back with `access_denied`.
 */
/** How long a revocation is named at the next consent for the same client (B13). */
export const ENTZUG_HINWEIS_TAGE = 30;

/**
 * When the person's access for this client was last revoked — or `null` (B13). Only their
 * **most recent** access from this client counts: if it is revoked (within the last
 * {@link ENTZUG_HINWEIS_TAGE} days), a new request for consent is a return after a
 * revocation. A deliberate new consent creates a younger access and thereby ends the notice;
 * an expired access is not a revocation.
 *
 * Reason (spike V9): after a revocation claude.ai silently restarts the sign-in, and the consent page
 * looked like the first time — two seconds later consent was given again.
 */
export async function letzterEntzug(person: string, clientId: string): Promise<Date | null> {
  const { rows } = await pool.query<{ revoked_at: Date | null }>(
    `SELECT revoked_at FROM app.mcp_client
      WHERE besitzer = $1 AND oauth_client_id = $2
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [person, clientId]
  );
  const am = rows[0]?.revoked_at ?? null;
  if (!am) return null;
  return Date.now() - am.getTime() <= ENTZUG_HINWEIS_TAGE * 86_400_000 ? am : null;
}

export async function entscheiden(
  person: string,
  a: Anfrage,
  wahl: { erlaubt: boolean; tage: number; bauen?: boolean; trotzEntzug?: boolean }
): Promise<{ redirect: string }> {
  const g = await anfragePruefen(a);
  const iss = ursprung();
  if (!wahl.erlaubt) {
    return {
      redirect: weiterleitung(g.redirectUri, { error: 'access_denied', state: g.state, iss }),
    };
  }
  if (!(await persoenlicheZugaengeErlaubt())) {
    throw new OAuthFehler('access_denied', 'Persönliche Zugänge für Agenten sind abgeschaltet.');
  }
  // After a revocation only with explicit confirmation (B13) — checked here, not just in the
  // UI: the consent is a request like any other.
  const entzogen = await letzterEntzug(person, g.client.clientId);
  if (entzogen && wahl.trotzEntzug !== true) {
    throw new OAuthFehler(
      'invalid_request',
      `Der Zugang für diesen Client wurde am ${entzogen.toISOString().slice(0, 10)} entzogen. Erneut erlauben geht nur mit ausdrücklicher Bestätigung.`
    );
  }
  const { client: zugang } = await createPersoenlicherZugang(
    person,
    {
      name: (g.client.name ?? new URL(g.redirectUri).host).slice(0, 100),
      tage: wahl.tage,
      appIds: [],
      // Whether the person may build was checked by the route in their session (ADR 0427).
      bauen: wahl.bauen === true,
    },
    { oauthClientId: g.client.clientId }
  );
  const code = zufall();
  await pool.query(
    `INSERT INTO app.oauth_code (code_hash, client_id, zugang_id, redirect_uri, code_challenge, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))`,
    [hashToken(code), g.client.clientId, zugang.id, g.redirectUri, g.codeChallenge, CODE_SEKUNDEN]
  );
  await pool.query('UPDATE app.oauth_client SET last_used_at = now() WHERE client_id = $1', [
    g.client.clientId,
  ]);
  return { redirect: weiterleitung(g.redirectUri, { code, state: g.state, iss }) };
}

// ── Token ──────────────────────────────────────────────────────────────────────────────────────

export interface TokenAntwort {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: 'mcp';
}

/** Issue a pair — access for one hour (at most until the end of the access), refresh until then. */
/** The end of a valid personal access — or `null` if it no longer applies. */
async function zugangsEnde(zugangId: number): Promise<Date | null> {
  const { rows } = await pool.query<{ expires_at: Date | null }>(
    `SELECT expires_at FROM app.mcp_client
      WHERE id = $1 AND besitzer IS NOT NULL AND is_active AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())`,
    [zugangId]
  );
  return rows[0]?.expires_at ?? null;
}

const ZUGANG_WEG = 'Der Zugang gilt nicht mehr.';

async function paarAusstellen(zugangId: number, clientId: string): Promise<TokenAntwort> {
  const ende = await zugangsEnde(zugangId);
  if (!ende) throw new OAuthFehler('invalid_grant', ZUGANG_WEG);
  const zugriff = zufall();
  const refresh = zufall();
  const zugriffEnde = new Date(Math.min(Date.now() + ZUGRIFF_SEKUNDEN * 1000, ende.getTime()));
  await pool.query(
    `INSERT INTO app.oauth_token (token_hash, art, zugang_id, client_id, expires_at)
     VALUES ($1, 'access', $3, $4, $5), ($2, 'refresh', $3, $4, $6)`,
    [hashToken(zugriff), hashToken(refresh), zugangId, clientId, zugriffEnde, ende]
  );
  return {
    access_token: zugriff,
    token_type: 'Bearer',
    expires_in: Math.max(1, Math.floor((zugriffEnde.getTime() - Date.now()) / 1000)),
    refresh_token: refresh,
    scope: 'mcp',
  };
}

/** Revoke all tokens of an access — on a code or refresh token redeemed twice. */
async function allesZurueckziehen(zugangId: number): Promise<void> {
  await pool.query(
    'UPDATE app.oauth_token SET revoked_at = now() WHERE zugang_id = $1 AND revoked_at IS NULL',
    [zugangId]
  );
}

const s256 = (v: string) => createHash('sha256').update(v).digest('base64url');

/** The token endpoint: `authorization_code` (with PKCE) and `refresh_token` (rotating). */
export async function token(form: Record<string, unknown>): Promise<TokenAntwort> {
  if (!(await persoenlicheZugaengeErlaubt())) {
    throw new OAuthFehler('invalid_grant', 'Persönliche Zugänge für Agenten sind abgeschaltet.');
  }
  const clientId = typeof form['client_id'] === 'string' ? form['client_id'] : '';
  if (form['grant_type'] === 'authorization_code') {
    const code = typeof form['code'] === 'string' ? form['code'] : '';
    const verifier = typeof form['code_verifier'] === 'string' ? form['code_verifier'] : '';
    if (!code || !VERIFIER.test(verifier)) {
      throw new OAuthFehler('invalid_request', 'code und code_verifier sind Pflicht.');
    }
    // Redeeming is **one** conditional statement — two simultaneous attempts do not redeem twice.
    const { rows } = await pool.query(
      `UPDATE app.oauth_code SET used_at = now()
        WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
        RETURNING client_id, zugang_id, redirect_uri, code_challenge`,
      [hashToken(code)]
    );
    const c = rows[0] as Record<string, unknown> | undefined;
    if (!c) {
      // Already redeemed? Then the code was in foreign hands — revoke everything from this code.
      const alt = await pool.query<{ zugang_id: number }>(
        'SELECT zugang_id FROM app.oauth_code WHERE code_hash = $1 AND used_at IS NOT NULL',
        [hashToken(code)]
      );
      if (alt.rows[0]) await allesZurueckziehen(alt.rows[0].zugang_id);
      throw new OAuthFehler(
        'invalid_grant',
        'Der Code ist ungültig, abgelaufen oder schon eingelöst.'
      );
    }
    if (c['client_id'] !== clientId || c['redirect_uri'] !== form['redirect_uri']) {
      throw new OAuthFehler('invalid_grant', 'Client oder Weiterleitung passen nicht zum Code.');
    }
    if (s256(verifier) !== c['code_challenge']) {
      throw new OAuthFehler('invalid_grant', 'PKCE-Prüfung fehlgeschlagen.');
    }
    return paarAusstellen(c['zugang_id'] as number, clientId);
  }
  if (form['grant_type'] === 'refresh_token') {
    const refresh = typeof form['refresh_token'] === 'string' ? form['refresh_token'] : '';
    const { rows } = await pool.query(
      `SELECT zugang_id, client_id, revoked_at, expires_at FROM app.oauth_token
        WHERE token_hash = $1 AND art = 'refresh'`,
      [hashToken(refresh)]
    );
    const t = rows[0] as Record<string, unknown> | undefined;
    if (!t || t['client_id'] !== clientId) {
      throw new OAuthFehler('invalid_grant', 'Unbekanntes Refresh-Token.');
    }
    // First the access, then the token: after a revocation (or expiry) every attempt should say the same
    // thing — otherwise the first would consume the token, and every further one would report “already replaced”,
    // i.e. theft (finding B10, spike V8).
    if (!(await zugangsEnde(t['zugang_id'] as number))) {
      throw new OAuthFehler('invalid_grant', ZUGANG_WEG);
    }
    if (t['revoked_at']) {
      // An already replaced refresh token shows up again: stolen or duplicated — revoke everything.
      await allesZurueckziehen(t['zugang_id'] as number);
      throw new OAuthFehler('invalid_grant', 'Das Refresh-Token wurde bereits ersetzt.');
    }
    if (new Date(t['expires_at'] as Date).getTime() <= Date.now()) {
      throw new OAuthFehler('invalid_grant', 'Das Refresh-Token ist abgelaufen.');
    }
    const ersetzt = await pool.query(
      `UPDATE app.oauth_token SET revoked_at = now()
        WHERE token_hash = $1 AND revoked_at IS NULL RETURNING 1`,
      [hashToken(refresh)]
    );
    if (ersetzt.rows.length === 0) {
      throw new OAuthFehler('invalid_grant', 'Das Refresh-Token wurde bereits ersetzt.');
    }
    return paarAusstellen(t['zugang_id'] as number, clientId);
  }
  throw new OAuthFehler('unsupported_grant_type', 'Nur authorization_code und refresh_token.');
}
