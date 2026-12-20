import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import { config } from '../../config.js';

/**
 * SSRF protection for the `http_request` step: target URLs must be http(s) and must not point to
 * private/reserved address ranges — the URL can be influenced via tokens (and thus e.g. via
 * unauthenticated webhook `vars`). Hostnames are resolved via DNS and all
 * addresses are checked. The residual risk of DNS rebinding (TOCTOU between lookup and fetch) is deliberately
 * left open — real IP pinning would need an undici dispatcher of its own.
 *
 * Deployments that need internal targets (intranet APIs) set `HTTP_STEP_ALLOW_PRIVATE=true`.
 */

function isPrivateV4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 0 || a === 10 || a === 127) return true; // "this network", private, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local (Cloud-Metadaten-Endpunkte)
  if (a === 172 && b >= 16 && b <= 31) return true; // private 172.16.0.0/12
  if (a === 192 && b === 168) return true; // private 192.168.0.0/16
  if (a >= 224) return true; // multicast/reserved/broadcast
  return false;
}

/**
 * IPv6 address → 16 bytes, or `null` if it cannot be read (callers treat that as
 * "private", fail closed). **Why a parser of our own instead of a regex over the text** (ADR 0168):
 * the same address has many spellings. `new URL('http://[::ffff:127.0.0.1]/').hostname`
 * returns `[::ffff:7f00:1]` — the hex form — and the old check recognized an embedded IPv4
 * only in dotted form. Loopback thus counted as public. Only at byte level are all spellings
 * equal; a zone specifier (`%eth0`) is not part of the address and is dropped.
 */
function parseIpv6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf('%');
  if (zone !== -1) s = s.slice(0, zone);
  // Translate a dotted IPv4 at the end (`::ffff:1.2.3.4`) into the two hex groups.
  const dotted = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (dotted) {
    const o = dotted.slice(1).map(Number);
    if (o.some((n) => n > 255)) return null;
    const hi = ((o[0] ?? 0) << 8) | (o[1] ?? 0);
    const lo = ((o[2] ?? 0) << 8) | (o[3] ?? 0);
    s = `${s.slice(0, dotted.index)}${hi.toString(16)}:${lo.toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = parseInt(g, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  return bytes;
}

/**
 * The IPv4 addresses that are **embedded** in an IPv6 address — across every
 * translation range that a stack (or a NAT64/6to4 gateway in the operator's network) maps to an
 * IPv4. Each of them must pass the same check as the IPv4 itself, otherwise the
 * translation range is a back door into the protected network (ADR 0168).
 */
function embeddedIpv4(b: number[]): string[] {
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (at: number, invert = false) =>
    [0, 1, 2, 3].map((i) => ((b[at + i] ?? 0) ^ (invert ? 0xff : 0)).toString()).join('.');
  const found: string[] = [];
  // ::ffff:0:0/96 — IPv4-mapped (written dotted **and** hex)
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) found.push(v4(12));
  // ::ffff:0:0:0/96 — SIIT-translated (RFC 2765)
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && zero(10, 12)) found.push(v4(12));
  // ::/96 — IPv4-compatible (deprecated, but still parseable)
  if (zero(0, 12)) found.push(v4(12));
  // 64:ff9b::/96 — NAT64 Well-Known Prefix (RFC 6052)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) {
    found.push(v4(12));
  }
  // 2002::/16 — 6to4, IPv4 in den Bytes 2–5
  if (b[0] === 0x20 && b[1] === 0x02) found.push(v4(2));
  // 2001::/32 — Teredo: server IPv4 in bytes 4–7, client IPv4 inverted in the last 4
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) {
    found.push(v4(4), v4(12, true));
  }
  return found;
}

function isPrivateV6(ip: string): boolean {
  const b = parseIpv6(ip);
  if (!b) return true; // not readable → fail closed
  if (b.every((x) => x === 0)) return true; // :: unspecified
  if (b.slice(0, 15).every((x) => x === 0) && b[15] === 1) return true; // ::1 loopback
  if (embeddedIpv4(b).some(isPrivateV4)) return true;
  const [b0 = 0, b1 = 0] = b;
  // 64:ff9b:1::/48 — NAT64 for local use (RFC 8215); the IPv4 sits there at a free position.
  if (b0 === 0x00 && b1 === 0x64 && b[2] === 0xff && b[3] === 0x9b && b[4] === 0 && b[5] === 1) {
    return true;
  }
  if ((b0 & 0xfe) === 0xfc) return true; // ULA fc00::/7
  if (b0 === 0xfe && (b1 & 0xc0) === 0x80) return true; // link-local fe80::/10
  if (b0 === 0xfe && (b1 & 0xc0) === 0xc0) return true; // site-local fec0::/10 (veraltet)
  if (b0 === 0xff) return true; // multicast ff00::/8
  return false;
}

/** True when the address is private/reserved. Unparseable input counts as private (fail closed). */
export function isPrivateIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isPrivateV4(ip);
  if (kind === 6) return isPrivateV6(ip);
  return true;
}

function isLinkLocalV4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  return (p[0] ?? 0) === 169 && (p[1] ?? 0) === 254;
}

/**
 * Link-local / cloud-metadata range (169.254.0.0/16, fe80::/10) — never a legitimate plugin host.
 * The IPv4 range also counts when **embedded** in an IPv6 address (mapped, NAT64, 6to4 …; ADR 0168).
 */
export function isLinkLocalIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isLinkLocalV4(ip);
  if (kind === 6) {
    const b = parseIpv6(ip);
    if (!b) return true; // not readable → fail closed
    if (b[0] === 0xfe && ((b[1] ?? 0) & 0xc0) === 0x80) return true;
    return embeddedIpv4(b).some(isLinkLocalV4);
  }
  return false;
}

interface GuardOptions {
  /** Skip the DNS lookup (dry runs stay offline); literal-IP and protocol checks always apply. */
  resolveDns?: boolean;
  /**
   * F2 — per-connector SSRF allowlist: hosts (hostname or literal IP) the caller explicitly permits
   * even inside a private/reserved range. Only passed from connector-based call sites, where the host
   * comes from the admin-set `baseUrl` (not from user-influenced tokens). Scoped alternative to the
   * global `HTTP_STEP_ALLOW_PRIVATE` switch.
   */
  allowHosts?: string[] | undefined;
}

/** Pure: is `host` on the (normalised) allowlist? Empty/undefined list → never. */
export function hostAllowed(host: string, allowHosts: string[] | undefined): boolean {
  if (!allowHosts || allowHosts.length === 0) return false;
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  return allowHosts.some((a) => a.trim().toLowerCase() === h);
}

/**
 * Guard for out-of-process plugin URLs (`remote_call`, AL6). Unlike `assertPublicHttpUrl` it does
 * **not** block all private ranges — plugin services deliberately run in the operator's internal network
 * (Docker/intranet), and the actual allowlist is the **capability** `net:plugin:<host>` (confirmed by the
 * operator at activation). But it **always** blocks non-http(s) schemes and the
 * link-local/metadata range (169.254/fe80) — the classic SSRF target range.
 */
export async function assertPluginUrl(
  rawUrl: string,
  { resolveDns = true }: GuardOptions = {}
): Promise<void> {
  if (!/^https?:\/\//i.test(rawUrl)) {
    throw new Error('remote_call: only http(s) plugin URLs are allowed');
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('remote_call: invalid plugin URL');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) !== 0) {
    if (isLinkLocalIp(host)) {
      throw new Error('remote_call: plugin host is not allowed (link-local/metadata range)');
    }
    return;
  }
  if (!resolveDns) return;
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`remote_call: cannot resolve plugin host ${host}`);
  }
  if (addresses.some((a) => isLinkLocalIp(a.address))) {
    throw new Error('remote_call: plugin host is not allowed (link-local/metadata range)');
  }
}

/** Throws when the URL is not http(s) or targets a private/reserved address. */
export async function assertPublicHttpUrl(
  rawUrl: string,
  { resolveDns = true, allowHosts }: GuardOptions = {}
): Promise<void> {
  if (!/^https?:\/\//i.test(rawUrl)) {
    throw new Error('http_request: only http(s) URLs are allowed');
  }
  // Explicit deployment opt-in for intranet targets — protocol check above still applies.
  if (process.env['HTTP_STEP_ALLOW_PRIVATE'] === 'true') return;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('http_request: invalid URL');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  // F2: operator-allowlisted host for this connector — deliberate, scoped opt-in (host is admin-set
  // via the connector baseUrl). Bypasses the private-range block for this exact host only.
  if (hostAllowed(host, allowHosts)) return;
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('http_request: target host is not allowed (private range)');
  }
  if (isIP(host) !== 0) {
    if (isPrivateIp(host)) {
      throw new Error('http_request: target host is not allowed (private range)');
    }
    return;
  }
  if (!resolveDns) return;
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    // Behind a mandatory proxy often only the proxy resolves public names (spike V5). Then the
    // request goes through it, and it controls the egress (ADR 0516, F3). What can be resolved locally
    // is still checked; literals and `localhost` are already decided above.
    if (outboundProxyActive()) return;
    throw new Error(`http_request: cannot resolve host ${host}`);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error('http_request: target host is not allowed (private range)');
  }
}

/** Whether an outbound proxy is in effect (`config.outboundProxy`) — as a function, so that tests can set it. */
let proxyAktiv = config.outboundProxy;
export function outboundProxyActive(): boolean {
  return proxyAktiv;
}
/** For tests only. */
export function setOutboundProxyActiveForTests(wert: boolean): void {
  proxyAktiv = wert;
}
