import { api } from '../../../lib/api-client.js';

/**
 * Personal table layout (ADR 0075) — server-side per user and element.
 *
 * It used to live in `localStorage`. That was quick to build and annoying in operation: the
 * configured view was tied to the device, and a cleared browser storage cost it entirely. For a
 * list with thirty columns of which someone wants to see eight, that is no small matter.
 *
 * **It is not read here.** The state travels with the page load (`page.layouts`) and reaches the
 * element as the `layout` prop — the table needs it on the *first* render. Loaded afterwards, it
 * would appear in the default view first and then visibly jump.
 *
 * Writing is **debounced and complete**: the client holds the whole state anyway, and a partial
 * merge on the server would make resetting individual settings impossible — a deleted filter could
 * not be told apart from "unchanged".
 */
export interface TableLayout {
  sorting?: { id: string; desc: boolean }[];
  hiddenFields?: string[];
  /** User-adjusted column widths (px) per column id. */
  columnWidths?: Record<string, number>;
  /** User-adjusted column order (column ids). */
  columnOrder?: string[];
  /** Column filters that are set (value per column id) — previously stored nowhere. */
  filters?: Record<string, unknown>;
  /** Collapsed column groups (group titles, ADR 0203). */
  collapsedGroups?: string[];
}

/** Wait before writing: dragging column widths would otherwise fire on every mouse move. */
const SAVE_DEBOUNCE_MS = 600;

const layoutUrl = (appId: number, pageId: number, elementId: number) =>
  `/api/apps/${appId}/pages/${pageId}/elements/${elementId}/layout`;

export interface LayoutTarget {
  appId: number;
  pageId: number;
  elementId: number;
}

const timers = new Map<number, ReturnType<typeof setTimeout>>();
/** The last known state per element — basis of the next partial patch. */
const pending = new Map<number, TableLayout>();

/**
 * Takes a partial patch and writes the **complete** state to the server, debounced. `current` is
 * the last state read; it is set on the first call per element so that a patch does not lose the
 * settings the user made in an earlier session.
 */
export function saveTableLayout(
  target: LayoutTarget,
  patch: Partial<TableLayout>,
  current?: TableLayout | null
): void {
  const base = pending.get(target.elementId) ?? current ?? {};
  const next = { ...base, ...patch };
  pending.set(target.elementId, next);

  const existing = timers.get(target.elementId);
  if (existing) clearTimeout(existing);
  timers.set(
    target.elementId,
    setTimeout(() => {
      timers.delete(target.elementId);
      void api
        .put(layoutUrl(target.appId, target.pageId, target.elementId), { state: next })
        // A failed save must not disturb the page: the view is correct, it just does not survive
        // a reload. Failing louder would be disproportionate.
        .catch(() => console.warn('[table-layout] konnte Layout nicht speichern'));
    }, SAVE_DEBOUNCE_MS)
  );
}

/** Resets the personal view ("Ansicht zurücksetzen" in the column menu). */
export function clearTableLayout(target: LayoutTarget): void {
  const existing = timers.get(target.elementId);
  if (existing) clearTimeout(existing);
  timers.delete(target.elementId);
  pending.delete(target.elementId);
  void api
    .delete(layoutUrl(target.appId, target.pageId, target.elementId))
    .catch(() => console.warn('[table-layout] konnte Layout nicht zurücksetzen'));
}
