import type { ImapIntakeConfig, IntakeConfig, IntakeType } from '@morfira/zod-schemas';
import { resolveTokens } from '@morfira/token-resolver';
import { pool } from '../../db/pool.js';
import { resolveSecret, resolveSecretRefs } from '../secrets/index.js';
import { logger } from '../../logger.js';
import { buildSystemContextTree } from '../context.js';
import { applyAppVariables } from '../app-variables.js';
import { resolveOAuth2ClientRequest } from '../http-connectors/auth.js';
import type { OAuth2TokenSession } from '../http-connectors/auth.js';
import { OAuth2TokenError } from '../http-connectors/oauth2-error.js';
import type { OAuth2Fehler } from '../http-connectors/oauth2-error.js';
import {
  MailConnectionError,
  MailLoginRejectedError,
  MailProtocolError,
  beobachteSitzung,
  bereinigeFehler,
  geheimnisFormen,
  openMailTokenSession,
} from '../mail-oauth2.js';
import type { MailProtokollArt, MailServerAnswer, MailVerbindungsArt } from '../mail-oauth2.js';
import {
  writeResource,
  attachmentMimeFor,
  safeAttachmentName,
  MAX_RESOURCE_BYTES,
  resourceSha256,
} from '../resource-storage.js';
import { emitWorkflowEvent } from '../workflows/event-bus.js';
import { getIntakeProvider } from './registry.js';
import { intakeToResources } from './mapping.js';
import type { IntakeFetchResult, IntakeHandled, IntakeSyncState } from './types.js';

/** An active input channel in camelCase (mapped by the poller from `application_intake`). */
export interface IntakeRow {
  id: number;
  appId: number;
  intakeType: IntakeType;
  config: IntakeConfig;
  secretRef: string | null;
  syncState: IntakeSyncState;
}

export interface PollResult {
  messages: number;
  resources: number;
}

/** What a provider gets for signing in: the password **or** a token session (ADR 0438). */
interface IntakeCredentials {
  password: string | undefined;
  mailToken?: OAuth2TokenSession;
}

/**
 * What the erasure needs to know (ADR 0438): the forms of every issued token, of the sign-in line and
 * of the client secret. Filled as soon as the session exists — an error before that knows no token.
 */
interface Tilgung {
  formen: () => string[];
}

/**
 * The sign-in of a channel. Without `auth` (or with `kind: 'password'`) as before ADR 0438: the password
 * from `secret_ref`. With `oauth2_client` (IMAP only) the token request is resolved by the rules of ADR 0435
 * — `${secret:…}` from the app's store, `${app.…}` from its variables, otherwise nothing —
 * and the token session opened; the first token is thus fetched (if that fails, it throws
 * `OAuth2TokenError` before the mail server was addressed). The password is then not even
 * resolved.
 */
async function intakeCredentials(
  intakeId: number,
  appId: number,
  type: IntakeType,
  config: IntakeConfig,
  secretRef: string | null,
  tilgung: Tilgung,
  { freshToken = false }: { freshToken?: boolean } = {}
): Promise<IntakeCredentials> {
  const auth = type === 'imap' ? (config as ImapIntakeConfig).auth : undefined;
  if (auth?.kind === 'oauth2_client') {
    const context = buildSystemContextTree({ appId, username: 'system', isAdmin: true });
    await applyAppVariables(context, appId);
    const resolveRef = async (raw: string): Promise<string> =>
      resolveTokens(await resolveSecretRefs(raw, appId), context, true);
    const req = await resolveOAuth2ClientRequest(auth, resolveRef);
    // Already before the session: a failed token fetch knows no token, but the secret.
    tilgung.formen = () => geheimnisFormen(req.clientSecret);
    const beobachtet = beobachteSitzung(
      await openMailTokenSession(
        req,
        { kind: 'intake', id: intakeId },
        { allowHosts: auth.allowPrivateHosts, freshToken }
      ),
      (config as ImapIntakeConfig).username
    );
    tilgung.formen = () => beobachtet.formen(req.clientSecret);
    return { password: undefined, mailToken: beobachtet.session };
  }
  const password = secretRef ? await resolveSecret(secretRef, { appId }) : undefined;
  return { password };
}

/** Provider-dependent default for the aggregated context event, if the config sets no `targetEvent`. */
function defaultTargetEvent(type: IntakeType): string {
  return type === 'imap' ? 'email:received' : 'document:received';
}

/**
 * Fetches an input channel and feeds new documents into processing: per message/file
 * body and attachments are stored as `application_resource`; for **every** resource
 * `resource:uploaded` is emitted (existing OCR/vision workflows kick in immediately), and additionally once
 * aggregated the channel's `targetEvent` (default depends on type, `email:received` or `document:received`)
 * with the message context. Finally the incremental `sync_state` is persisted, so that no
 * document is processed twice.
 *
 * Each message is stored on its own: an error in one does not take the others with it. Only after
 * that may the provider delete or move a source (`acknowledge`, only for completely stored
 * messages) — a source is never gone before its document is in the database.
 */
export async function pollIntake(row: IntakeRow): Promise<PollResult> {
  const provider = getIntakeProvider(row.intakeType);
  if (!provider) {
    logger.error({ intakeId: row.id, intakeType: row.intakeType }, 'intake: no provider for type');
    return { messages: 0, resources: 0 };
  }

  // Every error of the mail path goes on only cleaned: it lands as `last_error` in the database,
  // in the operations panel, in `get_ops_status` (language model) and in operations alerts (ADR 0438).
  const tilgung: Tilgung = { formen: () => [] };
  let abruf: IntakeFetchResult;
  let creds: IntakeCredentials;
  try {
    creds = await intakeCredentials(
      row.id,
      row.appId,
      row.intakeType,
      row.config,
      row.secretRef,
      tilgung
    );
    abruf = await provider.fetchNew({
      config: row.config,
      ...creds,
      state: row.syncState ?? {},
    });
  } catch (err) {
    throw bereinigeFehler(err, tilgung.formen());
  }
  const { messages, nextState } = abruf;

  const targetEvent = row.config.targetEvent ?? defaultTargetEvent(row.intakeType);
  let resourceCount = 0;
  const handled: IntakeHandled[] = [];
  let firstError: unknown;

  for (const msg of messages) {
    try {
      const { resources, skipped } = intakeToResources(msg, {
        mimeFor: attachmentMimeFor,
        ...(row.config.mimeWhitelist ? { mimeWhitelist: row.config.mimeWhitelist } : {}),
      });

      const resourceIds: number[] = [];
      let bodyResourceId: number | undefined;

      for (const res of resources) {
        if (res.bytes.length === 0 || res.bytes.length > MAX_RESOURCE_BYTES) {
          skipped.push({ filename: res.filename, mimeType: res.mimeType, reason: 'size' });
          continue;
        }
        const storedName = safeAttachmentName(res.mimeType);
        await writeResource(row.appId, storedName, res.bytes);
        const inserted = await pool.query<{ id: number }>(
          `INSERT INTO app.application_resource (app_id, filename, stored_name, mime_type, size_bytes, created_by, sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [
            row.appId,
            res.filename,
            storedName,
            res.mimeType,
            res.bytes.length,
            `system:intake:${row.id}`,
            resourceSha256(res.bytes),
          ]
        );
        const id = inserted.rows[0]!.id;
        resourceIds.push(id);
        if (res.kind === 'body') bodyResourceId = id;
        resourceCount += 1;
        // Existing trigger semantics: a subscribed workflow can load directly by resourceId.
        emitWorkflowEvent('resource:uploaded', {
          appId: row.appId,
          resourceId: id,
          filename: res.filename,
          mimeType: res.mimeType,
        });
      }

      // Nothing disappears silently (ADR 0312): operations sees it in the log, a workflow on the event.
      if (skipped.length > 0) {
        logger.warn(
          { intakeId: row.id, appId: row.appId, messageId: msg.messageId, skipped },
          'intake: attachments not taken over'
        );
      }

      // Aggregated context event (from/subject) + all created resources.
      emitWorkflowEvent(targetEvent, {
        appId: row.appId,
        intakeId: row.id,
        messageId: msg.messageId,
        from: msg.from,
        subject: msg.subject,
        date: msg.date,
        resourceIds,
        ...(bodyResourceId !== undefined ? { bodyResourceId } : {}),
        ...(skipped.length > 0 ? { skipped } : {}),
      });
      handled.push({ messageId: msg.messageId, outcome: skipped.length > 0 ? 'kept' : 'stored' });
    } catch (err) {
      // The source stays (acknowledge keeps it); the poll still reports the error as last_error.
      handled.push({ messageId: msg.messageId, outcome: 'failed' });
      firstError ??= err;
      logger.error(
        { intakeId: row.id, appId: row.appId, messageId: msg.messageId, err },
        'intake: message could not be stored, source kept'
      );
    }
  }

  let state: IntakeSyncState = nextState;
  const ackErrors: string[] = [];
  if (provider.acknowledge) {
    try {
      const { password, mailToken } = creds;
      const ack = await provider.acknowledge(
        { config: row.config, password, ...(mailToken ? { mailToken } : {}) },
        nextState,
        handled
      );
      state = ack.nextState;
      ackErrors.push(...ack.errors);
    } catch (err) {
      // Without a confirmed outcome the previous state stays: everything is delivered again,
      // which may duplicate a document but never loses one.
      state = row.syncState ?? {};
      firstError ??= err;
    }
  } else if (firstError !== undefined) {
    // A provider without acknowledge (IMAP) only moves its cursor: keep the old one, so the
    // failed message comes again — as before, when the whole poll failed.
    state = row.syncState ?? {};
  }

  await pool.query(
    'UPDATE app.application_intake SET sync_state = $1, updated_at = NOW() WHERE id = $2',
    [JSON.stringify(state), row.id]
  );

  if (firstError !== undefined) throw bereinigeFehler(firstError, tilgung.formen());
  if (ackErrors.length > 0) {
    throw new Error(`intake: source not cleaned up (${ackErrors.length}): ${ackErrors[0]}`);
  }

  return { messages: messages.length, resources: resourceCount };
}

interface DbIntakeTestRow {
  app_id: number;
  intake_type: IntakeType;
  config: IntakeConfig;
  secret_ref: string | null;
}

/**
 * Result of the “Check connection” button (ADR 0438): two stages are an answer, not a server error —
 * `token` (already the token fetch failed, the mail server was never asked; `token` carries the parts
 * as on the connector) and `login` (the mail server rejected the sign-in; `server` carries its response
 * readably, decoded for `XOAUTH2`). Everything else (network, TLS, folder) throws as before.
 */
export type IntakeTestResult =
  | { ok: true }
  | { ok: false; stage: 'token'; message: string; token: OAuth2Fehler }
  | { ok: false; stage: 'login'; message: string; protocol: 'imap'; server: MailServerAnswer }
  | {
      ok: false;
      stage: 'protocol';
      message: string;
      protocol: 'imap';
      /** What was missing (`no_tls`, `no_oauth_mechanism`, `server_reply`) — the UI translates it. */
      art: MailProtokollArt;
      /** Only what the server said. */
      server: MailServerAnswer;
      detail?: string;
    }
  | {
      ok: false;
      stage: 'connection';
      message: string;
      protocol: 'imap';
      /** `certificate`, `timeout`, `unreachable` — the UI translates it. */
      art: MailVerbindungsArt;
      /** The reason from the library (e.g. `unable to verify the first certificate`). */
      detail?: string;
    };

/**
 * Lightweight connection test for a stored channel (serves the “Test connection” button):
 * opens the source without loading documents. With OAuth2 the token is fetched **fresh** — whoever has just
 * added a permission wants to check the new state, not the token from a moment ago.
 */
export async function testIntake(id: number): Promise<IntakeTestResult> {
  const res = await pool.query<DbIntakeTestRow>(
    'SELECT app_id, intake_type, config, secret_ref FROM app.application_intake WHERE id = $1',
    [id]
  );
  const row = res.rows[0];
  if (!row) throw new Error('Intake not found');
  const provider = getIntakeProvider(row.intake_type);
  if (!provider?.verify) {
    throw new Error(`Intake type '${row.intake_type}' does not support a connection test`);
  }
  const tilgung: Tilgung = { formen: () => [] };
  try {
    const creds = await intakeCredentials(
      id,
      row.app_id,
      row.intake_type,
      row.config,
      row.secret_ref,
      tilgung,
      { freshToken: true }
    );
    await provider.verify({ config: row.config, ...creds });
    return { ok: true };
  } catch (roh) {
    const err = bereinigeFehler(roh, tilgung.formen());
    if (err instanceof OAuth2TokenError) {
      return { ok: false, stage: 'token', message: err.message, token: err.info };
    }
    if (err instanceof MailLoginRejectedError && err.protocol === 'imap') {
      return {
        ok: false,
        stage: 'login',
        message: err.message,
        protocol: 'imap',
        server: err.server,
      };
    }
    if (err instanceof MailProtocolError && err.protocol === 'imap') {
      return {
        ok: false,
        stage: 'protocol',
        message: err.message,
        protocol: 'imap',
        art: err.art,
        server: err.server,
        ...(err.detail ? { detail: err.detail } : {}),
      };
    }
    if (err instanceof MailConnectionError && err.protocol === 'imap') {
      return {
        ok: false,
        stage: 'connection',
        message: err.message,
        protocol: 'imap',
        art: err.art,
        ...(err.detail ? { detail: err.detail } : {}),
      };
    }
    throw err;
  }
}
