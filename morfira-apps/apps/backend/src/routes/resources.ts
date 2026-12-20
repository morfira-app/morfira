import { Router } from 'express';
import type { Response } from 'express';

import { pool } from '../db/pool.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { requireAppAccess } from '../middleware/rbac.js';
import { dateinameFuerDownload } from '../services/http-connectors/image-path.js';
import { readResource, servesInline } from '../services/resource-storage.js';

/**
 * Serving stored resource bytes (R5) — **two paths with different protection**
 * (audit finding S-03).
 *
 * Before, there was only `GET /:appId/:id` **without auth**, justified with "static assets, not secrets".
 * For an app logo that is true. But the end-user upload (`POST /apps/:appId/resources`) writes
 * into the same table — including scanned invoices of the OCR chain (ADR 0033). And the `id` is
 * a running number: `/1/1`, `/1/2`, … downloads all uploads of all apps anonymously.
 *
 * The core of the problem is not "without auth", but **enumerable** without auth. An `<img src>`
 * cannot send an `Authorization` header (token transport is deliberately bearer-only, so that auth
 * has no CSRF vector), and images in pages and tables come from data columns — those must
 * keep working. Therefore:
 *
 * - **`/:appId/by-name/:storedName`** — without auth, but via the **unguessable** storage name
 *   (`randomUUID()`, 122 bits of entropy). The path for everything a browser loads as `<img>`/`<a>`.
 *   Honest limit: whoever has the address gets the bytes — a capability URL. It cannot be
 *   guessed or enumerated, but it can be passed on. Hence `Cache-Control: private`: the
 *   address is the key, a shared proxy should not keep the bytes for others.
 * - **`/:appId/:id`** — the old, enumerable address. It stays because it appears in existing records
 *   and element configs, but now requires sign-in **and** access to exactly this app.
 *   That kills the enumeration: without sign-in no bytes, with sign-in only your own apps.
 *
 * Upload/list/delete stay role-bound as before (`admin/data.ts`, `apps.ts`).
 */
export const resourcesRouter = Router();

function intParam(raw: string | string[] | undefined): number {
  return parseInt(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''), 10);
}

function strParam(raw: string | string[] | undefined): string {
  return (Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')).trim();
}

interface ResourceRow {
  stored_name: string;
  mime_type: string;
  filename: string;
}

async function serveBytes(res: Response, appId: number, row: ResourceRow | undefined) {
  if (!row) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
  let bytes: Buffer;
  try {
    bytes = await readResource(appId, row.stored_name);
  } catch {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource file missing');
  }
  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  // Only images, PDF and text does the browser show in the window; everything else — above all XML from the
  // inbox, that is from a foreign sender — comes as a download and is never interpreted
  // (ADR 0312). helmet sets `nosniff` anyway; it is stated here because the rule depends on it.
  if (!servesInline(row.mime_type)) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${dateinameFuerDownload(row.filename, row.stored_name)}"`
    );
  } else {
    // Also in the window with names: whoever loads the file through the UI (ADR 0320) would otherwise
    // save it under the storage name (`<uuid>.pdf`).
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${dateinameFuerDownload(row.filename, row.stored_name)}"`
    );
  }
  res.send(bytes);
}

// Capability path: unguessable storage name, without auth — so that `<img src>` works. **Except** for
// retained files (ADR 0320): an invoice that is retained for eight years is not an image for
// a page, and its link must not belong for eight years to everyone who has seen it once. It
// exists only signed in and with access to the app — the UI loads such links with a token.
resourcesRouter.get(
  '/:appId/by-name/:storedName',
  async (req, res, next) => {
    const appId = intParam(req.params['appId']);
    const storedName = strParam(req.params['storedName']);
    // Only the bare name: a path component here would be a traversal attempt, not a storage name.
    if (isNaN(appId) || !storedName || storedName.includes('/') || storedName.includes('\\')) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or resource name');
    }
    const found = await pool.query<ResourceRow & { aufbewahrt: boolean }>(
      `SELECT stored_name, mime_type, filename,
              coalesce(retain_until >= app.collection_schutz_heute(), false) AS aufbewahrt
         FROM app.application_resource
        WHERE stored_name = $1 AND app_id = $2`,
      [storedName, appId]
    );
    res.locals['resource'] = found.rows[0];
    next();
  },
  (req, res, next) =>
    (res.locals['resource'] as { aufbewahrt?: boolean } | undefined)?.aufbewahrt
      ? requireAuth(req, res, next)
      : next(),
  (req, res, next) =>
    (res.locals['resource'] as { aufbewahrt?: boolean } | undefined)?.aufbewahrt
      ? requireAppAccess(req, res, next)
      : next(),
  async (req, res) => {
    await serveBytes(
      res,
      intParam(req.params['appId']),
      res.locals['resource'] as ResourceRow | undefined
    );
  }
);

// Old path via the running id — since ADR 0331 **for global admins only**. The UI
// does not use it (it links the storage name), and through a countable identifier every
// app member got every file of the app, past every page and every page permission (spike V1, L21).
resourcesRouter.get('/:appId/:id', requireAuth, requireAdmin, async (req, res) => {
  const appId = intParam(req.params['appId']);
  const id = intParam(req.params['id']);
  if (isNaN(appId) || isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or id');

  const found = await pool.query<ResourceRow>(
    `SELECT stored_name, mime_type, filename FROM app.application_resource
     WHERE id = $1 AND app_id = $2`,
    [id, appId]
  );
  await serveBytes(res, appId, found.rows[0]);
});
