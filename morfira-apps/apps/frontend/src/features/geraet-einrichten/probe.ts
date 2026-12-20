/**
 * The **trust probe** via the check port (ADR 0587).
 *
 * The HTTPS proxy answers a single, empty address on a second port, with a certificate of the same
 * own CA. Firefox remembers a warning clicked away per address **and port**: the query succeeds
 * only if the device really trusts the root. A browser never shows a warning on a query, it lets
 * it fail.
 *
 * Which port that is, the proxy names under `/morfira-pruefport` (outside it can be a different
 * one than in the container). Without this rule the SPA answers with its start page, which is not
 * a number: then there is no probe (`ohne`), and the self-test falls back to the service worker.
 */

export const PRUEFPORT_PFAD = '/morfira-pruefport';
export const PRUEFUNG_PFAD = '/morfira-pruefung';
/** A blocked port may not answer at all; the page should not wait longer than this. */
export const PROBE_FRIST_MS = 5_000;

export type ProbeErgebnis = 'bestanden' | 'gescheitert' | 'ohne';

/** Pure: the number from `/morfira-pruefport`, or `null`. */
export function leseNummer(text: string, inhaltstyp: string): number | null {
  const t = text.trim();
  if (!inhaltstyp.startsWith('text/plain') || !/^\d{1,5}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 65_535 ? n : null;
}

/** Pure: the address of the check, on the same name as this page. */
export function pruefAdresse(hostname: string, port: number): string {
  return `https://${hostname}:${port}${PRUEFUNG_PFAD}`;
}

export async function vertrauensProbe(
  fristMs = PROBE_FRIST_MS
): Promise<{ ergebnis: ProbeErgebnis; port: number | null }> {
  let port: number | null = null;
  try {
    const r = await fetch(PRUEFPORT_PFAD, { cache: 'no-store' });
    if (r.ok) port = leseNummer(await r.text(), r.headers.get('content-type') ?? '');
  } catch {
    port = null;
  }
  if (port === null) return { ergebnis: 'ohne', port: null };

  const abbruch = new AbortController();
  const timer = setTimeout(() => abbruch.abort(), fristMs);
  try {
    const r = await fetch(pruefAdresse(window.location.hostname, port), {
      cache: 'no-store',
      mode: 'cors',
      credentials: 'omit',
      signal: abbruch.signal,
    });
    return { ergebnis: r.status === 204 ? 'bestanden' : 'gescheitert', port };
  } catch {
    // Certificate not trusted, port blocked or deadline passed: from here it all looks the same.
    return { ergebnis: 'gescheitert', port };
  } finally {
    clearTimeout(timer);
  }
}
