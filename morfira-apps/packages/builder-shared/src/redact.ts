/**
 * **Redaction** of free text before it leaves the product (ADR 0061, ADR 0144).
 *
 * It lived in the frontend and the server needed it a second time: the error buffer takes in
 * messages from **both** worlds, and a redaction that exists twice becomes two different things after
 * the first update. Here it exists once — shared like the linters (ADR 0087).
 *
 * Heuristic, not proof: the hard promise of the bundles is the **allowlist** (only named fields
 * are taken over); this is the second layer for text that gets through anyway.
 */

import { maskSecretPaths } from './geheime-pfade.js';

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IBAN_RE = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}\b/g;
const IPV4_RE = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
const CARD_RE = /\b\d{13,19}\b/g;
/** `Bearer <jwt>` and bare JWTs (`eyJ…`) — a token must never survive into a copyable bundle. */
const TOKEN_RE = /(?:Bearer\s+)?eyJ[A-Za-z0-9._-]{10,}/g;
/** Spaced or `+`-prefixed phone numbers. Conservative: dash-only runs and UUIDs are left alone. */
const PHONE_RE = /(?<![\w-])\+?\d[\d ]{5,}\d(?![\w-])/g;
/**
 * Credentials in a connection address (`postgresql://nutzer:passwort@host/db`). A tool
 * that was started with such an address quotes it in its error message — that is how the
 * database password ended up in the backup log (ADR 0174). The user name stays, the password does not.
 */
const URL_CREDENTIALS_RE = /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]+):[^\s@/]+@/gi;

/**
 * Redact PII-ish substrings from free text before it can be copied/sent. Heuristic (advisory,
 * like the Core content guardrail): the hard guarantee for the user bundle is the allowlist,
 * this is the second layer for stray free text.
 */
export function redact(text: string): string {
  // First the secret paths (ADR 0184): a webhook token is hex and slips through every pattern
  // below — in an error message that quotes its address it would otherwise stand in plain text.
  return maskSecretPaths(text)
    .replace(URL_CREDENTIALS_RE, '$1$2:[redacted]@')
    .replace(TOKEN_RE, '[token]')
    .replace(EMAIL_RE, '[email]')
    .replace(IBAN_RE, '[iban]')
    .replace(IPV4_RE, '[ip]')
    .replace(CARD_RE, '[number]')
    .replace(PHONE_RE, ' [phone]');
}
