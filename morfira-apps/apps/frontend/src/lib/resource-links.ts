import { api } from './api-client.js';
import { useAuthStore } from '../stores/auth-store.js';

/**
 * Load links to stored files (`/api/resources/<app>/by-name/<name>`) with login (ADR 0320).
 *
 * A retained file — an invoice that stays for eight years — is not released by the server without login;
 * an ordinary link sends no token along, though (bearer-only, no cookie). Instead of finding every
 * place that draws such a link (table cells, result messages, Markdown), this one guard intercepts
 * the click and loads the file via the API client — with token, 401 handling
 * and diagnostics. For files that are not retained nothing changes except the path.
 *
 * Logged in only and only a plain left click: Ctrl/middle click and anonymous visitors stay with the
 * browser. The browser does not load images (`<img src>`) of a retained file — what is retained is what
 * you download, not what you show on a page.
 */
const RESOURCE_PATH = /^\/api\/resources\/\d+\/(?:by-name\/[^/?#]+|\d+)$/;

export function isResourcePath(pathname: string): boolean {
  return RESOURCE_PATH.test(pathname);
}

async function herunterladen(path: string, fallbackName: string): Promise<void> {
  const { blob, filename } = await api.getDownload(path);
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename ?? fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // After the click: the browser has taken over the address, it may go.
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export function installResourceLinkGuard(): void {
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    if (!useAuthStore.getState().token) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a) return;
    const url = new URL(a.href, window.location.href);
    if (url.origin !== window.location.origin || !isResourcePath(url.pathname)) return;
    e.preventDefault();
    const fallback =
      a.getAttribute('download') || decodeURIComponent(url.pathname.split('/').pop() ?? 'datei');
    void herunterladen(url.pathname, fallback).catch(() => {
      // The API client has already put the error into the trace; the user gets the reason as a page.
      window.location.assign(url.pathname);
    });
  });
}
