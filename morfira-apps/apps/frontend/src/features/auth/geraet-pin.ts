import { GERAET_PIN_MAX, GERAET_PIN_MIN } from '@morfira/zod-schemas';

/** How long a PIN may be (ADR 0328) — the same limit as on the server. */
export const PIN_LAENGE = { min: GERAET_PIN_MIN, max: GERAET_PIN_MAX } as const;

/**
 * A key on the digit pad (or on a hardware keyboard): the new PIN, `'absenden'` for
 * Enter, `null` for everything that does not touch the PIN. Pure, so the field is testable without a browser.
 */
export function pinTaste(pin: string, taste: string): string | 'absenden' | null {
  if (/^\d$/.test(taste)) return pin.length < PIN_LAENGE.max ? pin + taste : pin;
  if (taste === 'Backspace') return pin.slice(0, -1);
  if (taste === 'Enter') return 'absenden';
  return null;
}
