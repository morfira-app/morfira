import { z } from 'zod';

/**
 * What an incoming webhook (`POST /api/hooks/:token`) needs to know about the other party — declared
 * per action in `config.webhook` (ADR 0441). Three parts, all optional;
 * without a declaration everything stays as before ADR 0441 (the token in the path is the secret).
 *
 * - `signature` — authenticity check over the **raw** body, **before** the run. The method is
 *   declarative: HMAC-SHA256 with selectable encoding, prefix and signature base (timestamp +
 *   body), or an identical value in a header. No code per provider.
 * - `handshake` — the confirmation handshake during setup (return the challenge). Never starts a
 *   run; with a signature declaration only after the check has passed.
 * - `forwardHeaders` — headers that the workflow receives with the `webhook:received` event
 *   alongside the body (e.g. `X-GitHub-Event`). Never login and signature headers.
 *
 * **No secret in the declaration:** `secretRef` is exclusively a reference
 * `${secret:<provider>:<key>}` — it travels in the bundle, the value never does.
 */

/** A whole value that consists only of a secret reference: `${secret:<provider>:<key>}`. */
export const WEBHOOK_SECRET_REF = /^\$\{secret:[^}\s]+\}$/;

/** Name of an HTTP header — letters, digits, hyphen; compared case-insensitively. */
const headerNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]*$/, 'header: letters, digits and hyphen only');

/** Name of a field or query parameter of the handshake — top level only, no path. */
const handshakeFieldSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z_][A-Za-z0-9_-]*$/, 'field: letters, digits, underscore and hyphen only');

/**
 * Headers that never go to a workflow: login, session, secrets, signatures and the proxy's
 * information about the sender. The declaration rejects them, and the server filters them as well —
 * a configuration that got into the database past the schema does not open them.
 */
const NIE_WEITERGEREICHT_EXAKT = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'forwarded',
  'x-real-ip',
  'host',
]);
const NIE_WEITERGEREICHT_MUSTER =
  /(?:auth(?!or)|secret|token|signature|password|passwd|credential|session|cookie|api-?key|access-?key|^x-forwarded-)/i;

/** May this header be passed on to a workflow? (case-insensitive) */
export function isForwardableWebhookHeader(name: string): boolean {
  const n = name.toLowerCase();
  return !NIE_WEITERGEREICHT_EXAKT.has(n) && !NIE_WEITERGEREICHT_MUSTER.test(n);
}

/** Placeholders of the signature base. */
export const WEBHOOK_PAYLOAD_BODY = '{body}';
export const WEBHOOK_PAYLOAD_TIMESTAMP = '{timestamp}';

/** Timestamp tolerance when none is given (Stripe and Slack: five minutes). */
export const WEBHOOK_DEFAULT_TOLERANCE_SECONDS = 300;

export const webhookSignatureMethodSchema = z.enum(['hmac_sha256', 'token']);
export type WebhookSignatureMethod = z.infer<typeof webhookSignatureMethodSchema>;

export const webhookSignatureSchema = z
  .object({
    /** `hmac_sha256`: HMAC over the signature base. `token`: the header carries the secret itself. */
    method: webhookSignatureMethodSchema,
    /** Header with the signature (or the token), e.g. `X-Hub-Signature-256`. */
    header: headerNameSchema,
    /** The secret — only as a reference `${secret:<provider>:<key>}`, never as plain text. */
    secretRef: z
      .string()
      .max(200)
      .regex(WEBHOOK_SECRET_REF, 'secretRef: only a ${secret:<provider>:<key>} reference'),
    /** Encoding of the digest (HMAC only). Default `hex`. */
    encoding: z.enum(['hex', 'base64']).optional(),
    /** Fixed text before the value, e.g. `sha256=` (GitHub) or `v0=` (Slack). */
    prefix: z
      .string()
      .min(1)
      .max(32)
      .regex(/^[\x21-\x7e]+$/, 'prefix: printable characters without spaces')
      .optional(),
    /**
     * What is signed (HMAC only): a template with `{body}` (exactly once, the raw bytes) and at most
     * one `{timestamp}`. Default `{body}`. Slack: `v0:{timestamp}:{body}`, Stripe:
     * `{timestamp}.{body}`.
     */
    signedPayload: z.string().min(1).max(100).optional(),
    /** Header with the timestamp in Unix seconds (Slack: `X-Slack-Request-Timestamp`). */
    timestampHeader: headerNameSchema.optional(),
    /**
     * The signature header is a comma-separated list of `key=value` (Stripe: `t=…,v1=…`):
     * `signature` names the key of the signature (it may occur several times, one is enough),
     * `timestamp` that of the timestamp.
     */
    fields: z
      .object({
        signature: z
          .string()
          .min(1)
          .max(20)
          .regex(/^[A-Za-z0-9_-]+$/),
        timestamp: z
          .string()
          .min(1)
          .max(20)
          .regex(/^[A-Za-z0-9_-]+$/)
          .optional(),
      })
      .optional(),
    /** Maximum deviation of the timestamp from server time, in seconds. Default 300. */
    toleranceSeconds: z.number().int().min(1).max(3600).optional(),
  })
  .superRefine((s, ctx) => {
    const issue = (message: string, path: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] });
    const tsSource = s.timestampHeader !== undefined || s.fields?.timestamp !== undefined;
    if (s.timestampHeader !== undefined && s.fields?.timestamp !== undefined) {
      issue('timestamp: either timestampHeader or fields.timestamp, not both', 'timestampHeader');
    }
    if (s.method === 'token') {
      for (const k of [
        'encoding',
        'signedPayload',
        'timestampHeader',
        'fields',
        'toleranceSeconds',
      ] as const) {
        if (s[k] !== undefined) issue(`${k}: not used by method "token"`, k);
      }
      return;
    }
    const payload = s.signedPayload ?? WEBHOOK_PAYLOAD_BODY;
    // What is not signed protects nothing: the body must appear in it exactly once.
    if (payload.split(WEBHOOK_PAYLOAD_BODY).length !== 2) {
      issue('signedPayload: must contain {body} exactly once', 'signedPayload');
    }
    const tsCount = payload.split(WEBHOOK_PAYLOAD_TIMESTAMP).length - 1;
    if (tsCount > 1) issue('signedPayload: {timestamp} at most once', 'signedPayload');
    const rest = payload
      .split(WEBHOOK_PAYLOAD_BODY)
      .join('')
      .split(WEBHOOK_PAYLOAD_TIMESTAMP)
      .join('');
    if (/[{}]/.test(rest)) {
      issue('signedPayload: only the placeholders {body} and {timestamp}', 'signedPayload');
    }
    // A timestamp that is not signed along with it does not protect against replay — an
    // attacker simply sets it anew. That is why the two belong together.
    if (tsCount === 1 && !tsSource) {
      issue(
        'signedPayload: {timestamp} needs timestampHeader or fields.timestamp',
        'signedPayload'
      );
    }
    if (tsSource && tsCount === 0) {
      issue(
        'signedPayload: a declared timestamp must be part of the signed payload',
        'signedPayload'
      );
    }
    if (s.toleranceSeconds !== undefined && !tsSource) {
      issue('toleranceSeconds: only with a timestamp', 'toleranceSeconds');
    }
  });
export type WebhookSignature = z.infer<typeof webhookSignatureSchema>;

/**
 * Confirmation handshake: a request that meets the condition gets the challenge back — no run, no
 * event to workflows. Two forms, both without code per provider:
 * - `body`: JSON body with `whenField` = `whenEquals` (Slack: `type` = `url_verification`), the
 *   challenge is in `challengeField`.
 * - `query`: the challenge is in the query parameter `param` (Microsoft Graph: `validationToken`).
 */
export const webhookHandshakeSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('body'),
    whenField: handshakeFieldSchema,
    whenEquals: z.string().min(1).max(100),
    challengeField: handshakeFieldSchema,
    respond: z.enum(['text', 'json']),
  }),
  z.object({
    source: z.literal('query'),
    param: handshakeFieldSchema,
    respond: z.enum(['text', 'json']),
  }),
]);
export type WebhookHandshake = z.infer<typeof webhookHandshakeSchema>;

export const actionWebhookSchema = z.object({
  signature: webhookSignatureSchema.optional(),
  handshake: webhookHandshakeSchema.optional(),
  forwardHeaders: z
    .array(
      headerNameSchema.refine(isForwardableWebhookHeader, {
        message: 'forwardHeaders: credentials, secrets and signatures are never forwarded',
      })
    )
    .max(10)
    .optional(),
});
export type ActionWebhook = z.infer<typeof actionWebhookSchema>;

/** Longest challenge a handshake returns — anything longer is not a handshake but abuse. */
export const WEBHOOK_CHALLENGE_MAX = 512;

/** JSON with sorted keys — JSONB reorders keys, a text comparison would see changes where there are none. */
function stabil(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stabil);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, stabil((v as Record<string, unknown>)[k])])
    );
  }
  return v;
}

/** Are two (stored) webhook declarations equal — regardless of the order of the keys? */
export function gleicheWebhookDeklaration(a: unknown, b: unknown): boolean {
  return JSON.stringify(stabil(a ?? null)) === JSON.stringify(stabil(b ?? null));
}

/**
 * A config without `webhook: null` (ADR 0441, final round): `null` means “no declaration”, like a
 * missing key. It is not stored, exported or read — otherwise importing one's own export would fail
 * with “Expected object, received null”.
 */
export function ohneLeereWebhookDeklaration<T extends Record<string, unknown>>(config: T): T {
  if (config['webhook'] !== null) return config;
  const rest: Record<string, unknown> = { ...config };
  delete rest['webhook'];
  return rest as T;
}
