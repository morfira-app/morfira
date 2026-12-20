import { BESTANDTEILE_IN_DER_VERWALTUNG, appRoleSchema } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { roleAllows } from '../middleware/rbac.js';
import { istSichtbar, sichtbareSeiten, type Seitensicht } from './seitenrecht/sichtbar.js';
import { localizedText } from './localized-text.js';

/**
 * Targets for "Teilen" (share) from the phone (ADR 0193).
 *
 * The web app's manifest hard-coded `/wissen/teilen` — but at build time the platform did not know
 * under which short name the Knowledge app runs, or whether it exists at all. Now the manifest points
 * to `/teilen`, and a page registers itself as a target (`meta.shareTarget: true`). This
 * function names the targets the user may open — the same role rule as
 * `requireAppAccess`, so that no target appears that then ends in a 403.
 */
export interface ShareTarget {
  appSlug: string;
  appName: string;
  pageSlug: string;
  title: string;
}

export async function listShareTargets(
  auth: {
    username: string;
    isAdmin: boolean;
  },
  locale?: string
): Promise<ShareTarget[]> {
  const result = await pool.query<{
    app_id: number;
    page_id: number;
    app_slug: string;
    app_name: string;
    page_slug: string;
    title: unknown;
    role: string | null;
  }>(
    `SELECT a.id AS app_id, p.id AS page_id, a.slug AS app_slug, a.name AS app_name, p.slug AS page_slug, p.meta->'title' AS title,
            (SELECT role FROM app.application_user_role r
              WHERE r.app_id = a.id AND r.username = $1) AS role
       FROM app.application_page p
       JOIN app.application a ON a.id = p.app_id
      WHERE a.is_active = true AND p.is_active = true AND p.meta->>'shareTarget' = 'true'
        AND (a.system_key IS NULL OR a.system_key <> ALL($2::text[]))
      ORDER BY a.name, p.sort_order`,
    // Built-in parts that live in the Administration are no target for users (ADR 0452).
    [auth.username, BESTANDTEILE_IN_DER_VERWALTUNG]
  );
  const zugaenglich = result.rows.filter((row) => {
    const role = appRoleSchema.safeParse(row.role);
    return roleAllows({
      isGlobalAdmin: auth.isAdmin,
      userRole: role.success ? role.data : null,
      minRole: 'viewer',
    });
  });
  // And only pages the user may see (ADR 0331) — otherwise sharing would end in a 404.
  const sichten = new Map<number, Seitensicht>();
  for (const appId of new Set(zugaenglich.map((r) => r.app_id))) {
    sichten.set(appId, await sichtbareSeiten(appId, auth));
  }
  return zugaenglich
    .filter((row) => {
      const sicht = sichten.get(row.app_id);
      return sicht !== undefined && istSichtbar(sicht, row.page_id);
    })
    .map((row) => ({
      appSlug: row.app_slug,
      appName: row.app_name,
      pageSlug: row.page_slug,
      title: localizedText(row.title, locale) || row.page_slug,
    }));
}
