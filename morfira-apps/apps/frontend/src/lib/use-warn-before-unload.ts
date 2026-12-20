import { useEffect } from 'react';

/**
 * Set when the session is being ended for silence (ADR 0616): the page must go, with nobody there to
 * answer the question. Never reset — the page change that follows discards this module's state.
 */
let suppressed = false;

/** From now on no handler asks before leaving; drafts are still written by their own handlers. */
export function leaveWithoutWarning(): void {
  suppressed = true;
}

/** For handlers that write a draft AND ask (notebook): write, but do not ask. */
export function unloadWarningSuppressed(): boolean {
  return suppressed;
}

/**
 * Asks the browser to confirm leaving the page (closing the tab, reloading, navigating away from
 * the app) while `active` is true. The browser shows its own text; a custom message is no longer
 * possible. Navigation inside the app is not covered — that is what the editor's own “back”
 * question is for.
 */
export function useWarnBeforeUnload(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => {
      if (suppressed) return;
      e.preventDefault();
      // Older browsers need returnValue set as well.
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}
