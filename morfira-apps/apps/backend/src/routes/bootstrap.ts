import { Router } from 'express';
import { requireAuth, resolveLocale } from '../middleware/auth.js';
import { pool } from '../db/pool.js';
import { imZugang, zugaenglicheAppIds } from '../services/app-access.js';
import { menueFuer, sichtbareSeiten } from '../services/seitenrecht/sichtbar.js';
import { localizedPageMeta } from '../services/localized-text.js';

export const bootstrapRouter = Router();

/**
 * GET /api/bootstrap?appId=<n> — aggregates the three requests the app shell needs on
 * start (current user + app list + nav of the active app) into one round-trip (V4).
 * It only **bundles existing endpoints** — no extra business logic. A server-side
 * TTL cache is deliberately omitted (YAGNI; our queries are cheap). The
 * app list and the `nav` block respect the same rule as `/api/apps` and `/api/apps/:appId/nav`:
 * only apps the user may open (ADR 0299); `nav` is `null` for any other app.
 */
bootstrapRouter.get('/', requireAuth, async (req, res) => {
  const auth = req.auth!;
  const appIdRaw = req.query['appId'];
  const appId =
    typeof appIdRaw === 'string' && appIdRaw.trim() !== '' ? parseInt(appIdRaw, 10) : NaN;

  const appsResult = await pool.query(
    'SELECT id, slug, name, meta, is_active, system_key, created_at FROM app.application WHERE is_active = true ORDER BY name'
  );
  const zugaenglich = await zugaenglicheAppIds(auth);
  const apps = appsResult.rows
    .filter((row) => imZugang(zugaenglich, row['id'] as number))
    .map((row) => ({
      id: row['id'] as number,
      slug: row['slug'] as string,
      name: row['name'] as string,
      meta: row['meta'] as Record<string, unknown>,
      isActive: row['is_active'] as boolean,
      // Like `GET /api/apps`: a built-in part of Morfira (ADR 0450).
      ...(row['system_key'] ? { systemKey: row['system_key'] as string } : {}),
      createdAt: (row['created_at'] as Date).toISOString(),
    }));

  let nav: Array<Record<string, unknown>> | null = null;
  if (!isNaN(appId)) {
    // The same boundary as `requireAppAccess`: only the apps the user may open (ADR 0299).
    if (imZugang(zugaenglich, appId)) {
      const pagesResult = await pool.query(
        `SELECT id, slug, parent_id, meta, sort_order
         FROM app.application_page
         WHERE app_id = $1 AND is_active = true
         ORDER BY sort_order`,
        [appId]
      );
      // And the same boundary as `/nav`: only pages the user may see (ADR 0330), titles in the
      // reader's language (ADR 0026).
      const locale = resolveLocale(req);
      nav = menueFuer(
        pagesResult.rows.map((row) => ({
          id: row['id'] as number,
          slug: row['slug'] as string,
          parentId: row['parent_id'] as number | null,
          meta: localizedPageMeta(row['meta'], locale),
          sortOrder: row['sort_order'] as number,
        })),
        await sichtbareSeiten(appId, auth)
      );
    }
  }

  res.json({
    data: {
      user: {
        userId: auth.userId,
        username: auth.username,
        displayName: auth.displayName,
        domain: auth.domain,
        roles: auth.roles,
        isAdmin: auth.isAdmin,
      },
      apps,
      nav,
    },
  });
});
