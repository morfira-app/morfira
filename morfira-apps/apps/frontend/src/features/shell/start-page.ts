import type { AppNavPage } from '@morfira/types';
import { flattenTree } from '../page-editor/page-tree.js';

/**
 * The page with which an app opens (ADR 0190) — pure, so the rule is checkable on its own.
 *
 * Until now every app opened with “Seite aus der Navigation auswählen.” (Select a page from the
 * navigation): an empty screen that every user had to clear away with a click on every opening.
 *
 * 1. The start page that `/nav` names for the person (ADR 0330: that of their app role, otherwise
 *    `meta.startPage` of the app — only if they may see the page), even if it is not in the
 *    menu: a hidden overview is a legitimate entry.
 * 2. Otherwise the first page of the menu, in the same order in which the menu shows it.
 * 3. Otherwise none — then the notice stays, because there is nothing to open.
 */
export function pickStartPage(
  startPage: string | undefined,
  navPages: readonly AppNavPage[]
): string | null {
  const gesetzt = startPage?.trim();
  if (gesetzt) return gesetzt;
  const ordnung = flattenTree(
    navPages.map((p) => ({ ...p, parent_id: p.parentId, sort_order: p.sortOrder }))
  );
  return ordnung[0]?.slug ?? null;
}

/**
 * The meta data of an app after saving in the app form: what the form maintains comes from
 * the form — everything else stays as it was.
 *
 * The form used to rebuild `meta` and throw away what it did not know; a new field (like
 * `startPage`, set via a bundle) would have silently disappeared on the next save.
 */
/** The meta fields that the app form maintains itself. */
const FORM_KEYS = new Set(['color', 'icon', 'description', 'theme', 'startPage', 'persons']);

export function mergeAppMeta(
  previous: Record<string, unknown> | undefined,
  form: {
    color: string;
    icon?: string;
    description?: string;
    theme?: Record<string, unknown>;
    startPage?: string;
    persons?: { collection: string; loginField: string };
  }
): Record<string, unknown> {
  const rest = Object.fromEntries(
    Object.entries(previous ?? {}).filter(([key]) => !FORM_KEYS.has(key))
  );
  return {
    ...rest,
    color: form.color,
    ...(form.icon ? { icon: form.icon } : {}),
    ...(form.description ? { description: form.description } : {}),
    ...(form.theme && Object.keys(form.theme).length > 0 ? { theme: form.theme } : {}),
    ...(form.startPage ? { startPage: form.startPage } : {}),
    ...(form.persons ? { persons: form.persons } : {}),
  };
}
