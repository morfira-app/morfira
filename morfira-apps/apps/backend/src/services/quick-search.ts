import { pool } from '../db/pool.js';
import { istSichtbar, sichtbareSeiten } from './seitenrecht/sichtbar.js';
import { roleAllows } from '../middleware/rbac.js';
import { instanceDefaultLocale } from './locale.js';
import { allLanguagesText, localizedText } from './localized-text.js';
import {
  bestandteilSeitenAdresse,
  bestandteilSeitenOrt,
  inAnwenderListe,
  istAppDesKunden,
  nurFuerInstanzAdmins,
  type AppRole,
} from '@morfira/zod-schemas';

/**
 * Quick search of the command palette — one call across apps, pages, actions and workflows.
 *
 * Why at all: with 59 element types, dozens of admin pages and any number of apps/pages,
 * navigation was pure clicking — there was no way to jump directly to a known target.
 * The help has its own full-text search (`/api/help/search`); the palette merges the two
 * without mixing them.
 *
 * **RBAC is the actual work here.** A search that shows hits from apps the
 * user may not open reveals names of pages and flows — so visibility goes through
 * the same decision as everywhere (`roleAllows`, audit S-06, ADR 0299):
 *
 * - **Pages** of an app are seen by whoever may open the app at least as `viewer`.
 * - **Actions and workflows** are build artifacts and stay reserved for administrators —
 *   a `viewer` cannot do anything with them anyway.
 * - Hidden pages (`showInMenu: false`) do **not** appear: they are deliberately reachable only via a
 *   link; the palette would be a back door around that decision.
 */

export type QuickSearchKind = 'app' | 'page' | 'action' | 'workflow';

export interface QuickSearchHit {
  kind: QuickSearchKind;
  /** Display name of the hit. */
  title: string;
  /** Second line: the location (app name), if there is one. */
  context?: string;
  /** Target in the frontend — fully assembled, so that the client does not have to guess. */
  href: string;
  /**
   * The administration entry in which the page lives as a tab (ADR 0452: pages of the
   * core administration) — the UI names it instead of an app name as the location.
   */
  bereich?: string;
}

const LIMIT_PER_KIND = 8;

interface AppRow {
  id: number;
  slug: string;
  name: string;
  system_key: string | null;
}

/** The apps this user may open at least as `viewer`. */
async function accessibleApps(auth: { isAdmin: boolean; username: string }): Promise<AppRow[]> {
  const apps = await pool.query<AppRow>(
    'SELECT id, slug, name, system_key FROM app.application WHERE is_active = true ORDER BY name'
  );
  if (auth.isAdmin) return apps.rows;

  // One query for all assignments instead of one per app: the palette runs on every keystroke.
  const roles = await pool.query<{ app_id: number; username: string; role: string }>(
    'SELECT app_id, username, role FROM app.application_user_role'
  );
  const mine = new Map(
    roles.rows.filter((r) => r.username === auth.username).map((r) => [r.app_id, r.role as AppRole])
  );
  // The core administration opens no role (ADR 0452, E4) — it appears only in the admins' search.
  return apps.rows.filter(
    (a) =>
      !nurFuerInstanzAdmins(a.system_key) &&
      roleAllows({
        isGlobalAdmin: false,
        userRole: mine.get(a.id) ?? null,
        minRole: 'viewer',
      })
  );
}

/** Does `haystack` contain all characters of `needle` in order? (fuzzy, as usual in palettes) */
function matches(haystack: string, needle: string): boolean {
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  if (h.includes(n)) return true;
  let i = 0;
  for (const ch of h) {
    if (ch === n[i]) i++;
    if (i === n.length) return true;
  }
  return false;
}

export async function quickSearch(
  query: string,
  auth: { isAdmin: boolean; username: string },
  locale: string = instanceDefaultLocale()
): Promise<QuickSearchHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const apps = await accessibleApps(auth);
  if (apps.length === 0) return [];
  const appIds = apps.map((a) => a.id);
  const bySlug = new Map(apps.map((a) => [a.id, a]));

  const hits: QuickSearchHit[] = [];

  // A built-in part that lives in the administration is not an app for the search (ADR 0452) — it
  // finds its pages under their address in the administration. Knowledge stays findable, with name and
  // pages under `/wissen/…` (ADR 0453): it is a tool of the users.
  const anwenderApps = apps.filter((a) => inAnwenderListe(a.system_key));
  for (const app of anwenderApps.filter((a) => matches(a.name, q)).slice(0, LIMIT_PER_KIND)) {
    hits.push({ kind: 'app', title: app.name, href: `/${app.slug}` });
  }

  // Pages: only from accessible apps, only those visible in the menu (see above) and only those the
  // user may see (ADR 0330).
  const sichten = new Map(
    await Promise.all(apps.map(async (a) => [a.id, await sichtbareSeiten(a.id, auth)] as const))
  );
  // The title may be an `$i18n` node (ADR 0026): it is found in any language and shown in the
  // searcher's.
  const pages = await pool.query<{ id: number; app_id: number; slug: string; title: unknown }>(
    `SELECT id, app_id, slug, meta->'title' AS title
     FROM app.application_page
     WHERE app_id = ANY($1) AND is_active = true
       AND COALESCE((meta->>'showInMenu')::boolean, true) = true
     ORDER BY sort_order`,
    [appIds]
  );
  const erlaubt = pages.rows
    .filter((r) => {
      const sicht = sichten.get(r.app_id);
      return sicht !== undefined && istSichtbar(sicht, r.id);
    })
    .map((r) => ({
      ...r,
      title: localizedText(r.title, locale) || r.slug,
      searchText: allLanguagesText(r.title) || r.slug,
    }));
  for (const row of erlaubt.filter((r) => matches(r.searchText, q)).slice(0, LIMIT_PER_KIND)) {
    const app = bySlug.get(row.app_id);
    if (!app) continue;
    if (!inAnwenderListe(app.system_key)) {
      // Page of a built-in part in the administration: tab of its entry (ADR 0452). A page
      // that is in no entry has no address there — no hit instead of a dead link.
      // Location from the one outline (ADR 0461) — also a tab in a mixed entry.
      const href = bestandteilSeitenAdresse(app.system_key ?? '', row.slug);
      const ort = bestandteilSeitenOrt(app.system_key ?? '', row.slug);
      if (href && ort) hits.push({ kind: 'page', title: row.title, href, bereich: ort.eintrag });
      continue;
    }
    hits.push({
      kind: 'page',
      title: row.title,
      context: app.name,
      href: `/${app.slug}/${row.slug}`,
    });
  }

  if (auth.isAdmin) {
    // Actions of a built-in part — core administration as well as Knowledge — led into an editor that is
    // locked for built-in parts (ADR 0450); they are dropped (ADR 0452, 0453).
    const kundenApps = apps.filter((a) => istAppDesKunden(a.system_key));
    const actions = await pool.query<{ id: number; app_id: number; name: string }>(
      'SELECT id, app_id, name FROM app.application_action WHERE app_id = ANY($1) ORDER BY name',
      [kundenApps.map((a) => a.id)]
    );
    for (const row of actions.rows.filter((r) => matches(r.name, q)).slice(0, LIMIT_PER_KIND)) {
      const app = bySlug.get(row.app_id);
      if (!app || !istAppDesKunden(app.system_key)) continue;
      hits.push({
        kind: 'action',
        title: row.name,
        context: app.name,
        href: `/${app.slug}/admin/actions/${row.id}`,
      });
    }

    // Workflows are instance-wide (no `app_id`) — their editor has no app in the address
    // (ADR 0434). Until then the hit borrowed the first accessible app as an address carrier.
    const workflows = await pool.query<{ id: number; name: string }>(
      'SELECT id, name FROM app.workflow ORDER BY name'
    );
    for (const row of workflows.rows.filter((r) => matches(r.name, q)).slice(0, LIMIT_PER_KIND)) {
      hits.push({
        kind: 'workflow',
        title: row.name,
        href: `/admin-global/workflows/${row.id}`,
      });
    }
  }

  return hits;
}
