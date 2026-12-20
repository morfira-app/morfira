/**
 * Self-healing after an upgrade: stale chunk names ⇒ reload once.
 *
 * **The problem.** Vite gives every chunk a content hash in the file name, and `/assets/` is served as
 * `immutable` (`apps/frontend/nginx.conf`) — both right. After a
 * `scripts/upgrade.sh`, however, the files are named differently, and the old ones are gone. A browser tab that
 * holds the **previous** application open asks, at the next dynamic import, for exactly these
 * vanished names and gets 404. React sees a rejected import and shows the
 * error boundary — the user sees a page that no longer opens for no reason.
 *
 * On 2026-08-12 this hit the four builders (actions, reports, workflows, data model), because there
 * the first click after the deployment landed. The scope is larger: the element registry loads
 * **all** around 60 elements dynamically. So potentially every page is affected — which one first
 * depends only on where one clicks. Exactly for this reason this guard sits centrally at the
 * entry point and not at the more than 70 individual `lazy()` calls: a list of call sites
 * would again be incomplete at the next new element.
 *
 * **The solution.** A reload fetches `index.html` (served with `no-cache`) and with it the
 * current chunk names. For a product that updates itself unattended, this is the difference
 * between “after the update it is broken until someone knows Ctrl+Shift+R” and “it keeps running”.
 *
 * **The loop brake is the most important part.** If the error is not caused by the deployment — network gone,
 * proxy broken, file really damaged —, an unconditional reload would turn a broken
 * page into a browser that can no longer be stopped. That would be worse than the error itself.
 * Hence a lockout period in `sessionStorage`: at most one reload per minute. After that the
 * normal error boundary applies and the message is visible again.
 */

const RELOAD_KEY = 'morfira:chunk-reload-at';

/**
 * Lockout period between two reloads. It makes the brake **time-based instead of one-time**: a
 * tab that stays open for weeks experiences several updates and should survive each — “once per
 * session” would be used up after the first. At the same time a permanently broken server can
 * trigger at most one reload per minute instead of a loop.
 */
const RELOAD_COOLDOWN_MS = 60_000;

/**
 * Browsers word this very differently; every time the same load error is meant:
 *   Chrome  „Failed to fetch dynamically imported module: <url>"
 *   Firefox „error loading dynamically imported module: <url>"
 *   Safari  „Importing a module script failed."
 *
 * Deliberately **without** the bare “Failed to fetch”: that is the message of every aborted `fetch()`.
 * A brief network hiccup on an ordinary API call would otherwise reload the page — a
 * reload in response to a network problem discards unsaved input and fixes nothing.
 */
const STALE_CHUNK_MESSAGE =
  /dynamically imported module|Importing a module script failed|ChunkLoadError/i;

export function isStaleChunkError(reason: unknown): boolean {
  const msg = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
  return STALE_CHUNK_MESSAGE.test(msg);
}

/**
 * At most one reload per lockout period. Without `sessionStorage` (private mode, blocked cookies)
 * none at all — a loop without a brake would be worse than the error message that appears otherwise.
 */
export function claimReloadAttempt(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? '0');
    if (Number.isFinite(last) && now - last < RELOAD_COOLDOWN_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

export function installChunkReloadGuard(): void {
  const reloadOnce = (reason: unknown): boolean => {
    if (!isStaleChunkError(reason) || !claimReloadAttempt()) return false;
    window.location.reload();
    return true;
  };

  // Vite's own signal — fires in the production build when a module preload fails. The
  // direct path: here the error is unambiguously a load error and not an application error.
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadOnce((event as ErrorEvent & { payload?: unknown }).payload)) event.preventDefault();
  });

  // Fallback: an `import()` without a preload path ends up as an unhandled rejection. Without this
  // second access the healing would depend on Vite actually firing the event.
  window.addEventListener('unhandledrejection', (event) => {
    if (reloadOnce(event.reason)) event.preventDefault();
  });
}

