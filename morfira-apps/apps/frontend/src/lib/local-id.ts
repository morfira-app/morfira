/**
 * Unique id for **client-local** purposes — flow nodes, edges, list keys.
 *
 * Why not `crypto.randomUUID()` directly: the function exists only in a **secure context**
 * (HTTPS or `localhost`). That is exactly what the flow editor failed on at 2026-08-12: on the
 * development machine everything worked, on the LAN at `http://192.0.2.10:8081` every addition
 * of a step threw `crypto.randomUUID is not a function` — actions and workflows could not be
 * edited there. For an **on-prem product that is exactly the normal case**: an instance on the internal network,
 * reachable by IP, without a certificate.
 *
 * The order is deliberate: first the standard, where it exists; then `getRandomValues` (available even without a
 * secure context) in correct UUIDv4 form; finally a counter fallback, so that the
 * UI does not stall even in an environment without Web Crypto.
 *
 * **Not for security purposes.** These ids never end up in tokens, keys or storage names —
 * there the server side (`node:crypto`) still applies, where true randomness is guaranteed. Whoever
 * needs an unguessable id here is in the wrong place.
 */

let counter = 0;

export function localId(): string {
  const c = globalThis.crypto as Crypto | undefined;

  // 1. Standard path — available in HTTPS and on localhost.
  if (typeof c?.randomUUID === 'function') return c.randomUUID();

  // 2. `getRandomValues` is **not** tied to a secure context: build a real
  //    UUIDv4 from it (version and variant bits set), so that the form stays the same.
  if (typeof c?.getRandomValues === 'function') {
    const bytes = c.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40; // version 4
    bytes[8] = (bytes[8]! & 0x3f) | 0x80; // variant 10xx
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  // 3. Last fallback: unique within this page, a node key needs nothing more.
  //    No `Math.random()` in the prefix — the counter alone guarantees the uniqueness
  //    that matters here.
  counter += 1;
  return `local-${Date.now().toString(36)}-${counter.toString(36)}`;
}
