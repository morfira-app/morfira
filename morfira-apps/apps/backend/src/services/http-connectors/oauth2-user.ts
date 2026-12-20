import { createHash, randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ConnectorOAuthAccount, OAuth2UserAuth } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { decryptSecret, encryptSecret, requireMasterKey } from '../secrets/crypto.js';
import type { OAuth2UserRequest } from './auth.js';
import {
  bewerteAbgelehntenToken,
  cachedOAuth2Token,
  callTokenEndpoint,
  dropCachedOAuth2Token,
  hostOf,
} from './oauth2-client.js';
import type { OAuth2FetchScope, OAuth2Token } from './oauth2-client.js';
import { OAuth2TokenError } from './oauth2-error.js';

/**
 * **A connected account at the connector** (`auth.kind = 'oauth2_user'`, ADR 0442) — operation after
 * connecting: access token from the in-process store (the same as client credentials, ADR 0435,
 * own namespace `connector-user`), renewal via the renewal token of the connection.
 *
 * Determinations:
 *
 *  - **The connection belongs to the connector** (E10). Its renewal token is stored encrypted in
 *    `application_http_connector_oauth` (migration 259, AES-256-GCM with `SECRETS_KEY` like the `db` stock),
 *    never in the configuration — that travels in the bundle.
 *  - **Bound to token address and client.** When connecting it is recorded to which token address
 *    and which client ID the token went. If someone (admin, assistant) changes the token address, the
 *    renewal token never goes to the new one: the request fails with "neu verbinden" (reconnect), without a retrieval.
 *  - **One token per connection.** The key is connector and generation, not the content of the
 *    request — so two simultaneous runs renew once, not twice with the same
 *    renewal token (with rotating tokens the second would lose the connection).
 *  - **Rotation:** a new renewal token is stored **before** the access token is used.
 *    If storing fails (database gone), it stays in the process and is stored again the next
 *    time. Limit: if the process dies between response and storing, the new token is
 *    lost and the old one is usually invalidated at the provider — then it says "neu verbinden" (reconnect).
 *  - **`invalid_grant` ends the connection:** state "reconnect required" in the database, and
 *    the token address is no longer asked until an admin reconnects — no sustained fire.
 *  - **Generation:** every connect counts up, disconnecting deletes the row. A renewal that has been overtaken by a
 *    disconnect or reconnect writes nothing and stores no token.
 */

/** The stored connection of a connector (without plaintext). */
export interface OAuth2UserConnection {
  connectorId: number;
  generation: number;
  refreshCiphertext: string | null;
  tokenUrl: string;
  clientId: string;
  /** Revocation address recorded when connecting — revocation goes only there (finding H1). */
  revocationUrl: string | null;
  /** Expected issuer recorded when connecting (RFC 9207), if declared. */
  issuer: string | null;
  /** Reference to the client secret recorded when connecting (never the value, finding N1). */
  clientSecretRef: string | null;
  grantedScope: string | null;
  account: ConnectorOAuthAccount;
  connectedBy: string;
  connectedAt: string;
  refreshedAt: string | null;
  status: 'connected' | 'reconnect_required';
  statusReason: string | null;
}

/** A started connect process (migration 259). */
export interface OAuth2UserStateRow {
  stateHash: string;
  connectorId: number;
  username: string;
  verifierCiphertext: string;
  redirectUri: string;
  fingerprint: string;
  expiresAt: Date;
  usedAt: Date | null;
}

/** What `connect` writes — the store counts the generation itself. */
export interface OAuth2UserConnectInput {
  connectorId: number;
  refreshCiphertext: string | null;
  tokenUrl: string;
  clientId: string;
  revocationUrl: string | null;
  issuer: string | null;
  clientSecretRef: string | null;
  grantedScope: string | null;
  account: ConnectorOAuthAccount;
  connectedBy: string;
}

/**
 * Where connections and started sign-ins live. In operation Postgres (`pgStore`), in a test a
 * store in the process — the flows (rotation, crash, disconnect in the middle of a run) should be
 * testable without a database; `connector-oauth2-user-pg.test.ts` checks the SQL version against a real one.
 */
export interface OAuth2UserStore {
  load(connectorId: number): Promise<OAuth2UserConnection | null>;
  /** Creates or replaces (reconnect) — returns the new generation. */
  connect(input: OAuth2UserConnectInput): Promise<number>;
  /**
   * After a renewal: write the new renewal token (if given) and `refreshed_at` — only
   * if the generation still matches and the connection is not ended. `false` = overtaken.
   */
  saveRefresh(
    connectorId: number,
    generation: number,
    refreshCiphertext: string | undefined,
    grantedScope: string | undefined
  ): Promise<boolean>;
  markReconnect(connectorId: number, generation: number, reason: string): Promise<void>;
  /** Deletes the connection and returns what it was. */
  remove(connectorId: number): Promise<OAuth2UserConnection | null>;
  createState(row: Omit<OAuth2UserStateRow, 'usedAt'>): Promise<void>;
  /**
   * The key of this connector's callback address (finding M1) — generated randomly on the first request,
   * the same afterwards. Not in the configuration, travels in no bundle.
   */
  rueckrufSchluessel(connectorId: number): Promise<string>;
  /**
   * Redeems a `state`: sets `used_at` if it is still free **and** belongs to the admin. Otherwise
   * nothing — and reports why (unknown, foreign, already used).
   */
  takeState(
    stateHash: string,
    username: string
  ): Promise<
    | { ok: true; row: OAuth2UserStateRow }
    | { ok: false; grund: 'state_unknown' | 'state_foreign' | 'state_used' }
  >;
}

interface DbConnectionRow {
  connector_id: number;
  generation: number;
  refresh_ciphertext: string | null;
  token_url: string;
  client_id: string;
  revocation_url: string | null;
  issuer: string | null;
  client_secret_ref: string | null;
  granted_scope: string | null;
  account: ConnectorOAuthAccount | null;
  connected_by: string;
  connected_at: Date | string;
  refreshed_at: Date | string | null;
  status: 'connected' | 'reconnect_required';
  status_reason: string | null;
}

function iso(v: Date | string | null): string | null {
  if (v === null) return null;
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function ausZeile(r: DbConnectionRow): OAuth2UserConnection {
  return {
    connectorId: r.connector_id,
    generation: r.generation,
    refreshCiphertext: r.refresh_ciphertext,
    tokenUrl: r.token_url,
    clientId: r.client_id,
    revocationUrl: r.revocation_url,
    issuer: r.issuer,
    clientSecretRef: r.client_secret_ref,
    grantedScope: r.granted_scope,
    account: r.account ?? { source: 'none' },
    connectedBy: r.connected_by,
    connectedAt: iso(r.connected_at) ?? '',
    refreshedAt: iso(r.refreshed_at),
    status: r.status,
    statusReason: r.status_reason,
  };
}

const SPALTEN = `connector_id, generation, refresh_ciphertext, token_url, client_id, revocation_url,
  issuer, client_secret_ref, granted_scope, account, connected_by, connected_at, refreshed_at, status,
  status_reason`;

/** The version in Postgres (migration 259). */
export const pgStore: OAuth2UserStore = {
  async load(connectorId) {
    const res = await pool.query<DbConnectionRow>(
      `SELECT ${SPALTEN} FROM app.application_http_connector_oauth WHERE connector_id = $1`,
      [connectorId]
    );
    return res.rows[0] ? ausZeile(res.rows[0]) : null;
  },
  async connect(i) {
    const res = await pool.query<{ generation: number }>(
      `INSERT INTO app.application_http_connector_oauth
         (connector_id, generation, refresh_ciphertext, token_url, client_id, granted_scope, account,
          connected_by, connected_at, refreshed_at, status, status_reason, status_at, revocation_url,
          issuer, client_secret_ref)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7, now(), NULL, 'connected', NULL, NULL, $8, $9, $10)
       ON CONFLICT (connector_id) DO UPDATE SET
         generation = app.application_http_connector_oauth.generation + 1,
         refresh_ciphertext = EXCLUDED.refresh_ciphertext, token_url = EXCLUDED.token_url,
         client_id = EXCLUDED.client_id, granted_scope = EXCLUDED.granted_scope,
         revocation_url = EXCLUDED.revocation_url, issuer = EXCLUDED.issuer,
         client_secret_ref = EXCLUDED.client_secret_ref,
         account = EXCLUDED.account, connected_by = EXCLUDED.connected_by, connected_at = now(),
         refreshed_at = NULL, status = 'connected', status_reason = NULL, status_at = NULL
       RETURNING generation`,
      [
        i.connectorId,
        i.refreshCiphertext,
        i.tokenUrl,
        i.clientId,
        i.grantedScope,
        JSON.stringify(i.account),
        i.connectedBy,
        i.revocationUrl,
        i.issuer,
        i.clientSecretRef,
      ]
    );
    return res.rows[0]!.generation;
  },
  async saveRefresh(connectorId, generation, refreshCiphertext, grantedScope) {
    const res = await pool.query(
      `UPDATE app.application_http_connector_oauth
          SET refresh_ciphertext = COALESCE($3, refresh_ciphertext),
              granted_scope = COALESCE($4, granted_scope), refreshed_at = now()
        WHERE connector_id = $1 AND generation = $2 AND status = 'connected'`,
      [connectorId, generation, refreshCiphertext ?? null, grantedScope ?? null]
    );
    return (res.rowCount ?? 0) > 0;
  },
  async markReconnect(connectorId, generation, reason) {
    await pool.query(
      `UPDATE app.application_http_connector_oauth
          SET status = 'reconnect_required', status_reason = $3, status_at = now()
        WHERE connector_id = $1 AND generation = $2`,
      [connectorId, generation, reason]
    );
  },
  async remove(connectorId) {
    const res = await pool.query<DbConnectionRow>(
      `DELETE FROM app.application_http_connector_oauth WHERE connector_id = $1 RETURNING ${SPALTEN}`,
      [connectorId]
    );
    return res.rows[0] ? ausZeile(res.rows[0]) : null;
  },
  async createState(row) {
    // Every new start also clears expired starts — there is otherwise nobody who does it.
    await pool.query(
      `DELETE FROM app.application_http_connector_oauth_state WHERE expires_at < now() - interval '1 day'`
    );
    await pool.query(
      `INSERT INTO app.application_http_connector_oauth_state
         (state_hash, connector_id, username, verifier_ciphertext, redirect_uri, fingerprint, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        row.stateHash,
        row.connectorId,
        row.username,
        row.verifierCiphertext,
        row.redirectUri,
        row.fingerprint,
        row.expiresAt,
      ]
    );
  },
  async rueckrufSchluessel(connectorId) {
    await pool.query(
      `INSERT INTO app.application_http_connector_oauth_rueckruf (connector_id, schluessel)
       VALUES ($1, $2) ON CONFLICT (connector_id) DO NOTHING`,
      [connectorId, neuerRueckrufSchluessel()]
    );
    const res = await pool.query<{ schluessel: string }>(
      'SELECT schluessel FROM app.application_http_connector_oauth_rueckruf WHERE connector_id = $1',
      [connectorId]
    );
    return res.rows[0]!.schluessel;
  },
  async takeState(stateHash, username) {
    const res = await pool.query<{
      state_hash: string;
      connector_id: number;
      username: string;
      verifier_ciphertext: string;
      redirect_uri: string;
      fingerprint: string;
      expires_at: Date;
      used_at: Date | null;
    }>(
      `UPDATE app.application_http_connector_oauth_state SET used_at = now()
        WHERE state_hash = $1 AND username = $2 AND used_at IS NULL
        RETURNING state_hash, connector_id, username, verifier_ciphertext, redirect_uri, fingerprint,
                  expires_at, used_at`,
      [stateHash, username]
    );
    const r = res.rows[0];
    if (r) {
      return {
        ok: true,
        row: {
          stateHash: r.state_hash,
          connectorId: r.connector_id,
          username: r.username,
          verifierCiphertext: r.verifier_ciphertext,
          redirectUri: r.redirect_uri,
          fingerprint: r.fingerprint,
          expiresAt: new Date(r.expires_at),
          usedAt: r.used_at ? new Date(r.used_at) : null,
        },
      };
    }
    const da = await pool.query<{ username: string; used_at: Date | null }>(
      'SELECT username, used_at FROM app.application_http_connector_oauth_state WHERE state_hash = $1',
      [stateHash]
    );
    const d = da.rows[0];
    if (!d) return { ok: false, grund: 'state_unknown' };
    return { ok: false, grund: d.username !== username ? 'state_foreign' : 'state_used' };
  },
};

/** 24 random bytes, base64url — the key of a callback address (finding M1). */
export function neuerRueckrufSchluessel(): string {
  return randomBytes(24).toString('base64url');
}

let store: OAuth2UserStore = pgStore;

/** For tests only: insert another store (and with `undefined` put the real one back). */
export function setOAuth2UserStore(s: OAuth2UserStore | undefined): void {
  store = s ?? pgStore;
  resetOAuth2UserState();
}

export function oauth2UserStore(): OAuth2UserStore {
  return store;
}

// ── State in the process ──────────────────────────────────────────────────────────────────────

/**
 * What the process knows about a connection — a copy of the row without ciphertext, so that not
 * every request asks the database. The database remains authoritative: every renewal reads it anew,
 * connecting, disconnecting and "reconnect required" write the copy along. `null` = no connection.
 */
interface Abschrift {
  generation: number;
  /** When connected — distinguishes two connections of the same generation (disconnecting deletes the row). */
  connectedAt: string;
  status: 'connected' | 'reconnect_required';
  statusReason: string | null;
  tokenUrl: string;
  clientId: string;
  clientSecretRef: string | null;
}
const abschriften = new Map<number, Abschrift | null>();

/**
 * Renewal tokens that the database has not (yet) accepted — the one case in which a token
 * would otherwise be lost although the process is alive. They go along with the next save.
 */
const ungespeichert = new Map<number, { generation: number; refreshToken: string }>();

export function resetOAuth2UserState(): void {
  abschriften.clear();
  ungespeichert.clear();
}

function abschriftVon(c: OAuth2UserConnection): Abschrift {
  return {
    generation: c.generation,
    connectedAt: c.connectedAt,
    status: c.status,
    statusReason: c.statusReason,
    tokenUrl: c.tokenUrl,
    clientId: c.clientId,
    clientSecretRef: c.clientSecretRef,
  };
}

/** The key of a connection's access token in the shared store (namespace `connector-user`). */
export function oauth2UserCacheKey(connectorId: number, generation: number): string {
  return createHash('sha256')
    .update(JSON.stringify(['connector-user', connectorId, generation]))
    .digest('hex');
}

async function abschrift(connectorId: number): Promise<Abschrift | null> {
  if (abschriften.has(connectorId)) return abschriften.get(connectorId) ?? null;
  const c = await store.load(connectorId);
  const a = c ? abschriftVon(c) : null;
  abschriften.set(connectorId, a);
  return a;
}

/**
 * Which connection currently applies — as part of a cache key (ADR 0443, second round reviewer N8):
 * after disconnecting and connecting a **different** account the cache would otherwise deliver the rows of the old one until
 * `cacheSeconds`. Generation **and** timestamp, because disconnecting deletes the row and the next
 * connect starts again at generation 1. `null` = not connected.
 */
export async function verbindungsStand(connectorId: number): Promise<string | null> {
  const a = await abschrift(connectorId);
  return a ? `${a.generation}@${a.connectedAt}` : null;
}

/** After connecting, disconnecting or a status change: set the copy anew. */
export function merkeVerbindung(connectorId: number, c: OAuth2UserConnection | null): void {
  abschriften.set(connectorId, c ? abschriftVon(c) : null);
  if (!c || ungespeichert.get(connectorId)?.generation !== c.generation) {
    ungespeichert.delete(connectorId);
  }
}

function nichtVerbunden(host: string): OAuth2TokenError {
  return new OAuth2TokenError(
    'OAuth2: no account is connected to this connector yet — an admin connects one under Connections → REST API; nothing was sent',
    { grund: 'not_connected', host, status: 0 }
  );
}

function neuVerbinden(
  host: string,
  reason: string,
  extra: { status?: number; error?: string; description?: string } = {}
): OAuth2TokenError {
  return new OAuth2TokenError(
    `OAuth2: the connected account must be connected again (${reason}) — nothing was sent`,
    {
      grund: 'reconnect_required',
      host,
      status: extra.status ?? 0,
      detail: reason,
      ...(extra.error ? { error: extra.error } : {}),
      ...(extra.description ? { description: extra.description } : {}),
    }
  );
}

function entschluesseln(ciphertext: string): string {
  return decryptSecret(ciphertext, requireMasterKey());
}

export function verschluesseln(klartext: string): string {
  return encryptSecret(klartext, requireMasterKey());
}

/**
 * The access token for a request via a connector with a connected account. Fails **without a
 * retrieval** if nothing is connected, the connection has ended, or token address or
 * client ID are no longer the ones the renewal token is bound to.
 */
export async function getOAuth2UserAccessToken(
  req: OAuth2UserRequest,
  scope: OAuth2FetchScope,
  { force = false }: { force?: boolean } = {}
): Promise<OAuth2Token> {
  const host = hostOf(req.tokenUrl);
  const connectorId = scope.connectorId;
  if (connectorId === undefined) throw nichtVerbunden(host);
  const a = await abschrift(connectorId);
  if (!a) throw nichtVerbunden(host);
  if (a.status === 'reconnect_required') throw neuVerbinden(host, a.statusReason ?? 'unknown');
  // The renewal token goes only where it came from (ADR 0442). Not noted in the database:
  // a global connector can see different `${app.…}` values per app — an app with a deviating
  // address should not end the connection of the others.
  // Likewise the secret: only that of the reference recorded when connecting goes to the
  // recorded address (finding N1) — a bent reference means "neu verbinden" (reconnect).
  if (
    req.tokenUrl !== a.tokenUrl ||
    req.clientId !== a.clientId ||
    (req.clientSecretRef ?? null) !== a.clientSecretRef
  ) {
    throw neuVerbinden(host, 'config_changed');
  }
  const generation = a.generation;
  return cachedOAuth2Token(
    oauth2UserCacheKey(connectorId, generation),
    () => erneuern(connectorId, generation, req, scope),
    { force }
  );
}

/** The renewal (RFC 6749 section 6) — once per connection at a time (key of the store). */
async function erneuern(
  connectorId: number,
  generation: number,
  req: OAuth2UserRequest,
  scope: OAuth2FetchScope
): Promise<{ accessToken: string; lifetimeMs: number }> {
  const host = hostOf(req.tokenUrl);
  // The database is authoritative: if someone has meanwhile disconnected or reconnected, that applies.
  const c = await store.load(connectorId);
  if (!c || c.generation !== generation) {
    merkeVerbindung(connectorId, c);
    throw c ? neuVerbinden(host, 'reconnected') : nichtVerbunden(host);
  }
  if (c.status !== 'connected') {
    merkeVerbindung(connectorId, c);
    throw neuVerbinden(host, c.statusReason ?? 'unknown');
  }
  const offen = ungespeichert.get(connectorId);
  let refreshToken: string | null;
  try {
    refreshToken =
      offen && offen.generation === generation
        ? offen.refreshToken
        : c.refreshCiphertext
          ? entschluesseln(c.refreshCiphertext)
          : null;
  } catch {
    // `SECRETS_KEY` changed (docs/SECRETS-ROTATION.md) or ciphertext damaged: the token is
    // lost — reconnect, instead of failing on decryption with every request.
    await store.markReconnect(connectorId, generation, 'undecryptable');
    merkeVerbindung(connectorId, {
      ...c,
      status: 'reconnect_required',
      statusReason: 'undecryptable',
    });
    throw neuVerbinden(host, 'undecryptable');
  }
  if (!refreshToken) {
    // The provider gave no renewal token when connecting (Google without `access_type=offline`,
    // Microsoft/Atlassian without `offline_access`) — the first access token has expired.
    await store.markReconnect(connectorId, generation, 'no_refresh_token');
    merkeVerbindung(connectorId, {
      ...c,
      status: 'reconnect_required',
      statusReason: 'no_refresh_token',
    });
    throw neuVerbinden(host, 'no_refresh_token');
  }

  const form: Record<string, string> = { grant_type: 'refresh_token', refresh_token: refreshToken };
  for (const [k, v] of Object.entries(req.tokenParams ?? {})) form[k] = v;
  let antwort;
  try {
    antwort = await callTokenEndpoint(
      {
        tokenUrl: c.tokenUrl,
        clientId: c.clientId,
        clientSecret: req.clientSecret,
        clientAuth: req.clientAuth,
        form,
        geheim: [refreshToken],
      },
      scope,
      'oauth2 access token refreshed'
    );
  } catch (err) {
    if (
      err instanceof OAuth2TokenError &&
      err.info.grund === 'rejected' &&
      err.info.error === 'invalid_grant'
    ) {
      // The provider ended the connection (revoked, expired, password changed, a
      // rotated token was used twice). No further attempt until an admin reconnects.
      // If meanwhile disconnected (disconnecting revokes at the provider) or reconnected, that applies.
      const jetzt = await store.load(connectorId);
      if (!jetzt || jetzt.generation !== generation) {
        merkeVerbindung(connectorId, jetzt);
        throw jetzt ? neuVerbinden(host, 'reconnected') : nichtVerbunden(host);
      }
      await store.markReconnect(connectorId, generation, 'invalid_grant');
      merkeVerbindung(connectorId, {
        ...c,
        status: 'reconnect_required',
        statusReason: 'invalid_grant',
      });
      logger.warn(
        { connectorId, host },
        'oauth2 refresh token rejected (invalid_grant) — reconnect required'
      );
      throw neuVerbinden(host, 'invalid_grant', {
        status: err.info.status,
        error: 'invalid_grant',
        ...(err.info.description ? { description: err.info.description } : {}),
      });
    }
    throw err;
  }

  const neu = antwort.body['refresh_token'];
  const neuerToken =
    typeof neu === 'string' && neu.length > 0 && neu !== refreshToken ? neu : undefined;
  const gewaehrt = typeof antwort.body['scope'] === 'string' ? antwort.body['scope'] : undefined;
  // First into the process, then into the database: if saving fails, the new token is not
  // lost as long as the process is alive (ADR 0442, rotation).
  const zuSpeichern = neuerToken ?? (offen?.generation === generation ? refreshToken : undefined);
  if (zuSpeichern !== undefined)
    ungespeichert.set(connectorId, { generation, refreshToken: zuSpeichern });
  let gespeichert: boolean;
  try {
    gespeichert = await store.saveRefresh(
      connectorId,
      generation,
      zuSpeichern !== undefined ? verschluesseln(zuSpeichern) : undefined,
      gewaehrt
    );
  } catch (err) {
    logger.error(
      { connectorId, host, err: err instanceof Error ? err.message : String(err) },
      'oauth2 refresh token could not be stored — kept in the process, retried at the next refresh'
    );
    return { accessToken: antwort.accessToken, lifetimeMs: antwort.lifetimeMs };
  }
  if (!gespeichert) {
    // Disconnected or reconnected during the renewal: this token no longer belongs to any connection.
    ungespeichert.delete(connectorId);
    const jetzt = await store.load(connectorId);
    merkeVerbindung(connectorId, jetzt);
    throw jetzt ? neuVerbinden(host, 'reconnected') : nichtVerbunden(host);
  }
  if (ungespeichert.get(connectorId)?.generation === generation) ungespeichert.delete(connectorId);
  return { accessToken: antwort.accessToken, lifetimeMs: antwort.lifetimeMs };
}

/** The interface rejected `sent` with 401 — the same rule as for client credentials (ADR 0435). */
export function reportRejectedOAuth2UserToken(
  req: OAuth2UserRequest,
  sent: OAuth2Token,
  scope: OAuth2FetchScope
): 'renew' | 'keep' {
  const connectorId = scope.connectorId;
  const a = connectorId !== undefined ? abschriften.get(connectorId) : undefined;
  if (connectorId === undefined || !a) return 'keep';
  return bewerteAbgelehntenToken(oauth2UserCacheKey(connectorId, a.generation), sent, {
    log: { connectorId, host: hostOf(req.tokenUrl) },
    frisch: 'oauth2 user token rejected by the API right after refreshing — kept, not renewed',
    verworfen: 'oauth2 user token discarded after HTTP 401 — renewing',
    anlass: 'api_401',
  });
}

/** After connecting: put the access token from the code exchange into the store. */
export async function legeZugriffstokenAb(
  connectorId: number,
  generation: number,
  accessToken: string,
  lifetimeMs: number
): Promise<void> {
  await cachedOAuth2Token(
    oauth2UserCacheKey(connectorId, generation),
    () => Promise.resolve({ accessToken, lifetimeMs }),
    { force: true }
  );
}

/** On disconnecting: discard the access token of the generation. */
export function verwirfZugriffstoken(connectorId: number, generation: number): void {
  dropCachedOAuth2Token(oauth2UserCacheKey(connectorId, generation));
}

// ── Restoring an app version (finding M3) ─────────────────────────────────────────────────────

/** What hung on a connector of the app before restoring — per name. */
export interface GesicherteVerbindung {
  name: string;
  /** The sign-in of the previous version (for revocation, if the connection ends). */
  auth: unknown;
  allowPrivateHosts: string[] | undefined;
  schluessel: string | null;
  verbindung: OAuth2UserConnection | null;
}

/** A connection that restoring has ended — the caller revokes it after the commit. */
export interface BeendeteVerbindung {
  appId: number;
  name: string;
  auth: OAuth2UserAuth | null;
  allowPrivateHosts: string[] | undefined;
  verbindung: OAuth2UserConnection;
}

/**
 * Before deleting the connectors of an app (in the transaction of restoring): secure connections and
 * callback keys per connector name. Without that they would silently disappear by cascade.
 */
export async function sichereVerbindungen(
  client: PoolClient,
  appId: number
): Promise<GesicherteVerbindung[]> {
  const res = await client.query<
    DbConnectionRow & { name: string; config: unknown; schluessel: string | null; c_id: number }
  >(
    `SELECT c.id AS c_id, c.name, c.config, r.schluessel, o.connector_id, o.generation,
            o.refresh_ciphertext, o.token_url, o.client_id, o.revocation_url, o.issuer,
            o.client_secret_ref, o.granted_scope, o.account, o.connected_by, o.connected_at, o.refreshed_at, o.status,
            o.status_reason
       FROM app.application_http_connector c
       LEFT JOIN app.application_http_connector_oauth o ON o.connector_id = c.id
       LEFT JOIN app.application_http_connector_oauth_rueckruf r ON r.connector_id = c.id
      WHERE c.app_id = $1 AND (o.connector_id IS NOT NULL OR r.connector_id IS NOT NULL)`,
    [appId]
  );
  return res.rows.map((r) => {
    const cfg = (r.config ?? {}) as { auth?: unknown; allowPrivateHosts?: string[] };
    return {
      name: r.name,
      auth: cfg.auth ?? null,
      allowPrivateHosts: cfg.allowPrivateHosts,
      schluessel: r.schluessel,
      verbindung: r.connector_id === null ? null : ausZeile({ ...r, connector_id: r.c_id }),
    };
  });
}

/**
 * Lifting in place (ADR 0456): the connectors stay, so no cascade takes the connections
 * along. After `sichereVerbindungen` (in the same transaction) they are detached here, so that
 * `uebertrageVerbindungen` re-attaches them as with replacing — and the binding is checked afterwards.
 * Callback keys and open sign-in processes stay at the connector.
 */
export async function loeseVerbindungen(client: PoolClient, appId: number): Promise<void> {
  await client.query(
    `DELETE FROM app.application_http_connector_oauth
      WHERE connector_id IN (SELECT id FROM app.application_http_connector WHERE app_id = $1)`,
    [appId]
  );
}

/**
 * After re-creating (in the same transaction): attach key and connection to the connector of the same
 * name — the connection only if the new version carries the same binding. Returns the
 * connections that end as a result; revocation happens after the commit (network does not belong in the transaction).
 */
export async function uebertrageVerbindungen(
  client: PoolClient,
  appId: number,
  gesichert: GesicherteVerbindung[]
): Promise<{
  /** Transferred provisionally — whether the binding matches is checked by `pruefeUebertrageneVerbindungen` after the commit. */
  uebertragen: Array<{ name: string; connectorId: number }>;
  beendet: BeendeteVerbindung[];
}> {
  const uebertragen: Array<{ name: string; connectorId: number }> = [];
  const beendet: BeendeteVerbindung[] = [];
  if (gesichert.length === 0) return { uebertragen, beendet };
  const neu = await client.query<{ id: number; name: string; config: unknown }>(
    'SELECT id, name, config FROM app.application_http_connector WHERE app_id = $1',
    [appId]
  );
  const jeName = new Map(neu.rows.map((r) => [r.name, r]));
  for (const g of gesichert) {
    const ziel = jeName.get(g.name);
    if (ziel && g.schluessel) {
      await client.query(
        `INSERT INTO app.application_http_connector_oauth_rueckruf (connector_id, schluessel)
         VALUES ($1, $2) ON CONFLICT (connector_id) DO NOTHING`,
        [ziel.id, g.schluessel]
      );
    }
    const v = g.verbindung;
    if (!v) continue;
    const neueAuth = (ziel?.config as { auth?: unknown } | undefined)?.auth;
    // Attached to every connector of the same name that declares a connected account; whether the
    // restored version matches the **recorded** binding (resolved token address,
    // client ID, secret reference) can only be resolved after the commit (app variables).
    if (ziel && (neueAuth as { kind?: unknown } | undefined)?.kind === 'oauth2_user') {
      await client.query(
        `INSERT INTO app.application_http_connector_oauth
           (connector_id, generation, refresh_ciphertext, token_url, client_id, revocation_url, issuer,
            granted_scope, account, connected_by, connected_at, refreshed_at, status, status_reason,
            status_at, client_secret_ref)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now(), $15)`,
        [
          ziel.id,
          v.generation,
          v.refreshCiphertext,
          v.tokenUrl,
          v.clientId,
          v.revocationUrl,
          v.issuer,
          v.grantedScope,
          JSON.stringify(v.account),
          v.connectedBy,
          v.connectedAt,
          v.refreshedAt,
          v.status,
          v.statusReason,
          v.clientSecretRef,
        ]
      );
      uebertragen.push({ name: g.name, connectorId: ziel.id });
    } else {
      beendet.push({
        appId,
        name: g.name,
        auth:
          (g.auth as OAuth2UserAuth | null)?.kind === 'oauth2_user'
            ? (g.auth as OAuth2UserAuth)
            : null,
        allowPrivateHosts: g.allowPrivateHosts,
        verbindung: v,
      });
    }
  }
  // The process does not know the new IDs yet (it reads them on first access); the old ones
  // are never issued again by the sequence — their copies stay unreachable.
  return { uebertragen, beendet };
}
