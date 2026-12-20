import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

import {
  WEBHOOK_CHALLENGE_MAX,
  WEBHOOK_DEFAULT_TOLERANCE_SECONDS,
  WEBHOOK_PAYLOAD_BODY,
  WEBHOOK_PAYLOAD_TIMESTAMP,
  type WebhookHandshake,
  type WebhookSignature,
} from '@morfira/zod-schemas';

/**
 * Authenticity check of an inbound webhook (ADR 0441) — pure, without database and without network.
 *
 * The check runs over the **raw bytes** of the body, never over re-serialized JSON: a
 * `JSON.stringify(req.body)` orders whitespace, escapes and numbers differently than the sender, and
 * the signature would never match (or — worse — would match a different representation). The comparison is
 * constant-time (`timingSafeEqual`); with the `token` method over the SHA-256 digests, because
 * `timingSafeEqual` requires buffers of equal length and the length would otherwise reveal how long the
 * secret is.
 *
 * The reason for a rejection (`WebhookRejectReason`) goes into the log for the admin, **never** to
 * the sender: the sender always gets the same response.
 */

export type WebhookRejectReason =
  /** `config.webhook` is present but invalid — closed when in doubt. */
  | 'declaration_invalid'
  /** The secret reference cannot be resolved (missing, not released, no master key). */
  | 'secret_unavailable'
  /** The resolved secret is shorter than `WEBHOOK_SECRET_MIN` characters. */
  | 'secret_too_short'
  /** The raw bytes of the body are not available — without them no check is possible. */
  | 'body_unavailable'
  | 'signature_missing'
  | 'signature_malformed'
  | 'signature_mismatch'
  | 'timestamp_missing'
  | 'timestamp_invalid'
  | 'timestamp_outside_tolerance'
  /** The handshake condition matched, the challenge was unusable (missing, too long, control characters). */
  | 'handshake_invalid';

export type SignaturPruefung = { ok: true } | { ok: false; reason: WebhookRejectReason };

/**
 * Shortest length of a secret. An HMAC with a key of three characters can be forged by
 * trying — better to reject and name the reason.
 */
export const WEBHOOK_SECRET_MIN = 8;

/** Maximum number of signature candidates of a header (Stripe sends two during a key rotation). */
const KANDIDATEN_MAX = 10;

/** SHA-256 yields 32 bytes — any signature of another length is not one of this method. */
const HMAC_SHA256_BYTES = 32;

/** Value of a header (case-insensitive); ones sent several times Node joins with `, `. */
export function kopfzeile(headers: IncomingHttpHeaders, name: string): string | undefined {
  const v = headers[name.toLowerCase()];
  if (Array.isArray(v)) return v.join(', ');
  return typeof v === 'string' ? v : undefined;
}

/** `t=1,v1=a,v1=b` → `{ t: ['1'], v1: ['a','b'] }`. Entries without `=` are dropped. */
export function feldListe(value: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const teil of value.split(',')) {
    const i = teil.indexOf('=');
    if (i <= 0) continue;
    const key = teil.slice(0, i).trim();
    const val = teil.slice(i + 1).trim();
    out.set(key, [...(out.get(key) ?? []), val]);
  }
  return out;
}

/** Builds the signed base from the template — the body's bytes unchanged. */
export function signierteBasis(
  vorlage: string,
  rawBody: Buffer,
  timestamp: string | undefined
): Buffer {
  const teile: Buffer[] = [];
  const [vorKoerper, nachKoerper] = vorlage.split(WEBHOOK_PAYLOAD_BODY) as [string, string];
  const text = (t: string) =>
    Buffer.from(t.split(WEBHOOK_PAYLOAD_TIMESTAMP).join(timestamp ?? ''), 'utf8');
  teile.push(text(vorKoerper), rawBody, text(nachKoerper));
  return Buffer.concat(teile);
}

/** Decodes a signature into its bytes — `undefined` if it does not have the form. */
function signaturBytes(wert: string, encoding: 'hex' | 'base64'): Buffer | undefined {
  if (encoding === 'hex') {
    return /^[0-9a-fA-F]{64}$/.test(wert) ? Buffer.from(wert, 'hex') : undefined;
  }
  // Base64 strictly: Node otherwise silently skips invalid characters.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(wert) || wert.length % 4 !== 0) return undefined;
  const bytes = Buffer.from(wert, 'base64');
  return bytes.length === HMAC_SHA256_BYTES ? bytes : undefined;
}

function abdruck(wert: string): Buffer {
  return createHash('sha256').update(wert, 'utf8').digest();
}

export interface SignaturEingabe {
  rawBody: Buffer;
  headers: IncomingHttpHeaders;
  /** The resolved secret — `undefined` if the reference yielded nothing. */
  secret: string | undefined;
  /** Serverzeit in Unix-Sekunden. */
  nowSeconds: number;
}

/** Checks a request against the signature declaration of its action. */
export function pruefeWebhookSignatur(
  decl: WebhookSignature,
  e: SignaturEingabe
): SignaturPruefung {
  if (e.secret === undefined || e.secret === '') return { ok: false, reason: 'secret_unavailable' };
  if (e.secret.length < WEBHOOK_SECRET_MIN) return { ok: false, reason: 'secret_too_short' };

  const roh = kopfzeile(e.headers, decl.header)?.trim();
  if (!roh) return { ok: false, reason: 'signature_missing' };

  if (decl.method === 'token') {
    let wert = roh;
    if (decl.prefix !== undefined) {
      if (!wert.startsWith(decl.prefix)) return { ok: false, reason: 'signature_mismatch' };
      wert = wert.slice(decl.prefix.length);
    }
    return timingSafeEqual(abdruck(wert), abdruck(e.secret))
      ? { ok: true }
      : { ok: false, reason: 'signature_mismatch' };
  }

  // ── HMAC-SHA256 ───────────────────────────────────────────────────────────────────────────
  let kandidaten: string[];
  let timestamp: string | undefined;
  if (decl.fields) {
    const felder = feldListe(roh);
    kandidaten = felder.get(decl.fields.signature) ?? [];
    if (decl.fields.timestamp !== undefined) {
      const ts = felder.get(decl.fields.timestamp) ?? [];
      if (ts.length > 1) return { ok: false, reason: 'timestamp_invalid' };
      timestamp = ts[0];
    }
    if (kandidaten.length === 0) return { ok: false, reason: 'signature_missing' };
  } else {
    kandidaten = [roh];
  }
  if (kandidaten.length > KANDIDATEN_MAX) return { ok: false, reason: 'signature_malformed' };
  if (decl.timestampHeader !== undefined)
    timestamp = kopfzeile(e.headers, decl.timestampHeader)?.trim();

  const mitZeit = decl.timestampHeader !== undefined || decl.fields?.timestamp !== undefined;
  if (mitZeit) {
    if (timestamp === undefined || timestamp === '')
      return { ok: false, reason: 'timestamp_missing' };
    if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: 'timestamp_invalid' };
  }

  const encoding = decl.encoding ?? 'hex';
  const bytes: Buffer[] = [];
  for (const k of kandidaten) {
    let wert = k;
    if (decl.prefix !== undefined) {
      if (!wert.startsWith(decl.prefix)) continue;
      wert = wert.slice(decl.prefix.length);
    }
    const b = signaturBytes(wert, encoding);
    if (b) bytes.push(b);
  }
  if (bytes.length === 0) return { ok: false, reason: 'signature_malformed' };

  const erwartet = createHmac('sha256', Buffer.from(e.secret, 'utf8'))
    .update(signierteBasis(decl.signedPayload ?? WEBHOOK_PAYLOAD_BODY, e.rawBody, timestamp))
    .digest();
  // Compare all candidates, do not stop at the first match — the runtime then depends only
  // on the number of candidates the sender itself sent.
  let treffer = false;
  for (const b of bytes) treffer = timingSafeEqual(erwartet, b) || treffer;
  if (!treffer) return { ok: false, reason: 'signature_mismatch' };

  // Only after the signature: a stale timestamp with a valid signature is the replay
  // of a genuine delivery; a stale one with a wrong signature is simply wrong.
  if (mitZeit) {
    const toleranz = decl.toleranceSeconds ?? WEBHOOK_DEFAULT_TOLERANCE_SECONDS;
    if (Math.abs(e.nowSeconds - Number(timestamp)) > toleranz) {
      return { ok: false, reason: 'timestamp_outside_tolerance' };
    }
  }
  return { ok: true };
}

// ── Handshake ──────────────────────────────────────────────────────────────────────────────

export type HandshakeErgebnis =
  /** Not a handshake request — an ordinary delivery. */
  | { kind: 'none' }
  /** The condition matches, the challenge is usable: return it, start nothing. */
  | { kind: 'answer'; respond: 'text' | 'json'; key: string; challenge: string }
  /** The condition matches, the challenge is not: reject, start nothing. */
  | { kind: 'invalid' };

/** A challenge that goes back: text without control characters, bounded. */
function taugtAlsChallenge(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= WEBHOOK_CHALLENGE_MAX &&
    ![...v].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)
  );
}

/**
 * Is this request the confirmation handshake? `body` is the parsed body (only a JSON object
 * counts), `query` the request's query.
 */
export function erkenneHandshake(
  decl: WebhookHandshake,
  body: unknown,
  query: Record<string, unknown>
): HandshakeErgebnis {
  if (decl.source === 'query') {
    if (!Object.hasOwn(query, decl.param)) return { kind: 'none' };
    const v = query[decl.param];
    return taugtAlsChallenge(v)
      ? { kind: 'answer', respond: decl.respond, key: decl.param, challenge: v }
      : { kind: 'invalid' };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { kind: 'none' };
  const obj = body as Record<string, unknown>;
  if (!Object.hasOwn(obj, decl.whenField) || obj[decl.whenField] !== decl.whenEquals) {
    return { kind: 'none' };
  }
  const v = Object.hasOwn(obj, decl.challengeField) ? obj[decl.challengeField] : undefined;
  return taugtAlsChallenge(v)
    ? { kind: 'answer', respond: decl.respond, key: decl.challengeField, challenge: v }
    : { kind: 'invalid' };
}
