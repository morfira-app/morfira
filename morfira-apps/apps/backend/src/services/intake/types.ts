import type { IntakeConfig } from '@morfira/zod-schemas';
import type { OAuth2TokenSession } from '../http-connectors/auth.js';

/**
 * Contracts of the document intake provider seam (ADR 0038 + ADR 0040). A provider fetches its source
 * and returns the **new** documents together with attachments/bytes — it knows neither the record store
 * nor the event bus (that is done by `service.ts`). This keeps a provider oriented purely on its source
 * and testable without a DB. Shipped: `imap` (email mailbox), `filesystem` (directory), `webdav`.
 */

/** A single extracted attachment / file (already as bytes in memory). */
export interface IntakeAttachment {
  filename: string;
  mimeType: string;
  bytes: Buffer;
}

/** A fetched message/file in provider-neutral form. */
export interface IntakeMessage {
  /**
   * Stable, monotonically increasing source ID (IMAP UID) — basis of the incremental dedup for the email provider.
   * File providers do **not** set it; there the provider itself deduplicates via `sync_state.seen`.
   */
  uid?: number;
  messageId: string;
  from: string;
  subject: string;
  /** ISO 8601 timestamp of the message/file. */
  date: string;
  /** Plain-text body (empty for file providers). */
  text: string;
  attachments: IntakeAttachment[];
}

/**
 * Persistent sync state per channel (`application_intake.sync_state`). The email provider uses
 * `lastSeenUid`/`uidValidity` (IMAP UID; `uidValidity` as a string, because IMAP returns a `bigint` —
 * if it changes, the numbering was reset on the server and the provider starts anew). The
 * file providers use `seen`: source key (path/URL) → signature from mtime+size or WebDAV `etag`,
 * so that a file is not processed twice.
 */
export interface IntakeSyncState {
  lastSeenUid?: number;
  uidValidity?: string;
  seen?: Record<string, string>;
}

export interface IntakeFetchInput {
  config: IntakeConfig;
  /** Resolved source password (obtained by the service via the secrets seam; password-based channels only). */
  password: string | undefined;
  /**
   * Only with `auth.kind = 'oauth2_client'` (IMAP, ADR 0438): the token session, opened by the service
   * (the first token is already fetched). The provider signs in with it via `XOAUTH2` — and knows
   * neither secret nor token URL for that.
   */
  mailToken?: OAuth2TokenSession;
  state: IntakeSyncState;
}

export interface IntakeFetchResult {
  messages: IntakeMessage[];
  nextState: IntakeSyncState;
}

/**
 * What became of one delivered message once the service tried to store it:
 * - `stored`: everything taken over — only now may the provider delete or move the source;
 * - `kept`: stored, but something was not taken over (empty, too large, type not allowed) — the
 *   source stays where it is and is not delivered again while it is unchanged;
 * - `failed`: storing threw — the source stays and is delivered again on the next poll.
 */
export type IntakeOutcome = 'stored' | 'kept' | 'failed';

export interface IntakeHandled {
  messageId: string;
  outcome: IntakeOutcome;
}

export interface IntakeAcknowledgeResult {
  nextState: IntakeSyncState;
  /** Per-source problems (delete/move failed); they end up in `last_error`, nothing is lost. */
  errors: string[];
}

/** Provider contract — like `ConnectorDriver`/`StorageProvider`/`AuthProvider`. */
export interface IntakeProvider {
  /**
   * Reads new documents. **Never changes the source** — deleting or moving happens in
   * `acknowledge`, after the service stored the message. Until 2026-12 the folder and WebDAV
   * providers deleted right after reading, and every error between reading and storing lost the
   * file for good.
   */
  fetchNew(input: IntakeFetchInput): Promise<IntakeFetchResult>;
  /**
   * Optional: called once per poll with the outcome of every delivered message, before the sync
   * state is persisted. The only place where a provider may delete or move a source, and only for
   * `stored`. Returns the state to persist (e.g. without the entries of `failed` messages, so they
   * come again). Providers without it (IMAP) never change their source.
   */
  acknowledge?(
    input: Omit<IntakeFetchInput, 'state'>,
    nextState: IntakeSyncState,
    handled: IntakeHandled[]
  ): Promise<IntakeAcknowledgeResult>;
  /**
   * Optional, lightweight connection test (open the source, **without** loading documents). Throws on
   * error with a descriptive message — serves the “Test connection” button.
   */
  verify?(input: Omit<IntakeFetchInput, 'state'>): Promise<void>;
}
