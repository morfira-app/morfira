/**
 * **Paths in which the secret itself sits** (ADR 0184).
 *
 * Two backend addresses carry their proof in the path, because the caller cannot or should not send a
 * header:
 *
 * - `POST /api/hooks/<token>` — the inbound webhook (ADR 0014). The token IS the permission; since
 *   ADR 0179 only its hash is stored.
 * - `GET /api/resources/<appId>/by-name/<ablagename>` — the capability address of a resource
 *   (audit S-03): an `<img src>` sends no header, the unguessable storage name is the key.
 *
 * Neither belongs in any log line or error buffer. A 500 in the webhook run, however, wrote the raw
 * path there (`error-handler.ts`) — and with it exactly the secret that ADR 0179 had taken out of the
 * database, into stdout, into `diagnostic_error` and into every backup.
 *
 * Masking is done **to the route pattern** (`/api/hooks/:token`), not to asterisks or the last
 * characters: that way the line coincides with those the request log writes as a pattern anyway, and
 * the last characters would help nobody — the token is readable nowhere anymore, so there is nothing to
 * compare them with (ADR 0179 declined to store them for the same reason).
 *
 * A new address with a secret in the path belongs **here** in the list — one place for the server
 * logger, the error buffer and the browser's redaction.
 */

/** A path segment: everything up to the next separator of an address or of a surrounding text. */
const SEGMENT = String.raw`[^/?#\s"'<>]+`;

const GEHEIME_PFADE: ReadonlyArray<{ muster: RegExp; ersatz: string }> = [
  { muster: new RegExp(String.raw`(/api/hooks/)${SEGMENT}`, 'g'), ersatz: '$1:token' },
  {
    muster: new RegExp(String.raw`(/api/resources/${SEGMENT}/by-name/)${SEGMENT}`, 'g'),
    ersatz: '$1:storedName',
  },
];

/**
 * Replaces, in a path — or in free text that contains addresses — every secret segment with the name
 * of its route parameter. Everything else stays readable unchanged.
 */
export function maskSecretPaths(text: string): string {
  let out = text;
  for (const { muster, ersatz } of GEHEIME_PFADE) out = out.replace(muster, ersatz);
  return out;
}
