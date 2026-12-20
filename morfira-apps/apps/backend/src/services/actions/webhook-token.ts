import { createHash, randomBytes } from 'node:crypto';

/**
 * The secret of an inbound webhook (`POST /api/hooks/:token`, ADR 0014) — **only its hash** is
 * stored (ADR 0179, migration 152).
 *
 * Until then the token sat in plaintext in the action row (migration 012): every admin retrieval of the
 * action delivered it, and every backup carried it along — whoever got hold of a `db.dump`
 * could trigger any action with a webhook from outside. The same pattern as the MCP accesses
 * (migration 106, `mcp/client.ts`): the plaintext is issued exactly once, after that only
 * the SHA-256 hash exists; a lost token is replaced, not recovered.
 *
 * A fast hash suffices because the token itself carries 192 bits of randomness — nothing needs to be slowed
 * down against a dictionary here, unlike with a password.
 */

/** New token: 24 random bytes as hex (48 characters) — URL-safe, format as before. */
export function newWebhookToken(): string {
  return randomBytes(24).toString('hex');
}

/**
 * SHA-256 as hex — **the same** computation as migration 152 in SQL
 * (`encode(sha256(convert_to(token, 'UTF8')), 'hex')`), otherwise converted legacy tokens would no longer find their
 * action.
 */
export function hashWebhookToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
