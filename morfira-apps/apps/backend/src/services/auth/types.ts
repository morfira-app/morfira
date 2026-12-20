/**
 * Pluggable auth/identity provider (G3). The provider delivers exclusively the **identity**
 * (`AuthIdentity`); session token (internal JWT), `buildContextTree`, `sys.USER`, RBAC and
 * audit trail stay provider-independent. Two login forms are covered:
 * credential login (`authenticate`, e.g. `local`) and redirect flow
 * (`beginLogin`/`completeLogin`, e.g. `oidc`) — a provider implements one of the two.
 */

export interface AuthIdentity {
  username: string;
  displayName?: string;
  isAdmin: boolean;
  /** Highest permission level (e.g. page-builder inspection directly from the runtime). */
  isSuperAdmin?: boolean;
  /** Groups/roles from the identity source — end up as `roles` in the session JWT. */
  groups?: string[];
  /** Stable identifier where the source has one (local accounts, ADR 0280); otherwise 1. */
  userId?: number;
  /** The initial password still has to be changed — until then the session may do only that (ADR 0280). */
  mustChangePassword?: boolean;
  /** A shared device (ADR 0328): the session may do only the person selection. */
  geraet?: boolean;
  /**
   * The account has a second factor (ADR 0616): the password was right, but the session may do
   * nothing except enter the code until that is done.
   */
  totpRequired?: boolean;
}

export interface AuthBeginResult {
  /** Absolute IdP URL for the browser redirect. */
  url: string;
  /**
   * Transaction values (state/nonce/PKCE verifier) that the callback needs for validation —
   * the router puts them into a signed, short-lived, httpOnly cookie.
   */
  txn: Record<string, string>;
}

export interface AuthProvider {
  /** False as long as the provider lacks configuration — login endpoints then answer 503. */
  isConfigured(): boolean;
  /** Direct credential login (e.g. `local`). If the method is missing, POST /login answers 501. */
  authenticate?(credentials: { username: string; password: string }): Promise<AuthIdentity>;
  /** Redirect-Flow Phase 1: Authorize-URL + Transaktionswerte erzeugen. */
  beginLogin?(redirectUri: string): Promise<AuthBeginResult>;
  /** Redirect flow phase 2: callback query + transaction values → validated identity. */
  completeLogin?(
    params: Record<string, string | undefined>,
    txn: Record<string, string>,
    redirectUri: string
  ): Promise<AuthIdentity>;
  /**
   * The permission level **today**, from what the token carries (name, groups) and the current
   * configuration — without a round trip to the identity source (ADR 0171). `requireAuth` calls this per
   * request: the flags in the token are the state of the sign-in, and that held for up to seven days.
   * Whoever removes the admin group from the configuration or switches off the dev login thereby takes the
   * permissions away immediately. A change of group membership **in** the identity source is seen
   * only by the next sign-in — for that there is “Sitzungen beenden” (end sessions).
   */
  currentPrivileges?(identity: { username: string; groups: string[] }): Privileges;
}

export interface Privileges {
  isAdmin: boolean;
  isSuperAdmin: boolean;
}
