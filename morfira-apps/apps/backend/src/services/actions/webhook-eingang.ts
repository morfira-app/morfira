import type { IncomingHttpHeaders } from 'node:http';

import {
  actionWebhookSchema,
  isForwardableWebhookHeader,
  WEBHOOK_SECRET_REF,
  type ActionWebhook,
} from '@morfira/zod-schemas';

import { pool } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { persistEvent } from '../events/event-log.js';
import { resolveSecret } from '../secrets/service.js';
import type { WebhookRejectReason } from './webhook-signatur.js';
import { kopfzeile } from './webhook-signatur.js';

/**
 * The path of an inbound webhook around the check (ADR 0441): read the declaration, resolve the secret,
 * prepare the body for action and workflow, log rejection and handshake.
 * The check itself is pure (`webhook-signatur.ts`); the route `routes/hooks.ts` connects both.
 */

/** The three events of a delivery in the log (`application_event`). */
export const WEBHOOK_EREIGNISSE = [
  'webhook:received',
  'webhook:rejected',
  'webhook:handshake',
] as const;

/**
 * Largest body that a workflow gets with the event `webhook:received` (bytes of the raw
 * body). The action still gets everything up to the parser's limit (1 MB); a workflow run
 * keeps its variables in memory and as a snapshot in the log — and **every** subscribed
 * workflow gets a copy. Above it, `body: null` with `bodyOmitted: 'too_large'` is set.
 */
export const WEBHOOK_EVENT_BODY_MAX = 256 * 1024;

/** Maximum number of fields of a form-encoded body (like `qs`). */
const FORM_FELDER_MAX = 1000;

/** Longest value of a forwarded header. */
const KOPFZEILE_WERT_MAX = 1000;

export type DeklarationGelesen = { ok: true; value: ActionWebhook } | { ok: false };

/**
 * Reads `config.webhook` **raw** from the stored action, not from the normalized form:
 * `normalizeActionConfig` silently discards an invalid field in legacy configs — for the
 * signature check that would mean "let through unchecked". If the key is missing, the empty
 * declaration applies (behavior before ADR 0441); if it is there and invalid, the request is rejected.
 */
export function leseWebhookDeklaration(config: unknown): DeklarationGelesen {
  const raw =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)['webhook']
      : undefined;
  if (raw === undefined || raw === null) return { ok: true, value: {} };
  const parsed = actionWebhookSchema.safeParse(raw);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}

/**
 * Resolves the signature's secret reference (app-bound). Every error — unknown provider,
 * environment variable not released, missing master key — yields `undefined`: the check
 * then rejects. The error's message does not go into the log; it could repeat the reference,
 * and the reason `secret_unavailable` is enough for the admin to look into it.
 */
export async function webhookGeheimnis(
  secretRef: string,
  appId: number
): Promise<string | undefined> {
  if (!WEBHOOK_SECRET_REF.test(secretRef)) return undefined;
  const inner = secretRef.slice('${secret:'.length, -1).trim();
  try {
    return await resolveSecret(inner, { appId });
  } catch (err) {
    logger.warn(
      { appId, code: (err as { code?: unknown }).code ?? null },
      'webhook: secret reference could not be resolved'
    );
    return undefined;
  }
}

/** Does the request have a body? (like `type-is`: Transfer-Encoding or length > 0) */
export function hatKoerper(headers: IncomingHttpHeaders): boolean {
  if (headers['transfer-encoding'] !== undefined) return true;
  const len = headers['content-length'];
  return len !== undefined && len !== '0';
}

/** A form-encoded body as a flat object (last value wins) — `null` for too many fields. */
export function formularKoerper(raw: Buffer): Record<string, string> | null {
  const params = new URLSearchParams(raw.toString('utf8'));
  const out: Record<string, string> = {};
  let n = 0;
  for (const [k, v] of params) {
    if (++n > FORM_FELDER_MAX) return null;
    // A key like `__proto__` must not bend the object.
    Object.defineProperty(out, k, {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

export interface EreignisKoerper {
  body: unknown;
  bodyBytes: number;
  bodyOmitted?: 'too_large' | 'not_parsed';
}

/**
 * What the workflow gets of the body: the parsed body (JSON or form), as long as the raw
 * body stays under `WEBHOOK_EVENT_BODY_MAX`. A body of another kind (text, XML, binary) arrives
 * unparsed — the size is still there.
 */
export function ereignisKoerper(geparst: unknown, bytes: number): EreignisKoerper {
  if (bytes > WEBHOOK_EVENT_BODY_MAX)
    return { body: null, bodyBytes: bytes, bodyOmitted: 'too_large' };
  if (geparst === undefined) {
    return bytes > 0
      ? { body: null, bodyBytes: bytes, bodyOmitted: 'not_parsed' }
      : { body: null, bodyBytes: 0 };
  }
  return { body: geparst, bodyBytes: bytes };
}

/**
 * The headers that the workflow gets: `content-type` and whatever the action names in
 * `forwardHeaders` — never a sign-in, session or signature header and never the
 * declared signature header itself, even if the configuration got past the schema.
 */
export function weitergereichteKopfzeilen(
  headers: IncomingHttpHeaders,
  decl: ActionWebhook
): Record<string, string> {
  const out: Record<string, string> = {};
  const signatur = decl.signature?.header.toLowerCase();
  const namen = ['content-type', ...(decl.forwardHeaders ?? []).map((h) => h.toLowerCase())];
  for (const name of namen) {
    if (name === signatur || !isForwardableWebhookHeader(name)) continue;
    const v = kopfzeile(headers, name);
    if (v !== undefined) out[name] = v.slice(0, KOPFZEILE_WERT_MAX);
  }
  return out;
}

/** Log of a rejected delivery — for the admin, with the reason; the sender never learns it. */
export async function protokolliereAblehnung(
  appId: number,
  actionId: number,
  reason: WebhookRejectReason
): Promise<void> {
  logger.warn({ appId, actionId, reason }, 'webhook rejected');
  // Straight into the log, not via the event bus: a rejection starts no workflow —
  // otherwise anyone who knows the address could trigger runs with wrong signatures.
  await persistEvent({ name: 'webhook:rejected', payload: { appId, actionId, reason } }).catch(
    (err: unknown) => logger.error({ err, appId, actionId }, 'webhook: rejection not logged')
  );
}

/** Log of an answered handshake — it, too, starts nothing. */
export async function protokolliereHandshake(
  appId: number,
  actionId: number,
  bodyVerified: boolean
): Promise<void> {
  logger.info({ appId, actionId }, 'webhook handshake answered');
  await persistEvent({
    name: 'webhook:handshake',
    payload: { appId, actionId, bodyVerified },
  }).catch((err: unknown) =>
    logger.error({ err, appId, actionId }, 'webhook: handshake not logged')
  );
}

export interface WebhookZustellung {
  name: (typeof WEBHOOK_EREIGNISSE)[number];
  reason: string | null;
  bodyVerified: boolean | null;
  createdAt: string;
}

/**
 * The latest deliveries to an action — accepted, rejected (with reason) or handshake — from
 * the event log. Via the index `(app_id, created_at)`.
 */
export async function letzteZustellungen(
  appId: number,
  actionId: number,
  limit = 5
): Promise<WebhookZustellung[]> {
  const res = await pool.query<{
    name: WebhookZustellung['name'];
    reason: string | null;
    bodyVerified: boolean | null;
    created_at: Date | string;
  }>(
    `SELECT name, payload->>'reason' AS reason, (payload->>'bodyVerified')::boolean AS "bodyVerified", created_at
       FROM app.application_event
      WHERE app_id = $1 AND name = ANY($2::text[]) AND payload->>'actionId' = $3
      ORDER BY created_at DESC, id DESC LIMIT $4`,
    [appId, [...WEBHOOK_EREIGNISSE], String(actionId), Math.min(Math.max(limit, 1), 20)]
  );
  return res.rows.map((r) => ({
    name: r.name,
    reason: r.reason,
    bodyVerified: r.bodyVerified,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}
