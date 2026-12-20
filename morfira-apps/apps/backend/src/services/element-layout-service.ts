import { pool } from '../db/pool.js';

/**
 * Personal element layout (ADR 0075) — sorting, columns and filters of a table, per
 * user and element.
 *
 * Before, this lived in the browser's `localStorage`. That is convenient to build and annoying in operation:
 * the set-up view depends on the device, and clearing the browser storage costs it entirely. With
 * a list of thirty columns, of which someone wants to see eight, that is no small matter.
 *
 * Deliberately **no** schema for `state`: what an element remembers belongs to the element. The server
 * only checks that it is an object and stays within a size limit — it does not judge the content,
 * otherwise this file would have to grow with every new layout property.
 *
 * Distinct from `application_saved_view`: this is the **personal working state**, which is
 * kept without any action. Named, shareable views are a different matter.
 */

/** Upper limit of the stored state. A layout is a handful of fields, not a data store. */
export const MAX_LAYOUT_BYTES = 32 * 1024;

export class LayoutTooLargeError extends Error {
  constructor() {
    super(`layout state exceeds ${MAX_LAYOUT_BYTES} bytes`);
  }
}

/** The stored layout of an element for a user; `null` if none exists. */
export async function loadElementLayout(
  elementId: number,
  username: string
): Promise<Record<string, unknown> | null> {
  const res = await pool.query<{ state: Record<string, unknown> }>(
    'SELECT state FROM app.application_element_layout WHERE element_id = $1 AND username = $2',
    [elementId, username]
  );
  return res.rows[0]?.state ?? null;
}

/**
 * The layouts of several elements in **one** query — the page load has all element ids
 * together, and one query per element would be twelve round trips to the database for twelve elements.
 */
export async function loadElementLayouts(
  elementIds: readonly number[],
  username: string
): Promise<Record<number, Record<string, unknown>>> {
  if (elementIds.length === 0) return {};
  const res = await pool.query<{ element_id: number; state: Record<string, unknown> }>(
    'SELECT element_id, state FROM app.application_element_layout WHERE element_id = ANY($1) AND username = $2',
    [elementIds, username]
  );
  return Object.fromEntries(res.rows.map((r) => [r.element_id, r.state]));
}

/**
 * Writes the layout. A **replacement**, not a merge: the client holds the complete state in
 * memory anyway, and a partial merge on the server would make resetting individual entries
 * impossible (a deleted filter could not be told apart from "unchanged").
 */
export async function saveElementLayout(
  appId: number,
  elementId: number,
  username: string,
  state: Record<string, unknown>
): Promise<void> {
  const json = JSON.stringify(state);
  if (json.length > MAX_LAYOUT_BYTES) throw new LayoutTooLargeError();

  await pool.query(
    `INSERT INTO app.application_element_layout (app_id, element_id, username, state)
          VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (element_id, username)
     DO UPDATE SET state = EXCLUDED.state, updated_at = NOW()`,
    [appId, elementId, username, json]
  );
}

/**
 * Merges individual keys into the stored layout (ADR 0535) — for elements whose state
 * consists of **independent** parts (notebook: favorites, recent, toggles, section).
 *
 * A replacement let two tabs of the same person overwrite each other: whoever wrote last also reset
 * the parts they had not changed at all. Here every key sent along replaces
 * its value entirely (`||` only merges the top level), all others stay as they are.
 *
 * One statement, hence atomic: merging and size limit are checked by the database against the row's
 * current state, not against one read beforehand — two simultaneous writers lose nothing. If
 * the limit fails, nothing is written (`rowCount` 0). Measured against the text form of `jsonb`, which is
 * somewhat longer than `JSON.stringify` (spaces after `:`/`,`) — the limit is a brake,
 * not an accounting.
 *
 * The table stays with the replacement (`saveElementLayout`): there a missing filter
 * means "deleted", and a merge cannot express that.
 */
export async function mergeElementLayout(
  appId: number,
  elementId: number,
  username: string,
  patch: Record<string, unknown>
): Promise<void> {
  const json = JSON.stringify(patch);
  if (json.length > MAX_LAYOUT_BYTES) throw new LayoutTooLargeError();

  const res = await pool.query(
    `INSERT INTO app.application_element_layout (app_id, element_id, username, state)
          VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (element_id, username)
     DO UPDATE SET state = app.application_element_layout.state || EXCLUDED.state,
                   updated_at = NOW()
      WHERE length((app.application_element_layout.state || EXCLUDED.state)::text) <= $5`,
    [appId, elementId, username, json, MAX_LAYOUT_BYTES]
  );
  if (res.rowCount === 0) throw new LayoutTooLargeError();
}

/** Removes the layout — "Ansicht zurücksetzen" (reset view) in the column menu. */
export async function clearElementLayout(elementId: number, username: string): Promise<void> {
  await pool.query(
    'DELETE FROM app.application_element_layout WHERE element_id = $1 AND username = $2',
    [elementId, username]
  );
}

/**
 * All layouts that a user holds on **one page** — the snapshot that a named view
 * takes along (ADR 0080). Via the page's element ids, so that foreign pages do not travel along.
 */
export async function loadPageLayouts(
  pageId: number,
  username: string
): Promise<Record<number, Record<string, unknown>>> {
  const res = await pool.query<{ element_id: number; state: Record<string, unknown> }>(
    `SELECT l.element_id, l.state
       FROM app.application_element_layout l
       JOIN app.application_page_element e ON e.id = l.element_id
      WHERE e.page_id = $1 AND l.username = $2`,
    [pageId, username]
  );
  return Object.fromEntries(res.rows.map((r) => [r.element_id, r.state]));
}

/**
 * Sets a view's layouts as the user's personal layouts — that is applying.
 *
 * Deliberately a write into the same stock instead of a second state beside it: the table
 * reads its layout on page load from exactly this table, and a second path would mean two
 * truths about what is currently displayed. Whoever chooses the view wants to see its state.
 *
 * Elements that no longer exist are skipped: a view is a snapshot from back then,
 * and a deleted column configuration must not make it unusable.
 */
export async function applyPageLayouts(
  appId: number,
  pageId: number,
  username: string,
  layouts: Record<string, unknown>
): Promise<number> {
  const entries = Object.entries(layouts).filter(
    (entry): entry is [string, Record<string, unknown>] =>
      entry[1] !== null && typeof entry[1] === 'object'
  );
  if (entries.length === 0) return 0;

  const ids = entries.map(([id]) => Number(id)).filter((n) => Number.isFinite(n));
  const alive = await pool.query<{ id: number }>(
    'SELECT id FROM app.application_page_element WHERE page_id = $1 AND id = ANY($2)',
    [pageId, ids]
  );
  const known = new Set(alive.rows.map((r) => r.id));

  let applied = 0;
  for (const [rawId, state] of entries) {
    const elementId = Number(rawId);
    if (!known.has(elementId)) continue;
    await saveElementLayout(appId, elementId, username, state);
    applied += 1;
  }
  return applied;
}
