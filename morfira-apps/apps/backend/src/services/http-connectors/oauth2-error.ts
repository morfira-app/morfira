import { AppError, OAUTH2_NICHT_ADMIN_MELDUNG } from '../../middleware/error-handler.js';

export { OAUTH2_NICHT_ADMIN_MELDUNG };

/**
 * Why the token retrieval of an OAuth2 sign-in failed (ADR 0435) — as a kind, not as a sentence:
 * the test button forms a translated message from it; the text of the counterpart stays literal.
 *
 *  - `rejected` — the token address rejected (`status`, `error`, `description` of the counterpart)
 *  - `unreachable` — no response (network, time limit, redirect, blocked target; `detail`)
 *  - `no_access_token` / `unsupported_token_type` — the response is unusable
 *  - `unresolved_address` — a placeholder remained in the token address
 *  - `empty_reference` — client ID or secret yielded nothing (`ref` names the reference)
 *  - `placeholder` — a field names a placeholder other than `${app.…}`/`${secret:…}` (`ref` = field)
 *  - `private_host` — the token address is in the internal network and not approved (ADR 0438)
 *  - `missing_setting` — a setting of the environment is missing (`ref` = variable, mail outbound, ADR 0438)
 *  - `not_connected` — `oauth2_user`: no account connected yet (ADR 0442); nothing was sent
 *  - `reconnect_required` — `oauth2_user`: the connection has to be re-established (`detail` =
 *    `invalid_grant`, `no_refresh_token` or `config_changed`); the token address is no longer
 *    asked until an admin reconnects
 */
export type OAuth2Grund =
  | 'rejected'
  | 'unreachable'
  | 'no_access_token'
  | 'unsupported_token_type'
  | 'unresolved_address'
  | 'empty_reference'
  | 'placeholder'
  | 'private_host'
  | 'missing_setting'
  | 'not_connected'
  | 'reconnect_required';

export interface OAuth2Fehler {
  grund: OAuth2Grund;
  /** Host of the token address — never the complete address. */
  host?: string;
  /** HTTP status of the token address; 0 = no response. */
  status: number;
  /** `error` of the counterpart (RFC 6749 section 5.2). */
  error?: string;
  /** `error_description` of the counterpart — literal, shortened, without a secret. */
  description?: string;
  /** Name of the reference or field (`empty_reference`, `placeholder`) — never a value. */
  ref?: string;
  /** Technical reason for `unreachable`/`unsupported_token_type`. */
  detail?: string;
}

/**
 * The token retrieval failed — **before** the interface was called. Its own class so that the
 * test button can separate the stage and every output to a non-admin can hide the plain text
 * (`fuerNichtAdmin`). `message` is the English version for admins and the log.
 */
export class OAuth2TokenError extends AppError {
  constructor(
    message: string,
    public readonly info: OAuth2Fehler
  ) {
    super(400, 'CONNECTOR_ERROR', message);
    this.name = 'OAuth2TokenError';
  }

  /** HTTP status of the token address (0 = no response). */
  get tokenStatus(): number {
    return this.info.status;
  }
}

/**
 * For outputs to non-admins: a failed token retrieval would otherwise name the host of the token address and
 * the error description of the authorization server — information about the setup that only the admin
 * is entitled to. Other errors stay unchanged.
 */
export function fuerNichtAdmin(err: unknown): unknown {
  return err instanceof OAuth2TokenError
    ? new AppError(502, 'CONNECTOR_ERROR', OAUTH2_NICHT_ADMIN_MELDUNG)
    : err;
}
