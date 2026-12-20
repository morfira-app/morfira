/**
 * The role query of `requireRole` (`middleware/rbac.ts`). Since ADR 0299, nobody gets into an app
 * without their own role — not even read-only into an app without an assignment. Tests that run as a
 * member of the app therefore answer this query explicitly with a role, instead of relying on the
 * earlier open read rule.
 */
export const ROLLEN_ABFRAGE = /FROM app\.application_user_role WHERE app_id = \$1\) AS total/;

/** Answer of the role query for a member with `role`. */
export const alsMitglied = (role: 'viewer' | 'editor' | 'admin' = 'viewer') =>
  Promise.resolve({ rows: [{ total: '1', role }], rowCount: 1 });
