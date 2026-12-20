import { findIcons, isKnownIcon } from '@morfira/builder-shared';
import type { AppBundle } from '@morfira/zod-schemas';

import { AppError } from '../middleware/error-handler.js';

/**
 * The menu icon of a page at the write points (ADR 0496, follow-up app look C5).
 *
 * An unknown icon name saves without error and shows **nothing** — a menu entry without an image
 * (finding D9, ADR 0480). The assistant already checked it (`create_page`, `set_navigation`,
 * `generate_crud_page`); the administration (`PATCH …/pages/:id/meta`, creating and the full save
 * in the editor) and the import let it through silently. The check happens **at the write point**, not in the
 * read schema (`pagemetaSchema.icon` stays `z.string()`): a stored page with an old name must
 * still be loadable.
 */

/** The icon value of a page meta — `''` without icon. */
export function seitenIcon(meta: unknown): string {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return '';
  const icon = (meta as Record<string, unknown>)['icon'];
  return typeof icon === 'string' ? icon.trim() : '';
}

/**
 * Throws `400 VALIDATION_ERROR` with suggestions if a **newly set** icon is unknown.
 *
 * Names stored unchanged stay allowed: otherwise a page that got a wrong name before this check
 * could no longer be saved in the editor at all — not even to change something
 * else. Empty means “no icon” and is always allowed.
 */
export function pruefeSeitenIcon(neuesMeta: unknown, bisherigesMeta: unknown = null): void {
  const icon = seitenIcon(neuesMeta);
  if (icon === '' || isKnownIcon(icon) || icon === seitenIcon(bisherigesMeta)) return;
  const vorschlag = findIcons(icon.split(':').pop() ?? icon, 6);
  if (vorschlag.length > 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Unknown icon "${icon}" — icons are named "boxicons:<name>", for example ${vorschlag.join(', ')}.`
    ).withMessageKey('serverErrors.seitenIcon.unknownIconSuggest', {
      icon,
      suggestions: vorschlag.join(', '),
    });
  }
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    `Unknown icon "${icon}" — icons are named "boxicons:<name>" (e.g. boxicons:bx-home).`
  ).withMessageKey('serverErrors.seitenIcon.unknownIcon', { icon });
}

/**
 * Like {@link pruefeSeitenIcon}, but loads the stored state only if the new icon is unknown —
 * the normal case (no or a known icon) costs no query.
 */
export async function pruefeSeitenIconGegen(
  neuesMeta: unknown,
  ladeBisheriges: () => Promise<unknown>
): Promise<void> {
  const icon = seitenIcon(neuesMeta);
  if (icon === '' || isKnownIcon(icon)) return;
  pruefeSeitenIcon(neuesMeta, await ladeBisheriges());
}

/**
 * The import (ADR 0496): pages of a bundle with an unknown icon arrive **without** an icon. They are reported
 * with the other deactivations (`planImportDeactivations`, kind `page_icon`). The bundle is not
 * rejected: an icon is no reason not to create a whole app. Pure.
 */
export function ohneUnbekannteSeitenIcons(bundle: AppBundle): AppBundle {
  let geaendert = false;
  const pages = bundle.pages.map((p) => {
    const icon = seitenIcon(p.meta);
    if (icon === '' || isKnownIcon(icon)) return p;
    geaendert = true;
    const meta = { ...(p.meta as Record<string, unknown>) };
    delete meta['icon'];
    return { ...p, meta };
  });
  return geaendert ? { ...bundle, pages } : bundle;
}
