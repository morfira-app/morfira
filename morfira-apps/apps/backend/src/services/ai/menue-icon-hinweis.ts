import {
  imMenue,
  menueIconSchluessel,
  menueSeitenOhneIcon,
  type MenueSeite,
} from '@morfira/builder-shared';

/**
 * Menu icons in the build tools (ADR 0480). The rule is pure in
 * `@morfira/builder-shared` (`menueSeitenOhneIcon`); here only how `check_app` and `create_page` tell
 * it to the agent. Level **hint**: does not count in `totalProblems` and does not run in
 * self-repair — that fixes only the unambiguous (ADR 0041), and an icon is chosen by whoever builds.
 */

/** How to find and set a valid icon — the same sentence in both tools. */
export const MENUE_ICON_WEG =
  'Set it with set_navigation { pages: [{ pageId, icon: "boxicons:<name>" }] }, e.g. "boxicons:bx-home", "boxicons:bx-calendar", "boxicons:bx-receipt". Names are Boxicons class names (bx-…, filled bxs-…); an unknown name is rejected with suggestions, so a plain English word such as "boxicons:wrench" also finds candidates. Choose an icon that fits the page yourself — none is picked for you.';

/** A hint from `check_app` per menu page without a valid icon (level `info`). */
export interface MenueIconHinweis {
  page: string;
  pageId: number;
  severity: 'info';
  messageKey: string;
  messageParams: Record<string, string | number>;
}

/**
 * The hints for `check_app` (pure): only in a mixed menu, only for pages within the scope of the call.
 * `seiten` are the active pages of the app.
 */
export function menueIconHinweise(
  seiten: ReadonlyArray<MenueSeite & { id: number }>,
  imUmfang: (slug: string) => boolean = () => true
): MenueIconHinweis[] {
  const befunde = menueSeitenOhneIcon(seiten);
  if (befunde.length === 0) return [];
  const gesamt = seiten.filter(imMenue).length;
  const idVon = new Map(seiten.map((s) => [s.slug, s.id]));
  return befunde
    .filter((b) => imUmfang(b.slug))
    .map((b) => ({
      page: b.slug,
      pageId: idVon.get(b.slug)!,
      severity: 'info' as const,
      messageKey: menueIconSchluessel(b),
      messageParams: {
        page: b.title,
        withIcon: gesamt - befunde.length,
        total: gesamt,
        ...(b.icon ? { icon: b.icon } : {}),
      },
    }));
}

/** The accompanying sentence for the hints in `check_app` — placed where the agent reads the list. */
export const MENUE_ICON_NOTE =
  'Hints, not errors (not counted in totalProblems): other menu pages carry an icon, these do not (or name an unknown one) — the menu leaves a gap in front of their titles. ' +
  MENUE_ICON_WEG +
  ' A page that is only reached through a link (detail or dialog page) gets showInMenu: false instead (design.feinschliff #11).';

/** The hint in the result of `create_page` without an icon. */
export const CREATE_PAGE_MENUE_HINWEIS =
  'This page is in the app menu without an icon — menu pages show one in front of their title (create_page takes `icon` directly). ' +
  MENUE_ICON_WEG +
  ' If the page is only reached through a link (detail or dialog page), hide it with set_navigation showInMenu: false instead.';
