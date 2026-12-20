import { z } from 'zod';
import { oauth2ClientAuthSchema } from './http-connector.js';

/**
 * Document intake provider seam (ADR 0038 + ADR 0040). An inbound channel per app pulls documents into
 * the existing OCR/vision → workflow chain (ADR 0033): body/file lands as `application_resource`
 * and triggers `resource:uploaded` via the event bus. A new channel is **data**: enum value
 * (`intakeTypeSchema`) + registered provider (`registerIntakeProvider`) — no special case in the
 * poller/service. Shipped: `imap` (email mailbox), `filesystem` (mounted directory) and
 * `webdav` (Nextcloud/ownCloud). As with the connectors, the DB holds **no** password — it is resolved via
 * the secrets provider seam (G1); on create/update a **write-only** `password` may be
 * passed, which is stored encrypted (db provider); the row holds only the `secret_ref`.
 */
export const intakeTypeSchema = z.enum(['imap', 'filesystem', 'webdav']);
export type IntakeType = z.infer<typeof intakeTypeSchema>;

/** Handling of an already ingested source file (file providers only): keep/delete/move. */
export const intakeProcessedActionSchema = z.enum(['none', 'delete', 'move']);
export type IntakeProcessedAction = z.infer<typeof intakeProcessedActionSchema>;

/** Provider-independent fields of every intake config (read by the service/poller). */
const intakeCommon = {
  /**
   * Optional restriction of the accepted MIME types (subset of the attachment whitelist).
   * If missing, the platform-wide attachment whitelist applies.
   */
  mimeWhitelist: z.array(z.string().min(1)).optional(),
  /** Aggregated event per message/file (default depends on type: `email:received` or `document:received`). */
  targetEvent: z.string().min(1).optional(),
  /** Polling interval in seconds (default 300). */
  pollIntervalSeconds: z.number().int().positive().optional(),
};

/** Common fields of the file providers (`filesystem`/`webdav`). */
const fileCommon = {
  ...intakeCommon,
  /** Include subdirectories. */
  recursive: z.boolean().optional(),
  /** What happens to the source file after ingestion (default `none` = read-only, dedup via sync_state). */
  processedAction: intakeProcessedActionSchema.optional(),
  /** Target directory/collection for `processedAction: 'move'`. */
  movePath: z.string().min(1).optional(),
};

/**
 * How a mailbox logs in (ADR 0438). **If the field is missing, `password` applies** — so every configuration saved before
 * ADR 0438 stays valid and behaves as before (password from `secret_ref`).
 *
 * `oauth2_client` is **the same** login method as on the HTTP connector (ADR 0435) — the same schema, hence
 * the same rules: client secret only as a `${secret:…}` reference, in token address, identifier and
 * scope only `${app.…}`/`${secret:…}`, extra fields not secret. The fetched access token logs the
 * mailbox in via SASL `XOAUTH2` (user = `username`, i.e. the mailbox address). For Microsoft 365
 * the scope is `https://outlook.office365.com/.default` (Spike V6, not the one for Graph).
 *
 * `allowPrivateHosts` releases — as on the connector — a token address on the internal network, and **only** that:
 * the inbound channel otherwise makes no HTTP call. Without an entry only public token addresses are reachable.
 */
export const mailOAuth2AuthSchema = oauth2ClientAuthSchema.extend({
  allowPrivateHosts: z.array(z.string().min(1)).optional(),
});
export type MailOAuth2Auth = z.infer<typeof mailOAuth2AuthSchema>;

export const mailAuthSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('password') }),
  mailOAuth2AuthSchema,
]);
export type MailAuth = z.infer<typeof mailAuthSchema>;

export const imapIntakeConfigSchema = z.object({
  ...intakeCommon,
  host: z.string().min(1),
  /** SSL/TLS (default true → port 993, otherwise 143). */
  ssl: z.boolean().optional(),
  port: z.number().int().positive().max(65535).optional(),
  /** Login name — with OAuth2 the address of the mailbox (part of the `XOAUTH2` login). */
  username: z.string().min(1),
  /** Login method (ADR 0438); if missing, `password` applies as before ADR 0438. */
  auth: mailAuthSchema.optional(),
  /** IMAP mailbox/folder (default `INBOX`). */
  mailbox: z.string().min(1).optional(),
  /** Optional additional IMAP search criteria (e.g. `UNSEEN`); dedup runs primarily via the UID. */
  search: z.string().optional(),
});
export type ImapIntakeConfig = z.infer<typeof imapIntakeConfigSchema>;

export const filesystemIntakeConfigSchema = z.object({
  ...fileCommon,
  /** Absolute directory path (mounted by the operator, e.g. an SMB/NFS share). */
  path: z.string().min(1),
  /**
   * A file counts as complete only once its mtime is ≥ `readyDelaySeconds` in the past
   * (prevents processing scanner files that are still being written, SMB race). Default 15.
   */
  readyDelaySeconds: z.number().int().nonnegative().optional(),
});
export type FilesystemIntakeConfig = z.infer<typeof filesystemIntakeConfigSchema>;

export const webdavIntakeConfigSchema = z.object({
  ...fileCommon,
  /** Base URL of the WebDAV share (e.g. `https://cloud.example/remote.php/dav/files/user`). */
  baseUrl: z.string().url(),
  /** Subpath within the share (default root). */
  path: z.string().optional(),
  username: z.string().min(1),
});
export type WebdavIntakeConfig = z.infer<typeof webdavIntakeConfigSchema>;

/**
 * Config union over the three providers. Without a discriminator in the object (the type is on the row,
 * column `intake_type`); the required fields (`host`/`path`/`baseUrl`) make the variants disjoint.
 * The provider casts internally to its specific config and validates required fields at runtime.
 */
export const intakeConfigSchema = z.union([
  imapIntakeConfigSchema,
  filesystemIntakeConfigSchema,
  webdavIntakeConfigSchema,
]);
export type IntakeConfig = z.infer<typeof intakeConfigSchema>;

export const createIntakeSchema = z.object({
  name: z.string().min(1).max(100),
  type: intakeTypeSchema.default('imap'),
  config: intakeConfigSchema,
  /** Write-only: stored as an encrypted secret (db provider) → `secret_ref`. */
  password: z.string().min(1).optional(),
  /** Alternative to `password`: an already existing secret ref (`env:KEY` | `db:KEY`). */
  secretRef: z.string().optional(),
});
export type CreateIntakeInput = z.infer<typeof createIntakeSchema>;

export const updateIntakeSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  type: intakeTypeSchema.optional(),
  config: intakeConfigSchema.optional(),
  password: z.string().min(1).optional(),
  secretRef: z.string().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateIntakeInput = z.infer<typeof updateIntakeSchema>;
