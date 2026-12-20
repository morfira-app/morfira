import dns from 'node:dns';
import net from 'node:net';

/**
 * How long a connection attempt per address may take before Node tries the next address.
 * Node's default is 250 ms; measured, the IPv4 setup to MusicBrainz occasionally took 0.5–2.2 s.
 */
export const VERSUCH_JE_ADRESSE_MS = 2500;

/**
 * Network defaults of the process (ADR 0373) — set once at startup, before the first fetch.
 *
 * The backend container has no IPv6 (like Docker's default network), but many remote ends also report
 * an IPv6 address. Node tries the addresses one after another (“Happy Eyeballs”) and gives each only
 * 250 ms; then it moves on to the next — and the IPv6 address fails immediately here. Result:
 * `ETIMEDOUT` and “fetch failed”, although the remote end was reachable.
 *
 * - **IPv4 first** (`ipv4first`): with Node's default (`verbatim`) the IPv6 address sometimes came
 *   first. Measured against MusicBrainz (2026-11-01, fresh connection setup per fetch): 2 of 8 failed.
 *   `ipv4first` only reorders — a target without IPv4 still gets its IPv6 address.
 * - **2.5 s per attempt:** even with IPv4 first, 1 of 10 still failed — the IPv4 setup took
 *   over 250 ms, and Node fell back to IPv6. With 2.5 s per attempt: 0 of 10, slowest setup 941 ms.
 *   The switch between address families is retained where IPv6 works.
 */
export function setzeNetzVorgaben(): void {
  dns.setDefaultResultOrder('ipv4first');
  net.setDefaultAutoSelectFamilyAttemptTimeout(VERSUCH_JE_ADRESSE_MS);
}
