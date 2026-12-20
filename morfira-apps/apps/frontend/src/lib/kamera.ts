/**
 * The device's camera — only via this helper (guard `secure-context-apis.test.ts`).
 *
 * `navigator.mediaDevices` exists only in a secure context (HTTPS or `localhost`). On the internal network via
 * an IP it is missing, and a direct call failed there with a `TypeError` that nobody sees.
 * Hence two things: `kameraVerfuegbar()` says beforehand whether it works — whoever scans shows no
 * button without a camera —, and `kameraOeffnen()` throws with a sentence that names the reason.
 */
export function kameraVerfuegbar(): boolean {
  return (
    typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
  );
}

/** Opens the rear camera (where available). Throws with a reason if the device or the context has none. */
export async function kameraOeffnen(): Promise<MediaStream> {
  if (!kameraVerfuegbar()) {
    throw new Error('Keine Kamera erreichbar — sie braucht HTTPS und die Erlaubnis des Browsers.');
  }
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' } },
    audio: false,
  });
}
