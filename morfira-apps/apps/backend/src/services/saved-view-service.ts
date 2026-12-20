import { pool } from '../db/pool.js';
import { loadPageLayouts } from './element-layout-service.js';
import type { CreateSavedViewInput } from '@morfira/zod-schemas';

/**
 * Saved views (B2): named param snapshots per use case (`viewKey`). The user sees
 * their own views plus the shared ones of the app; only their own may be deleted. Read/write
 * via the pool, everything parameterized (coding rule 22). No business logic in the routes (rule 23).
 */

export interface SavedView {
  id: number;
  name: string;
  params: Record<string, unknown>;
  owner: string;
  isShared: boolean;
  createdAt: string;
  /** Extract of the element layouts at the time of saving, per `element_id` (ADR 0080). */
  layouts: Record<string, unknown>;
}

interface RawSavedViewRow {
  id: number;
  name: string;
  params: Record<string, unknown> | null;
  owner: string;
  is_shared: boolean;
  created_at: Date;
  layouts?: Record<string, unknown> | null;
}

function mapRow(r: RawSavedViewRow): SavedView {
  return {
    id: r.id,
    name: r.name,
    params: r.params ?? {},
    owner: r.owner,
    isShared: r.is_shared,
    createdAt: new Date(r.created_at).toISOString(),
    layouts: r.layouts ?? {},
  };
}

/** Own + shared views of a `viewKey`, alphabetical. */
export async function listSavedViews(
  appId: number,
  viewKey: string,
  username: string
): Promise<SavedView[]> {
  const res = await pool.query<RawSavedViewRow>(
    `SELECT id, name, params, owner, is_shared, created_at, layouts
     FROM app.application_saved_view
     WHERE app_id = $1 AND view_key = $2 AND (owner = $3 OR is_shared = true)
     ORDER BY name`,
    [appId, viewKey, username]
  );
  return res.rows.map(mapRow);
}

export async function createSavedView(
  appId: number,
  input: CreateSavedViewInput,
  username: string
): Promise<SavedView> {
  // The **server** collects the layouts from the stored data, instead of having the client
  // send them: they are there anyway (ADR 0075), and a second path would mean that a
  // view could hold on to something that was never anybody's layout.
  const layouts = input.pageId ? await loadPageLayouts(input.pageId, username) : {};
  const res = await pool.query<RawSavedViewRow>(
    `INSERT INTO app.application_saved_view (app_id, view_key, name, params, owner, is_shared, layouts)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb)
     RETURNING id, name, params, owner, is_shared, created_at, layouts`,
    [
      appId,
      input.viewKey,
      input.name,
      JSON.stringify(input.params),
      username,
      input.isShared ?? false,
      JSON.stringify(layouts),
    ]
  );
  return mapRow(res.rows[0]!);
}

/**
 * A single view — own or shared. Other people's private views stay invisible, even
 * if someone knows the id: the same visibility rule as in the list, in a second place
 * it would eventually become a different one.
 */
export async function getSavedView(
  appId: number,
  id: number,
  username: string
): Promise<SavedView | null> {
  const res = await pool.query<RawSavedViewRow>(
    `SELECT id, name, params, owner, is_shared, created_at, layouts
       FROM app.application_saved_view
      WHERE app_id = $1 AND id = $2 AND (owner = $3 OR is_shared = true)`,
    [appId, id, username]
  );
  return res.rows[0] ? mapRow(res.rows[0]) : null;
}

/** Deletes an own view; returns true if something was removed (others' views stay untouched). */
export async function deleteSavedView(
  appId: number,
  id: number,
  username: string
): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM app.application_saved_view WHERE id = $1 AND app_id = $2 AND owner = $3`,
    [id, appId, username]
  );
  return (res.rowCount ?? 0) > 0;
}
