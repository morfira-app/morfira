import { appRoleSchema, type AppRole } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { nurInstanzAdminsSperre, roleAllows } from '../middleware/rbac.js';

/**
 * The apps a user may open at least as `minRole` — `null` means: all (global
 * admin). For lists (`/api/apps`, `/api/bootstrap`) that must filter by the same rule as
 * `requireRole` on the single app (ADR 0299): an app that the account may not open is also
 * not in its list — otherwise the start redirect lands there and ends with 403.
 */
export async function zugaenglicheAppIds(
  auth: { isAdmin: boolean; username: string },
  minRole: AppRole = 'viewer'
): Promise<Set<number> | null> {
  if (auth.isAdmin) return null;
  const res = await pool.query<{ app_id: number; role: string }>(
    'SELECT app_id, role FROM app.application_user_role WHERE username = $1',
    [auth.username]
  );
  const ids = new Set<number>();
  for (const row of res.rows) {
    const role = appRoleSchema.safeParse(row.role);
    if (roleAllows({ isGlobalAdmin: false, userRole: role.success ? role.data : null, minRole })) {
      ids.add(row.app_id);
    }
  }
  // A role on the Core administration does not open it (ADR 0452) — then it is also in no
  // list. A marker in the process, no query.
  for (const id of [...ids]) if (await nurInstanzAdminsSperre(id)) ids.delete(id);
  return ids;
}

/** Is the app in the result of `zugaenglicheAppIds`? */
export function imZugang(zugaenglich: Set<number> | null, appId: number): boolean {
  return zugaenglich === null || zugaenglich.has(appId);
}
