import { pool } from '../db/pool.js';
import { pageTitleOrSlugSql } from './localized-text.js';
import { findCollectionUsages, type UsageObjectType } from './records/collection-usages.js';

/**
 * Usage search / impact analysis (ADR 0056): where is an app variable, a secret, a
 * record collection or an action referenced? Searches with LIKE patterns over the
 * JSONB text form of the configurations (page elements, actions, workflows, reports) —
 * deliberately text-based: tokens like `${app.KEY}` sit in arbitrarily deep strings, a
 * structured JSONB query cannot find them generically. Workflows are global
 * (cross-app, ADR 0019) and are searched without an app filter.
 */

export type UsageKind = 'variable' | 'secret' | 'collection' | 'action' | 'element' | 'workflow';

export const USAGE_KINDS: readonly UsageKind[] = [
  'variable',
  'secret',
  'collection',
  'action',
  'element',
  'workflow',
];

export interface Usage {
  objectType: 'ui_rule' | UsageObjectType;
  objectId: number;
  name: string;
  /** Only for elements/UI rules: page on which the object lies. */
  pageId?: number;
  pageName?: string;
  /** Only for collections: location in another app (via a grant). */
  appId?: number | null;
  appName?: string;
  /** Only for collections: instance-wide package — renaming does not carry it along. */
  manual?: boolean;
}

/** Neutralize LIKE special characters in the search key (pure, tested). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * LIKE pattern per kind (pure, tested). The JSONB text form puts a space after the
 * colon (`"collection": "kunden"`); the compact variant is searched as well (strings
 * that were stored as text). Numbers (actionId) get terminators against
 * prefix hits (5 ≠ 50).
 */
export function buildUsagePatterns(kind: UsageKind, key: string): string[] {
  const k = escapeLike(key);
  switch (kind) {
    case 'variable':
      return [`%\${app.${k}}%`];
    case 'secret':
      return [`%\${secret:db:${k}}%`, `%"db:${k}"%`];
    case 'collection':
      return [`%"collection": "${k}"%`, `%"collection":"${k}"%`];
    case 'action':
      return [
        `%"actionId": ${k},%`,
        `%"actionId": ${k}}%`,
        `%"actionId":${k},%`,
        `%"actionId":${k}}%`,
      ];
    case 'element':
      // The token form ends in `.` (field access) or `}` — protects against prefix hits
      // (`ref` ≠ `ref_2`); plus the UI rule reference fields (sourceRef/targetRef, quoted exactly).
      // Limit (advisory, ADR 0056): bare ref strings without context (e.g. resultMappings
      // values) cannot be distinguished from arbitrary strings on a text basis and escape it.
      return [
        `%\${page.elements.${k}.%`,
        `%\${page.elements.${k}}%`,
        `%"sourceRef": "${k}"%`,
        `%"sourceRef":"${k}"%`,
        `%"targetRef": "${k}"%`,
        `%"targetRef":"${k}"%`,
      ];
    case 'workflow':
      return [
        `%"workflowId": ${k},%`,
        `%"workflowId": ${k}}%`,
        `%"workflowId":${k},%`,
        `%"workflowId":${k}}%`,
      ];
  }
}

/**
 * The display name of a page as an SQL expression.
 *
 * `app.application_page` has **no** `name` column — the title lives in `meta` (convention as in
 * `quick-search.ts`). The two queries here read `p.name`, and because `findUsages` bundles its five
 * queries via a `Promise.all`, this one missing identifier dragged down the **whole**
 * usage search: every "Verwendung" (usage) dialog and every schema save (it measures via the
 * impact endpoint too) ended in `Internal server error`.
 *
 * A title may be an `$i18n` object (ADR 0026); `->>` turned that into raw JSON text. It is read in
 * the instance default language, otherwise the `slug` — a location without a readable name is no
 * location.
 */
const PAGE_TITLE_SQL = pageTitleOrSlugSql('p');

export async function findUsages(appId: number, kind: UsageKind, key: string): Promise<Usage[]> {
  // Collections: the rename run (ADR 0235) — it knows every place that carries the name
  // (also `targetCollection`, lookups, field references, SQL, stored queries, other apps).
  if (kind === 'collection') {
    return (await findCollectionUsages(pool, appId, key)).map<Usage>((u) => ({
      objectType: u.objectType,
      objectId: u.objectId,
      name: u.name,
      ...(u.pageId !== undefined ? { pageId: u.pageId } : {}),
      ...(u.pageName !== undefined ? { pageName: u.pageName } : {}),
      ...(u.appId !== appId ? { appId: u.appId, appName: u.appName ?? '' } : {}),
      ...(u.manual ? { manual: true } : {}),
    }));
  }
  const patterns = buildUsagePatterns(kind, key);
  const [elements, actions, workflows, reports, uiRules] = await Promise.all([
    pool.query<{
      id: number;
      ref_name: string | null;
      element_type: string;
      page_id: number;
      page_name: string;
    }>(
      `SELECT e.id, e.ref_name, e.element_type, p.id AS page_id, ${PAGE_TITLE_SQL} AS page_name
       FROM app.application_page_element e
       JOIN app.application_page p ON p.id = e.page_id
       WHERE e.app_id = $1
         AND (e.config::text LIKE ANY($2) OR COALESCE(e.data_source::text, '') LIKE ANY($2))
       ORDER BY page_name, e.id`,
      [appId, patterns]
    ),
    pool.query<{ id: number; name: string }>(
      `SELECT id, name FROM app.application_action
       WHERE app_id = $1 AND config::text LIKE ANY($2) ORDER BY name`,
      [appId, patterns]
    ),
    pool.query<{ id: number; name: string }>(
      `SELECT id, name FROM app.workflow WHERE config::text LIKE ANY($1) ORDER BY name`,
      [patterns]
    ),
    pool.query<{ id: number; name: string }>(
      `SELECT id, name FROM app.application_report
       WHERE app_id = $1 AND config::text LIKE ANY($2) ORDER BY name`,
      [appId, patterns]
    ),
    // UI rules reference elements via sourceRef/targetRef — a main location for kind=element.
    pool.query<{ id: number; name: string | null; page_id: number; page_name: string }>(
      `SELECT r.id, r.rule->>'name' AS name, p.id AS page_id, ${PAGE_TITLE_SQL} AS page_name
       FROM app.application_page_ui_rule r
       JOIN app.application_page p ON p.id = r.page_id
       WHERE r.app_id = $1 AND r.rule::text LIKE ANY($2)
       ORDER BY page_name, r.id`,
      [appId, patterns]
    ),
  ]);

  return [
    ...elements.rows.map<Usage>((r) => ({
      objectType: 'element',
      objectId: r.id,
      name: r.ref_name ?? r.element_type,
      pageId: r.page_id,
      pageName: r.page_name,
    })),
    ...actions.rows.map<Usage>((r) => ({ objectType: 'action', objectId: r.id, name: r.name })),
    ...workflows.rows.map<Usage>((r) => ({ objectType: 'workflow', objectId: r.id, name: r.name })),
    ...reports.rows.map<Usage>((r) => ({ objectType: 'report', objectId: r.id, name: r.name })),
    ...uiRules.rows.map<Usage>((r) => ({
      objectType: 'ui_rule',
      objectId: r.id,
      name: r.name ?? `#${r.id}`,
      pageId: r.page_id,
      pageName: r.page_name,
    })),
  ];
}
