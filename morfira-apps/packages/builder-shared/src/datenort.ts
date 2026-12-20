/**
 * Where an AI connection sends its data — `local` (in-house) or `external` (leaves the house).
 * Apps ADR 0186.
 *
 * The **default** follows from the address that the driver actually talks to; the admin can
 * override it on the connection. Shared, because the server (measure mode in `llm-client.ts`)
 * and the administration (form shows the default live while the address is being typed) need the
 * same rule.
 *
 * Deliberately only from the **text** of the address, without name resolution: a DNS lookup at
 * runtime would not be reproducible and in doubt wrong (an internal name can point outward
 * tomorrow). In doubt `external` applies — the classification under which checking and later
 * protection happen. A company server with a public name (`llm.firma.de`) therefore becomes
 * `external` until the admin sets it to local.
 */

export const DATA_LOCATIONS = ['local', 'external'] as const;
export type DataLocation = (typeof DATA_LOCATIONS)[number];

export function isDataLocation(value: unknown): value is DataLocation {
  return value === 'local' || value === 'external';
}

function ipv4Lokal(host: string): boolean | null {
  const m = /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/.exec(host);
  // A browser reads leading zeros as octal (`010.0.0.1` = 8.0.0.1) — then no default `local`.
  if (!m || m.slice(1).some((o) => o.length > 1 && o.startsWith('0'))) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 127 || // Loopback
    a === 10 || // RFC 1918
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) // link-local
  );
}

/** IPv6 without brackets, lowercase. Unusual notations fall back to `external`. */
function ipv6Lokal(host: string): boolean {
  if (host === '::1') return true;
  // IPv4-mapped, as dotted form or as a URL parser writes it (`::ffff:a00:1`).
  const punkt = /^::ffff:([0-9.]+)$/.exec(host);
  if (punkt) return ipv4Lokal(punkt[1] as string) === true;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (mapped) {
    const hi = parseInt(mapped[1] as string, 16);
    const lo = parseInt(mapped[2] as string, 16);
    return ipv4Lokal(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`) === true;
  }
  const erste = parseInt(host.split(':')[0] || '0', 16);
  return (
    (erste & 0xfe00) === 0xfc00 || // fc00::/7 (Unique Local)
    (erste & 0xffc0) === 0xfe80 // fe80::/10 (link-local)
  );
}

/**
 * The host name of an address, lowercase — without scheme, credentials, port and path; for IPv6
 * without brackets (`[::1]` ⇒ `::1`). By hand rather than via `URL`: the package runs without DOM
 * types, and only the name counts here. `null` if none can be read.
 */
function hostOf(adresse: string): string | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(adresse.trim());
  if (!m) return null;
  const autoritaet = (m[1] as string).slice((m[1] as string).lastIndexOf('@') + 1).toLowerCase();
  if (autoritaet.startsWith('[')) {
    const zu = autoritaet.indexOf(']');
    return zu > 1 ? autoritaet.slice(1, zu) : null;
  }
  const host = autoritaet.replace(/:[0-9]*$/, '');
  return host === '' ? null : host;
}

/**
 * The default from the address: loopback, private networks (RFC 1918, `fc00::/7`, link-local) and
 * service names without a dot (`core-backend`, `ollama` — the neighbors in the bundle) ⇒ `local`;
 * everything else, a missing or unreadable address included, ⇒ `external`.
 *
 * `usesBaseUrl: false` means: the driver talks to a fixed endpoint of its provider (Anthropic)
 * and does not read the address at all — an entered `http://localhost` must then not turn it into
 * `local`.
 */
export function defaultDataLocation(
  baseUrl: string | null | undefined,
  usesBaseUrl = true
): DataLocation {
  if (!usesBaseUrl || !baseUrl) return 'external';
  const host = hostOf(baseUrl);
  if (host === null) return 'external';
  if (host.includes(':')) return ipv6Lokal(host.split('%')[0] as string) ? 'local' : 'external';
  if (host === 'localhost' || host.endsWith('.localhost')) return 'local';
  const v4 = ipv4Lokal(host);
  if (v4 !== null) return v4 ? 'local' : 'external';
  // A service name of the bundle is a single DNS label that begins with a letter. Only
  // digits (`134744072`) or `0x…` are read by a browser as an IPv4 number — those stay external.
  if (/^[a-z][a-z0-9-]*$/.test(host)) return 'local';
  return 'external';
}

/**
 * What happens with personal-data patterns before a call goes to an **external** connection
 * (ADR 0255). A local connection does not leave the house;
 * `off` always applies to it, whatever is set on it.
 *
 * - `pseudonymize` — values are replaced by placeholders (`⟦EMAIL_1⟧`), the response is translated
 *   back. The provider never sees the values, extraction and tools keep working.
 * - `redact` — values are blacked out (`[REDACTED:email]`), without translating back.
 * - `block` — a call with a detected value does not go out at all.
 * - `measure` — only count, change nothing (the measure mode from phase 1).
 * - `off` — neither check nor count.
 */
export const PII_ACTIONS = ['pseudonymize', 'redact', 'block', 'measure', 'off'] as const;
export type PiiAction = (typeof PII_ACTIONS)[number];

export function isPiiAction(value: unknown): value is PiiAction {
  return typeof value === 'string' && (PII_ACTIONS as readonly string[]).includes(value);
}

/** The default without a setting: pseudonymize externally, nothing locally (E1, E7). */
export function defaultPiiAction(location: DataLocation): PiiAction {
  return location === 'external' ? 'pseudonymize' : 'off';
}

/** The effective action: always `off` locally, externally the admin's setting or the default. */
export function effectivePiiAction(location: DataLocation, festgelegt: unknown): PiiAction {
  if (location === 'local') return 'off';
  return isPiiAction(festgelegt) ? festgelegt : defaultPiiAction(location);
}

/**
 * What happens with **images and PDFs** that are to go to an external connection. A text filter
 * cannot read a scan — a call with a file therefore does not go to a provider outside the house
 * out of the box, but fails with a message. Can be explicitly enabled per connection.
 *
 * - `block` — **default external**: a call with an image or PDF does not go out.
 * - `allow` — files go out unchanged (counted).
 *
 * Independent of `piiAction`: even a connection without text protection sends no scan unless
 * somebody explicitly allows it. Locally always `allow`.
 */
export const FILE_ACTIONS = ['block', 'allow'] as const;
export type FileAction = (typeof FILE_ACTIONS)[number];

export function isFileAction(value: unknown): value is FileAction {
  return value === 'block' || value === 'allow';
}

/** The effective rule: always `allow` locally, externally the admin's setting or `block`. */
export function effectiveFileAction(location: DataLocation, festgelegt: unknown): FileAction {
  if (location === 'local') return 'allow';
  return isFileAction(festgelegt) ? festgelegt : 'block';
}
