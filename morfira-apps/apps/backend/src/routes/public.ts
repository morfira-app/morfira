import { Router } from 'express';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { getBranding } from '../services/instance-settings.js';
import { loadPage } from '../services/page-service.js';
import { runDataSourceQuery } from '../services/data-source.js';
import { describeDataSourceError } from '../services/data-sources/error-report.js';
import { visibleRangeFor } from '../services/data-sources/visible-range.js';
import { reportsTruncation } from '../services/data-sources/truncation.js';
import { applyFunctionColumns } from '../services/table-function-columns.js';
import { scopedPageElements } from '../services/app-scope.js';
import {
  menueFuer,
  oeffentlichSichtbareSeiten,
  pruefeSeite,
} from '../services/seitenrecht/sichtbar.js';
import { applyAppVariables } from '../services/app-variables.js';
import { buildSystemContextTree } from '../services/context.js';
import { assertFeatureEnabled } from '../services/feature-flags.js';
import { applyPageInitialValues } from '../services/element-initial-values.js';
import { localizedPageMeta } from '../services/localized-text.js';
import { resolveLocale } from '../middleware/auth.js';
import type { ElementValue, DataSourceError } from '@morfira/types';

/**
 * Public, **anonymous read-only** access to apps that are opted in as `is_public` (C1).
 * Deliberately a **separate** router (no requireAuth) with a narrowly drawn surface: app meta, nav,
 * page load and resolve — nothing more. There is **no** public write path, no actions,
 * no workflows, no admin, no record write, no upload, no AI. Resolution always uses
 * `isAdmin = false` (no privileged token/raw SQL resolution) and `enforceReadOnly = true`
 * (DB-side READ-ONLY guarantee). Every endpoint checks `is_public` first — unmarked apps
 * are invisible here (404), there is no RBAC bypass for them.
 */
export const publicRouter = Router();

function parseId(raw: string | string[] | undefined): number {
  return parseInt(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''), 10);
}

function strParam(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

interface PublicApp {
  id: number;
  slug: string;
  name: string;
  meta: Record<string, unknown>;
}

/** Loads a public, active app or throws 404 — the single gate for every public endpoint. */
async function requirePublicApp(appId: number): Promise<PublicApp> {
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  // Instance-wide module switch: if "public apps" is switched off, the entire
  // anonymous surface is closed (the only gate of every public route — no scattered check).
  await assertFeatureEnabled('publicApps');
  const res = await pool.query(
    `SELECT id, slug, name, meta FROM app.application
     WHERE id = $1 AND is_active = true AND is_public = true`,
    [appId]
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'No public app with that id');
  return {
    id: row['id'] as number,
    slug: row['slug'] as string,
    name: row['name'] as string,
    meta: (row['meta'] as Record<string, unknown>) ?? {},
  };
}

/**
 * Anonymous context tree for the public path: no user, never admin. The language comes from the
 * request like on the authenticated path, so `$i18n` content reaches an outsider in theirs.
 */
function publicContext(app: PublicApp, locale: string) {
  return buildSystemContextTree({
    appId: app.id,
    appName: app.name,
    username: 'anonymous',
    locale,
  });
}

/**
 * GET /api/public/apps/:appId — public app metadata (used by the public viewer shell).
 *
 * Since ADR 0094 it also returns the **instance default** of the appearance: without it the
 * public view would lack the lower half of the cascade, and the very page an
 * outsider sees would be the only unbranded one. What is disclosed is colors, type
 * and table style — the same kind of information as logo and system name, which are long public.
 */
publicRouter.get('/apps/:appId', async (req, res) => {
  const app = await requirePublicApp(parseId(req.params['appId']));
  const { appearance } = await getBranding();
  res.json({
    data: { id: app.id, slug: app.slug, name: app.name, meta: app.meta, appearance },
  });
});

// GET /api/public/apps/:appId/nav — navigation of a public app, titles in the reader's language.
publicRouter.get('/apps/:appId/nav', async (req, res) => {
  const app = await requirePublicApp(parseId(req.params['appId']));
  const locale = resolveLocale(req);
  const result = await pool.query(
    `SELECT id, slug, parent_id, meta, sort_order
     FROM app.application_page
     WHERE app_id = $1 AND is_active = true
     ORDER BY sort_order`,
    [app.id]
  );
  // A page with a page permission is never public (ADR 0330) — anonymously nobody has a role.
  res.json({
    data: menueFuer(
      result.rows.map((row) => ({
        id: row['id'] as number,
        slug: row['slug'] as string,
        parentId: row['parent_id'] as number | null,
        meta: localizedPageMeta(row['meta'], locale),
        sortOrder: row['sort_order'] as number,
      })),
      await oeffentlichSichtbareSeiten(app.id)
    ),
  });
});

// GET /api/public/apps/:appId/pages/:slug — load a public page with its data (anonymous, read-only).
publicRouter.get('/apps/:appId/pages/:slug', async (req, res) => {
  const app = await requirePublicApp(parseId(req.params['appId']));
  const slug = strParam(req.params['slug']);
  if (!slug) throw new AppError(400, 'BAD_REQUEST', 'Invalid slug');
  const context = publicContext(app, resolveLocale(req));
  context.params = req.query as Record<string, string>;
  await applyAppVariables(context, app.id);
  // Like the authenticated viewer: catch up deferrable sources instead of blocking —
  // the public `/resolve` (below) carries the path (ADR 0097).
  const data = await loadPage(app.id, slug, context, false, false, {
    deferSlowSources: true,
    sicht: await oeffentlichSichtbareSeiten(app.id),
  });
  res.json({ data });
});

// POST /api/public/apps/:appId/pages/:pageId/resolve — re-resolve element data sources (read-only).
publicRouter.post('/apps/:appId/pages/:pageId/resolve', async (req, res) => {
  const app = await requirePublicApp(parseId(req.params['appId']));
  const pageId = parseId(req.params['pageId']);
  if (isNaN(pageId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid pageId');

  const body = req.body as {
    elementIds?: number[];
    elements?: Record<string, ElementValue>;
    params?: Record<string, string>;
    flow?: Record<string, string>;
  };

  // Page permission first (ADR 0330): a page with roles is never public.
  const sicht = await oeffentlichSichtbareSeiten(app.id);
  pruefeSeite(sicht, pageId);

  const context = publicContext(app, resolveLocale(req));
  context.page.PAGE_ID = pageId;
  await applyAppVariables(context, app.id);
  if (body.elements) Object.assign(context.page.elements, body.elements);
  if (body.params) Object.assign(context.params, body.params);
  if (body.flow) Object.assign(context.flow, body.flow);
  // Defaults of the input elements — read through **this** app, like everything here (ADR 0161).
  await applyPageInitialValues(context, app.id, pageId, sicht);

  // The page belongs to this app? (guard against resolving another app's page through a public
  // app) — the same join as in the authenticated path, since ADR 0097 through the ONE place
  // `scopedPageElements` (also returns `config` for the function columns).
  const elemRows = await scopedPageElements(app.id, pageId, sicht, body.elementIds);

  const resolvedData: Record<number, unknown[]> = {};
  const errors: Record<number, DataSourceError> = {};
  const truncated: Record<number, number> = {};
  await Promise.all(
    elemRows.map(async (el) => {
      try {
        // isAdmin=false + enforceReadOnly=true → no privileged tokens, DB-enforced read-only.
        // A server-paging table fetches only the first page on load — like page load and
        // `/resolve` (ADR 0443, A-M2; second round reviewer N7).
        const { rows, truncatedAt } = await runDataSourceQuery(
          el.data_source,
          context,
          false,
          false,
          true,
          false,
          visibleRangeFor(el, context),
          !reportsTruncation(el)
        );
        if (truncatedAt && reportsTruncation(el)) truncated[el.id] = truncatedAt;
        if (rows) {
          // As with page load (ADR 0073): function columns write their value into the
          // rows. Without this step, deferred `api` elements (ADR 0097) would arrive on
          // public pages without their computed columns.
          await applyFunctionColumns(el.config ?? {}, rows, app.id);
          resolvedData[el.id] = rows;
        }
      } catch (err) {
        // As in the authenticated path (ADR 0112). `isAdmin` is always false here: on a
        // public page there is nobody to whom the plaintext of a foreign location would be due.
        console.warn(`Public resolve: element ${el.id} error:`, err);
        errors[el.id] = describeDataSourceError(err, false);
      }
    })
  );

  res.json({
    data: resolvedData,
    ...(Object.keys(errors).length > 0 ? { errors } : {}),
    truncated,
  });
});
