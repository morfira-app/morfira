import { z } from 'zod';

/**
 * The connection of an HTTP connector with `auth.kind = 'oauth2_user'` (ADR 0442): completion of the
 * connect flow and the state that the Administration shows. Separate from the descriptor
 * (`http-connector.ts`), because the state does not belong to the configuration — it travels in no bundle.
 */

/**
 * What the UI's callback page sends to the server — logged in, so that completion is bound to the
 * session of the admin who started it. Either `code` or `error` (RFC 6749
 * section 4.1.2/4.1.2.1); `iss` (RFC 9207) only if the provider sends it along.
 */
/** The provider's text is shortened instead of rejected — otherwise “Invalid request body” would appear (K6). */
const gekuerzt = (max: number) => z.string().transform((v) => v.slice(0, max));

export const connectorOAuthCompleteSchema = z.object({
  /** The key from the callback address `/oauth/connector-callback/<key>` (finding M1). */
  schluessel: z.string().min(1).max(200),
  state: z.string().min(1).max(512),
  code: z.string().min(1).max(4096).optional(),
  error: gekuerzt(200).optional(),
  errorDescription: gekuerzt(1000).optional(),
  iss: z.string().max(2000).optional(),
});
export type ConnectorOAuthCompleteInput = z.infer<typeof connectorOAuthCompleteSchema>;

/** Where the statement “connected as …” comes from — and whether it is more than a guess. */
export type ConnectorOAuthAccountSource = 'id_token' | 'none';

export interface ConnectorOAuthAccount {
  /** Display name from the `id_token` (`name` → `preferred_username` → `email` → `sub`). */
  label?: string;
  /** `sub` of the `id_token` — the stable identifier at the provider. */
  subject?: string;
  source: ConnectorOAuthAccountSource;
  /** Did the `id_token` come via HTTPS directly from the token address (OIDC Core 3.1.3.7, point 6)? */
  tls?: boolean;
}

/**
 * The state of a connection as `GET /api/admin/http-connectors/:id/oauth` reports it.
 *
 *  - `not_connected` — never connected or disconnected
 *  - `connected` — a refresh token (or at least an access token) is present
 *  - `reconnect_required` — the provider ended the connection (`invalid_grant`), there was no
 *    refresh token, or token address/client identifier were changed since connecting
 */
export interface ConnectorOAuthStatus {
  connectorId: number;
  state: 'not_connected' | 'connected' | 'reconnect_required';
  /** Why it must be reconnected (`invalid_grant`, `no_refresh_token`, `config_changed`). */
  reason?: string;
  account?: ConnectorOAuthAccount;
  connectedBy?: string;
  connectedAt?: string;
  refreshedAt?: string;
  /** Is a refresh token present? Without it the connection holds only until the access token expires. */
  hasRefreshToken?: boolean;
  /** The callback address of this connector that the admin enters at the provider. */
  redirectUri: string;
  /**
   * The revocation address of the configuration differs from the one recorded on connecting — “Trennen” (disconnect)
   * keeps revoking there; the new one applies only after connecting anew.
   */
  revocationChanged?: boolean;
  /** Host of the revocation address recorded on connecting — that is where revocation goes today. */
  revocationHostBound?: string;
  /** Host of the configuration's revocation address — applies only after connecting anew. */
  revocationHostConfigured?: string;
  /** The recorded or entered revocation address: origin and path, without query. */
  revocationUrlBound?: string;
  revocationUrlConfigured?: string;
  /** For `config_changed`: which fields were changed since connecting. */
  changedFields?: string[];
}

/**
 * What the confirmation before the jump shows — without `state` (finding N6): where the browser goes, where the
 * code is redeemed, where revocation goes on disconnecting and which issuer is expected.
 */
export interface ConnectorOAuthVorschau {
  authorizeHost: string;
  tokenHost: string;
  revocationHost?: string;
  issuer?: string;
  publicClient: boolean;
  redirectUri: string;
}

/** What “Verbinden” (connect) returns: the address and, for confirmation before the jump, its hosts. */
export interface ConnectorOAuthStart {
  authorizeUrl: string;
  redirectUri: string;
  expiresAt: string;
  authorizeHost: string;
  tokenHost: string;
  /** Without a client secret: anyone who intercepts the code and had the verifier could redeem it. */
  publicClient: boolean;
}
