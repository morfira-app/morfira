import { isKnownIcon } from './icon-names.js';

/**
 * Menu pages without an icon (ADR 0480).
 *
 * The app menu (`AppNav`) reserves a space for the page icon before every title **as soon as one
 * page carries an icon** — otherwise the titles would be offset. A page without an icon then shows
 * a gap, and so does one with an unknown name: the space stays empty, the icon set draws nothing
 * (finding D9). A menu entirely without icons has no such space and sits flush — that is a
 * uniform choice and not a finding.
 *
 * Only the **mixed** menu is therefore reported, and there every menu page without a valid icon. A
 * menu page is an active page with `showInMenu` ≠ `false` — also a group page with
 * subpages and a subpage under a hidden parent page (the menu moves it up). Detail and dialog
 * pages that are reachable only through a link carry `showInMenu: false` and do not count. Page
 * permissions stay out: every menu page is seen by somebody.
 *
 * No guessing: the rule names the pages, whoever builds picks an icon.
 */

/** The details of a page that the rule needs — read from `meta`, nothing else. */
export interface MenueSeite {
  slug: string;
  meta?: { title?: unknown; icon?: unknown; showInMenu?: unknown } | null;
}

/** A menu page without a valid icon. `icon` is present when an unknown name is set. */
export interface MenueIconBefund {
  slug: string;
  title: string;
  icon?: string;
}

/** Is the page in the menu? Missing/`true` = yes (`pagemetaSchema`). */
export function imMenue(seite: MenueSeite): boolean {
  return seite.meta?.showInMenu !== false;
}

function iconWert(seite: MenueSeite): string {
  const icon = seite.meta?.icon;
  return typeof icon === 'string' ? icon.trim() : '';
}

/**
 * Pure: the menu pages without a valid icon — empty if no menu page names an icon at all
 * (uniformly without icons). Order as passed.
 */
export function menueSeitenOhneIcon(seiten: readonly MenueSeite[]): MenueIconBefund[] {
  const menue = seiten.filter(imMenue);
  // Like `AppNav`: the space arises as soon as any page carries a value — even an unknown one.
  if (!menue.some((s) => iconWert(s) !== '')) return [];
  return menue
    .filter((s) => !isKnownIcon(iconWert(s)))
    .map((s) => {
      const icon = iconWert(s);
      const title = typeof s.meta?.title === 'string' && s.meta.title ? s.meta.title : s.slug;
      return icon ? { slug: s.slug, title, icon } : { slug: s.slug, title };
    });
}

/**
 * The i18n key per finding (de + en under `problems.*` in the frontend) — `check_app` passes it on with
 * `messageParams` like the other findings, the Problems panel can adopt it later (AP 3.4).
 */
export function menueIconSchluessel(befund: MenueIconBefund): string {
  return befund.icon ? 'problems.menuPageUnknownIcon' : 'problems.menuPageWithoutIcon';
}
