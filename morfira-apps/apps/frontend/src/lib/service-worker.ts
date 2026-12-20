/**
 * Register the service worker and **remember how it went** (ADR 0585).
 *
 * Until now an error was swallowed. Without a service worker the application keeps running, but push,
 * the installation and the self-test “Dieses Gerät einrichten” are silently lost. An error
 * of type `SecurityError` is the fingerprint of a certificate warning that was clicked away: the browser
 * loads a service worker's script only over a connection it trusts.
 */

export type SwZustand =
  | { art: 'laeuft' }
  | { art: 'fehler'; name: string; meldung: string }
  /** The browser knows no service workers, or the page is not a secure context. */
  | { art: 'ohne' }
  /** After the deadline without a result. */
  | { art: 'haengt' };

export const SW_FRIST_MS = 8_000;

let laufend: Promise<SwZustand> | null = null;

export function registriereServiceWorker(fristMs = SW_FRIST_MS): Promise<SwZustand> {
  if (laufend) return laufend;
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    typeof window === 'undefined' ||
    !window.isSecureContext
  ) {
    laufend = Promise.resolve({ art: 'ohne' });
    return laufend;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frist = new Promise<SwZustand>((resolve) => {
    timer = setTimeout(() => resolve({ art: 'haengt' }), fristMs);
  });
  const versuch = navigator.serviceWorker.register('/sw.js').then(
    (): SwZustand => ({ art: 'laeuft' }),
    (err: unknown): SwZustand => ({
      art: 'fehler',
      name: err instanceof Error ? err.name : 'Error',
      meldung: err instanceof Error ? err.message : String(err), // error-text: ok (technical diagnostics of the service-worker registration)
    })
  );
  laufend = Promise.race([versuch, frist]).finally(() => clearTimeout(timer));
  return laufend;
}

/** For tests only: forget the remembered attempt. */
export function vergissServiceWorker(): void {
  laufend = null;
}

/**
 * `navigator.serviceWorker.ready` with a deadline. Without a running service worker `ready` never
 * completes, and a button waiting for it would hang without a message (G2).
 */
export function swBereit(fristMs = SW_FRIST_MS): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('KEIN_SERVICE_WORKER')), fristMs);
    }),
  ]).finally(() => clearTimeout(timer));
}
