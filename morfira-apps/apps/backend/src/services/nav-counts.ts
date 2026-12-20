import type { ContextTree } from '@morfira/types';
import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { scopedPageElements } from './app-scope.js';
import { istSichtbar, type Seitensicht } from './seitenrecht/sichtbar.js';
import { runDataSourceQuery } from './data-source.js';
import { applyPageInitialValues } from './element-initial-values.js';

/**
 * Counter on the menu entry of an app page (ADR 0192).
 *
 * The admin groups have shown where something needs doing since ADR 0098 (open access requests,
 * alarms) — the pages of an app could not. In the Knowledge app a draft was waiting in the “Inbox”,
 * and nobody saw it without opening the page.
 *
 * A page names one of **its** elements in `meta.navCount.element`; what is counted are the rows
 * that its saved data source delivers. The source never comes from the request (rule 21d) —
 * only the element's name is in the page, and the element is checked against the app
 * (`scopedPageElements`). Counting happens in the user's context, so only what they may see anyway.
 */

/** The ref name of the counting element from the page meta — or `null` (pure). */
export function navCountElement(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const navCount = (meta as Record<string, unknown>)['navCount'];
  if (!navCount || typeof navCount !== 'object') return null;
  const element = (navCount as Record<string, unknown>)['element'];
  return typeof element === 'string' && element.trim() !== '' ? element.trim() : null;
}

/**
 * Row count per page (`pageId → count`). Pages without a counter, without a matching element or with
 * a failed source are missing from the result — a menu then shows no counter instead of a wrong one.
 */
export async function computeNavCounts(
  appId: number,
  baseContext: ContextTree,
  isAdmin: boolean,
  sicht: Seitensicht
): Promise<Record<number, number>> {
  const pages = await pool.query<{ id: number; meta: unknown }>(
    `SELECT id, meta FROM app.application_page
      WHERE app_id = $1 AND is_active = true AND meta ? 'navCount'`,
    [appId]
  );
  const counts: Record<number, number> = {};
  // Only pages the user may see (ADR 0330) — a counter would otherwise reveal what lies there.
  await Promise.all(
    pages.rows
      .filter((page) => istSichtbar(sicht, page.id))
      .map(async (page) => {
        const ref = navCountElement(page.meta);
        if (!ref) return;
        try {
          const element = (await scopedPageElements(appId, page.id, sicht)).find(
            (e) => e.ref_name === ref
          );
          if (!element?.data_source) return;
          // A separate context per page: defaults of its input elements (ADR 0161) apply only there.
          const context = structuredClone(baseContext);
          context.page.PAGE_ID = page.id;
          await applyPageInitialValues(context, appId, page.id, sicht);
          const { rows } = await runDataSourceQuery(element.data_source, context, isAdmin);
          if (rows) counts[page.id] = rows.length;
        } catch (err) {
          logger.warn({ err, appId, pageId: page.id }, 'nav count failed');
        }
      })
  );
  return counts;
}
