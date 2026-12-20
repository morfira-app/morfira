import type { SwZustand } from '../../lib/service-worker.js';
import type { ProbeErgebnis } from './probe.js';

/**
 * Pure building blocks of the page "Dieses Gerät einrichten" (Set up this device) (ADR 0585):
 * which device, whether it trusts the instance, and the fingerprint of the root.
 */

export type System = 'android' | 'ios' | 'windows' | 'macos' | 'linux' | 'unbekannt';
export const SYSTEME: readonly Exclude<System, 'unbekannt'>[] = [
  'android',
  'ios',
  'windows',
  'macos',
  'linux',
];

/** The system from the user agent. iPadOS reports itself as a Mac but gives itself away by touch. */
export function systemAus(ua: string, touchPunkte = 0): System {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  if (/Macintosh/.test(ua) && touchPunkte > 1) return 'ios';
  if (/Windows/.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/.test(ua)) return 'macos';
  if (/Linux|X11|CrOS/.test(ua)) return 'linux';
  return 'unbekannt';
}

/**
 * Firefox has a certificate store of its own. Firefox on iOS (`FxiOS`) is WebKit and uses the
 * system's, so it does not count.
 */
export function istFirefox(ua: string): boolean {
  return /Firefox\//.test(ua);
}

export type Vertrauen =
  /** The service worker runs: the browser loaded its script over a trusted connection. */
  | 'vertraut'
  /**
   * Firefox starts the service worker even after the warning was clicked away (seen on an Android
   * device, 2026-12-04). There it proves nothing; the person has to heed the warning themselves.
   */
  | 'firefoxUngewiss'
  /**
   * The probe via the check port has failed (ADR 0587): probably no trust, more rarely a blocked
   * port. Both look the same to the page, so not "not trusted".
   */
  | 'nichtBestaetigt'
  /** The browser refuses the service worker for security reasons: warning clicked away. */
  | 'nichtVertraut'
  /** Without HTTPS there is nothing to install, but push, app and dictation do not work. */
  | 'ohneHttps'
  /** Public certificate: every device trusts it on its own. */
  | 'oeffentlich'
  /** Cannot be determined safely. Never report as "fine" (principle from ADR 0376). */
  | 'unbekannt';

export function bewerteVertrauen(o: {
  sichererKontext: boolean;
  eigeneCa: boolean | null;
  sw: SwZustand;
  /** `istFirefox(userAgent)`: there a running service worker does not mean "trusted". */
  firefox: boolean;
  /** The probe via the check port (ADR 0587); `ohne` if the proxy names none. */
  probe: ProbeErgebnis;
}): Vertrauen {
  if (!o.sichererKontext) return 'ohneHttps';
  if (o.eigeneCa === false) return 'oeffentlich';
  if (o.eigeneCa === null) return 'unbekannt';
  if (o.sw.art === 'fehler' && o.sw.name === 'SecurityError') return 'nichtVertraut';
  if (o.probe === 'gescheitert') return 'nichtBestaetigt';
  if (o.probe === 'bestanden') {
    // Firefox: the exception applies per port, the probe alone carries. Chrome remembers an
    // exception per name, not per port; there only the service worker carries, which it refuses
    // after a warning. Both together: trusted.
    if (o.firefox || o.sw.art === 'laeuft') return 'vertraut';
    return 'unbekannt';
  }
  // Without a check port (older proxy configuration): only the service worker, and it does not carry in Firefox.
  if (o.sw.art === 'laeuft') return o.firefox ? 'firefoxUngewiss' : 'vertraut';
  return 'unbekannt';
}

/** Hex with colons, as devices and `openssl` show it. */
export function alsAbdruck(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}

/** PEM (or already DER as Base64) to DER bytes; `null` if it is neither. */
export function derAusPem(pem: string): Uint8Array<ArrayBuffer> | null {
  const m = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(pem);
  const b64 = (m ? m[1]! : pem).replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(b64)) return null;
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * Fingerprint SHA-256 and SHA-1 of the root, computed in the browser. It arrives over the same
 * line as the file and does **not** authenticate it. The comparison counts only against the notice (ADR 0584).
 */
export async function abdruecke(
  pem: string
): Promise<{ sha256: string; sha1: string } | null> {
  const der = derAusPem(pem);
  if (!der || typeof crypto === 'undefined' || !crypto.subtle) return null;
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', der),
    crypto.subtle.digest('SHA-1', der),
  ]);
  return { sha256: alsAbdruck(a), sha1: alsAbdruck(b) };
}
