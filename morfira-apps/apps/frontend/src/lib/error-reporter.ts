import { api } from './api-client.js';
import { useAuthStore } from '../stores/auth-store.js';
import { useDiagnosticsStore } from '../stores/diagnostics-store.js';

/**
 * Report client errors to the server (ADR 0144, decision E2).
 *
 * Until then an error stayed in the browser: not in the server log, not in a table,
 * not visible to the assistant. An admin could only
 * reconstruct a reported error.
 *
 * Four precautions, because this path runs in the error case — that is, precisely when something
 * is broken anyway:
 *
 *  - **Logged in only.** Without a session there is no recipient, and a 401 would trigger a logout
 *    — the worst of all reactions in the middle of an error.
 *  - **Throttled.** An error loop in the browser must not become a report loop; the
 *    server additionally throttles per user.
 *  - **Casual.** `void` + `catch`: the report must neither block nor throw anything.
 *  - **No feedback.** If the report itself fails, it creates **no** new error
 *    entry; otherwise the reporter would report its own failure and start over.
 */

const MAX_JE_FENSTER = 10;
const FENSTER_MS = 60_000;

let fenster = 0;
let anzahl = 0;
let laeuft = false;

/** Kept pure: the throttle is the place where a loop ends — it must be tested. */
export function darfMelden(jetzt: number): boolean {
  const aktuell = Math.floor(jetzt / FENSTER_MS);
  if (aktuell !== fenster) {
    fenster = aktuell;
    anzahl = 0;
  }
  if (anzahl >= MAX_JE_FENSTER) return false;
  anzahl += 1;
  return true;
}

/** For tests only: reset the throttle. */
export function resetMeldeDrossel(): void {
  fenster = 0;
  anzahl = 0;
  laeuft = false;
}

export interface ClientFehlerMeldung {
  message: string;
  stackHead?: string;
}

export function meldeClientFehler(meldung: ClientFehlerMeldung): void {
  if (laeuft) return;
  if (!useAuthStore.getState().token) return;
  if (!darfMelden(Date.now())) return;

  laeuft = true;
  void api
    .post('/api/client-errors', {
      message: meldung.message,
      ...(meldung.stackHead ? { stackHead: meldung.stackHead } : {}),
      route: window.location.pathname,
      requestId: useDiagnosticsStore.getState().lastRequestId,
    })
    .catch(() => undefined)
    .finally(() => {
      laeuft = false;
    });
}
