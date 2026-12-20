import { useEffect } from 'react';

import type { VerwaltungsModus } from '../verwaltung/modus.js';

/**
 * Includes the released stylesheet of the scope (ADR 0095).
 *
 * **As a `<link>` and not as a `<style>` block:** the browser may cache it (the route
 * delivers an ETag on the checksum), and it falls under `styleSrc: 'self'` instead of under
 * `'unsafe-inline'`.
 *
 * **`?nocss=1` is the way back.** A stylesheet can make the interface unusable — then
 * there must be a way back that does not itself lead through the interface. The same lesson as from
 * the two TLS outages: a configuration that fails only when applied needs an
 * exit that works without it.
 */
const ELEMENT_ID = 'morfira-appearance-css';

export function appearanceCssUnterdrueckt(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('nocss') === '1';
}

export function useAppearanceStylesheet(appSlug: string | undefined | null): void {
  useEffect(() => {
    const vorhanden = document.getElementById(ELEMENT_ID);
    if (appearanceCssUnterdrueckt()) {
      vorhanden?.remove();
      return;
    }
    const href = appSlug
      ? `/api/appearance/stylesheet.css?app=${encodeURIComponent(appSlug)}`
      : '/api/appearance/stylesheet.css';
    const link = (vorhanden as HTMLLinkElement | null) ?? document.createElement('link');
    link.id = ELEMENT_ID;
    link.rel = 'stylesheet';
    if (link.getAttribute('href') !== href) link.setAttribute('href', href);
    if (!vorhanden) document.head.appendChild(link);
  }, [appSlug]);
}

/**
 * The scope of the released stylesheet: the app of the address — except in
 * administration mode (ADR 0095 point 8, decision E4 “the tool stays neutral”). There the shell
 * carries no `data-app-scope`, so no scoped selector takes effect; the screen with which one
 * switches off a broken stylesheet thus never lies in its box.
 *
 * Until 2026-11, `pathname.includes('/admin/')` decided — the instance level
 * (`/<app>/admin-global/…`, there also Settings → Appearance) and the page builder did not fall
 * under it. Now the same derivation decides that also switches the sidebar and header bar
 * (ADR 0432).
 */
export function stylesheetGeltungsbereich(
  modus: VerwaltungsModus | null,
  appSlug: string | undefined
): string | undefined {
  return modus ? undefined : appSlug;
}
