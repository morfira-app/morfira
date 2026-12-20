import type { RunProgress } from './notifications-store.js';

export type ToastTon = 'laeuft' | 'ok' | 'info' | 'warnung' | 'fehler';

/**
 * Tone and display duration of a run toast — pure, so that the rule is tested.
 *
 * If the flow sent the trigger a message, **it** determines the tone: "Buch nicht gefunden" (book
 * not found) with level `error` is red, even if the run technically succeeded (page "Bücher",
 * 2026-10-30). Warning and error stay until they are clicked away — like a failed run.
 */
export function toastTon(run: RunProgress): { ton: ToastTon; bleibt: boolean } {
  if (run.status === 'running') return { ton: 'laeuft', bleibt: true };
  if (run.status === 'error') return { ton: 'fehler', bleibt: true };
  // A refusal is a hint to the user, not an error — yellow, and it stays.
  if (run.status === 'rejected') return { ton: 'warnung', bleibt: true };
  switch (run.notice?.level) {
    case 'error':
      return { ton: 'fehler', bleibt: true };
    case 'warning':
      return { ton: 'warnung', bleibt: true };
    case 'info':
      return { ton: 'info', bleibt: false };
    default:
      return { ton: 'ok', bleibt: false };
  }
}

/**
 * Does this toast stay until it is clicked away? Then the page keeps room free for it at the
 * bottom. Running and successful runs disappear by themselves — reserving room for them would
 * make the page jump on every click.
 */
export function stehtFest(run: RunProgress): boolean {
  return run.status !== 'running' && toastTon(run).bleibt;
}

/**
 * By how many px the page moves up when a standing message gets room at the bottom (`zuwachs`).
 *
 * Only if the **end** of the page was in view: that is where buttons like "Buch speichern" (save
 * book) sit, and exactly those the message covered. Whoever reads further up keeps their place —
 * a jump would be an annoyance there. `scrollHeight` is the height **with** the new room.
 */
export function nachruecken(
  bereich: { scrollTop: number; clientHeight: number; scrollHeight: number },
  zuwachs: number
): number {
  if (zuwachs <= 0) return 0;
  const endeVorher = bereich.scrollHeight - zuwachs;
  return bereich.scrollTop + bereich.clientHeight >= endeVorher - 2 ? zuwachs : 0;
}
