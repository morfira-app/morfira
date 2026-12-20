import { Router } from 'express';
import type { PoolClient } from 'pg';
import {
  buildContextTree,
  AppError,
  pool,
  queryReadOnly,
  resolveTokens,
  parseId,
  audit,
} from './shared.js';
import type { PageMeta, PageLayout, DataSource, ElementValue } from './shared.js';
import { assertNotStale } from '../../services/collab/concurrency.js';
import {
  assertOperationSourcesResolvable,
  quellenDerElemente,
} from '../../services/http-connectors/operation-refs.js';
import { inspectViewSource } from '@morfira/builder-shared';
import { runDataSourceQuery } from '../../services/data-source.js';
import { applyAppVariables } from '../../services/app-variables.js';
// The same helper the bundle transfer uses (ADR 0133): it knows `children` **and** the
// nested forms `tabs[].children` and `steps[].children`.
import { remapElementChildren } from '../../services/app-transfer.js';
import { pruefeSeitenIcon, pruefeSeitenIconGegen } from '../../services/seiten-icon.js';
import { cockpitPageRequestSchema } from '@morfira/zod-schemas';
import { generateCockpitPage, proposeCockpitPage } from '../../services/agenten-cockpit-seite.js';
import { betriebsSprache, spracheVon } from '../../services/texte/index.js';

/** The texts a generator writes are the builder's — in their language, else the instance's. */
async function spracheDesBauers(username: string): Promise<string> {
  try {
    return await spracheVon(username);
  } catch {
    return betriebsSprache();
  }
}

export const pagesRouter = Router();

// The agent cockpit as a page (ADR 0594): first `GET` — title, a free address and pages that
// already carry the overview —, then `POST`. The page is built from ordinary elements and the
// agent data sources (`services/agenten-cockpit-seite.ts`); afterwards it is edited like any page.
pagesRouter.get('/apps/:appId/agenten-cockpit-seite', async (req, res) => {
  const appId = parseId(req.params['appId']);
  res.json({ data: await proposeCockpitPage(appId, await spracheDesBauers(req.auth!.username)) });
});

pagesRouter.post('/apps/:appId/agenten-cockpit-seite', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const parsed = cockpitPageRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues.map((i) => i.message).join(' ')
    );
  }
  const created = await generateCockpitPage(appId, {
    ...parsed.data,
    sprache: await spracheDesBauers(req.auth!.username),
  });
  await audit({
    appId,
    username: req.auth!.username,
    action: 'create',
    objectType: 'application_page',
    objectId: created.pageId,
    after: { agentenCockpit: true, slug: created.slug },
  });
  res.status(201).json({ data: { id: created.pageId, slug: created.slug } });
});

// Tests the query as currently typed in the editor (not the persisted version),
// so it works for unsaved/temp elements too. Admin-only; results capped + timed out.
pagesRouter.post('/test-query', async (req, res) => {
  const body = req.body as {
    appId?: number;
    pageId?: number;
    query?: string;
    params?: Record<string, string>;
    elements?: Record<string, ElementValue>;
  };

  if (!body.query || !body.query.trim()) {
    throw new AppError(400, 'BAD_REQUEST', 'query is required');
  }

  const context = buildContextTree(req, { appId: body.appId ?? 0, appName: '' });
  if (body.pageId) context.page.PAGE_ID = body.pageId;
  if (body.elements) Object.assign(context.page.elements, body.elements);
  if (body.params) Object.assign(context.params, body.params);

  // Admins may use raw-SQL token syntax
  const resolved = resolveTokens(body.query, context, true);

  try {
    // Read-only and with a transaction-local timeout (ADR 0176). Before, the probe ran on a
    // write-capable pool connection and set `SET statement_timeout = 5000` there — without
    // resetting it: the connection went back to the pool with 5 s instead of 30 s, and every later
    // request that got it aborted earlier. A probe should show, not write — a
    // `DELETE` CTE in the editor test would otherwise have taken effect immediately. (The DB console also only reads,
    // ADR 0036.) The editor now tries out SQL via `test-data-source`, which knows the connection;
    // this route remains for existing callers.
    // As the role of the chosen app (ADR 0216); without an app as `app_reader`.
    const result = await queryReadOnly(resolved, [], 5000, { appId: body.appId ?? null });
    const rows = result.rows.slice(0, 10);
    const columns = rows.length > 0 ? Object.keys(rows[0] as Record<string, unknown>) : [];
    res.json({
      data: {
        columns,
        rows,
        rowCount: result.rowCount,
        truncated: result.rowCount > 10,
      },
    });
  } catch (err) {
    throw new AppError(400, 'QUERY_ERROR', err instanceof Error ? err.message : 'Query failed');
  }
});

/**
 * POST /api/admin/test-data-source — runs the data source that is **currently in the editor**
 * (not the saved one) and reports back what came out (ADR 0115).
 *
 * The SQL branch has always had this (`test-query`); no other source did. For an
 * `api` source that is the difference between “I see the address, the status and the first
 * rows” and “I save, open the page and guess”. The information needed for this has long
 * existed — `collectDebug` returns address, duration, row count and the error text (phase 13); it
 * only lacked a UI.
 *
 * Admin-only like the whole router, read-only enforced, rows capped.
 */
pagesRouter.post('/test-data-source', async (req, res) => {
  const body = req.body as {
    appId?: number;
    pageId?: number;
    dataSource?: Record<string, unknown>;
    params?: Record<string, string>;
    elements?: Record<string, ElementValue>;
  };

  if (!body.dataSource || typeof body.dataSource !== 'object') {
    throw new AppError(400, 'BAD_REQUEST', 'dataSource is required');
  }

  const context = buildContextTree(req, { appId: body.appId ?? 0, appName: '' });
  if (body.pageId) context.page.PAGE_ID = body.pageId;
  if (body.elements) Object.assign(context.page.elements, body.elements);
  if (body.params) Object.assign(context.params, body.params);
  await applyAppVariables(context, body.appId ?? 0);

  // `collectDebug` catches the error instead of throwing it — for a test run the error text
  // is the result, not the abort.
  // Without a cache (ADR 0115/0143): a test run should show the **remote end**, not
  // a copy from earlier. That is now an explicit intention instead of a side effect of
  // `collectDebug`.
  const result = await runDataSourceQuery(body.dataSource, context, true, true, true, true);
  const rows = (result.rows ?? []).slice(0, 10);
  const columns =
    rows.length > 0 && rows[0] && typeof rows[0] === 'object'
      ? Object.keys(rows[0] as Record<string, unknown>)
      : [];

  res.json({
    data: {
      columns,
      rows,
      rowCount: result.rows?.length ?? 0,
      truncated: (result.rows?.length ?? 0) > rows.length,
      // A source that had nothing to query (unresolved token) is no error — it is
      // the answer “an input is still missing here”. The editor says that differently from “broken”.
      pending: result.rows === null && !result.debug?.error,
      ...(result.debug ? { debug: result.debug } : {}),
    },
  });
});

// ── Config Schema ─────────────────────────────────────────────────────────────

/**
 * GET /api/admin/config-schema?scopes=element.table,element.kpi — several scopes in one call.
 *
 * The live linter needs the schemas of **all** element types of the open page to check the
 * interactions declared in the schema (ADR 0072). Loaded individually that would be one fetch
 * per type, just to compute a warning.
 */
const MAX_SCHEMA_SCOPES = 50;

pagesRouter.get('/config-schema', async (req, res) => {
  const raw = req.query['scopes'];
  const scopes = (typeof raw === 'string' ? raw.split(',') : [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_SCHEMA_SCOPES);
  if (scopes.length === 0) throw new AppError(400, 'BAD_REQUEST', 'scopes required');

  const result = await pool.query(
    'SELECT id, scope, field_key, definition, sort_order FROM app.config_schema WHERE scope = ANY($1) ORDER BY scope, sort_order',
    [scopes]
  );

  const byScope: Record<string, unknown[]> = {};
  for (const scope of scopes) byScope[scope] = [];
  for (const row of result.rows) {
    (byScope[(row as { scope: string }).scope] ??= []).push(row);
  }
  res.json({ data: byScope });
});

// GET /api/admin/config-schema/:scope
pagesRouter.get('/config-schema/:scope', async (req, res) => {
  const scope = Array.isArray(req.params['scope']) ? req.params['scope'][0] : req.params['scope'];
  if (!scope) throw new AppError(400, 'BAD_REQUEST', 'scope required');

  const result = await pool.query(
    'SELECT id, scope, field_key, definition, sort_order FROM app.config_schema WHERE scope = $1 ORDER BY sort_order',
    [scope]
  );

  res.json({ data: result.rows });
});

// ── Pages (Editor) ────────────────────────────────────────────────────────────

// GET /api/admin/pages/:pageId — load page for editor (no SQL execution)
pagesRouter.get('/pages/:pageId', async (req, res) => {
  const pageId = parseId(req.params['pageId']);

  const [pageRes, elemRes, layoutRes] = await Promise.all([
    pool.query('SELECT * FROM app.application_page WHERE id = $1', [pageId]),
    pool.query(
      'SELECT * FROM app.application_page_element WHERE page_id = $1 AND is_active = true ORDER BY sort_order',
      [pageId]
    ),
    pool.query('SELECT breakpoint, layout FROM app.application_page_layout WHERE page_id = $1', [
      pageId,
    ]),
  ]);

  if (pageRes.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Page not found');

  const row = pageRes.rows[0] as Record<string, unknown>;
  const elements = elemRes.rows.map(mapElement);

  const defaultLayout: PageLayout = { version: 3, gridCols: 12, rowHeight: 60, gap: 8, items: [] };
  const layoutByBreakpoint = new Map<string, PageLayout>();
  for (const lr of layoutRes.rows) {
    layoutByBreakpoint.set(lr['breakpoint'] as string, lr['layout'] as PageLayout);
  }
  const layout = layoutByBreakpoint.get('default') ?? defaultLayout;
  const tablet = layoutByBreakpoint.get('tablet');
  const mobile = layoutByBreakpoint.get('mobile');

  res.json({
    data: {
      page: {
        id: row['id'],
        app_id: row['app_id'],
        slug: row['slug'],
        parent_id: row['parent_id'],
        meta: row['meta'],
        is_active: row['is_active'],
        sort_order: row['sort_order'],
        updated_at: row['updated_at'],
      },
      elements,
      layout,
      breakpointLayouts: {
        ...(tablet ? { tablet } : {}),
        ...(mobile ? { mobile } : {}),
      },
    },
  });
});

// PUT /api/admin/pages/:pageId — full replace (CP-4.8)
pagesRouter.put('/pages/:pageId', async (req, res) => {
  const pageId = parseId(req.params['pageId']);
  const body = req.body as PageContent & {
    /** Concurrency token: the `updated_at` that the editor saw on loading (option 1). */
    baseUpdatedAt?: string;
  };

  if (!body.meta || !Array.isArray(body.elements) || !body.layout) {
    throw new AppError(400, 'BAD_REQUEST', 'meta, elements, and layout are required');
  }

  // A release for the user assistant is checked on saving, not only on reading:
  // its failure cases are silent (a view without a field limit discards filters without comment and
  // returns the full set), so nobody would notice. The error names the building block and the reason.
  for (const el of body.elements) {
    if (!el.data_source?.assistant?.enabled) continue;
    const { blockers } = inspectViewSource(el.data_source, el.config);
    if (blockers.length > 0) {
      throw new AppError(
        400,
        'ASSISTANT_VIEW_INVALID',
        `Element '${el.ref_name ?? el.element_type}': ${blockers.map((b) => b.code).join(', ')}`
      );
    }
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Load page to verify it exists + get app_id; FOR UPDATE locks the row for the conflict
    //    check (option 1): if someone else has saved since loading, the save aborts with 409.
    const pageRow = await client.query(
      'SELECT app_id, updated_at FROM app.application_page WHERE id = $1 FOR UPDATE',
      [pageId]
    );
    if (pageRow.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Page not found');
    const appId = pageRow.rows[0]['app_id'] as number;
    // A newly set menu icon must exist (ADR 0496); an already saved one stays saveable.
    await pruefeSeitenIconGegen(body.meta, async () => {
      const r = await client.query('SELECT meta FROM app.application_page WHERE id = $1', [pageId]);
      return r.rows[0]?.['meta'] ?? null;
    });
    assertNotStale(pageRow.rows[0]['updated_at'] as Date, body.baseUpdatedAt);
    // A data source pointing to a missing or not purely reading operation is not saved
    // (ADR 0443) — the same linter as in the problems panel; the runtime checks the effect again.
    await assertOperationSourcesResolvable(quellenDerElemente(body.elements), appId, {
      db: client,
    });

    // 2. Update page meta (RETURNING the new updated_at → the editor updates its
    //    concurrency token, otherwise the directly following save by the same user would wrongly 409).
    const metaRes = await client.query<{ updated_at: Date }>(
      'UPDATE app.application_page SET meta = $1, updated_at = NOW() WHERE id = $2 RETURNING updated_at',
      [JSON.stringify(body.meta), pageId]
    );
    const newUpdatedAt = metaRes.rows[0]!.updated_at;

    // 3.–6. Write elements, container children and layouts — the same path as when restoring
    //    a version (`writePageContent`), so that both yield the same page.
    const written = await writePageContent(client, pageId, appId, {
      meta: body.meta,
      elements: body.elements,
      layout: body.layout,
      ...(body.breakpointLayouts ? { breakpointLayouts: body.breakpointLayouts } : {}),
    });

    // 7./8. Fassung ablegen
    const nextVersion = await recordPageVersion(
      client,
      pageId,
      written.snapshot,
      req.auth!.username
    );

    await client.query('COMMIT');

    // Return saved page with real element IDs
    const savedRes = await pool.query(
      'SELECT * FROM app.application_page_element WHERE page_id = $1 ORDER BY sort_order',
      [pageId]
    );

    // The response carries the **complete** saved state — also the breakpoint layouts with
    // their real IDs. Without it the editor could not update its query cache and would keep
    // the virtual IDs from before the save in tablet/mobile (from the second save on dead references).
    res.json({
      data: {
        elements: savedRes.rows.map(mapElement),
        layout: written.layout,
        breakpointLayouts: written.breakpointLayouts,
        version: nextVersion,
        updated_at: newUpdatedAt,
      },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ── Pages List / CRUD ─────────────────────────────────────────────────────────

// GET /api/admin/apps/:appId/pages
pagesRouter.get('/apps/:appId/pages', async (req, res) => {
  const appId = parseId(req.params['appId']);

  const result = await pool.query(
    `SELECT id, slug, parent_id, meta, is_active, sort_order
     FROM app.application_page WHERE app_id = $1 ORDER BY sort_order`,
    [appId]
  );

  res.json({ data: result.rows });
});

// POST /api/admin/apps/:appId/pages — create new page
pagesRouter.post('/apps/:appId/pages', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { slug, meta } = req.body as { slug: string; meta: PageMeta };

  if (!slug || !meta?.title) {
    throw new AppError(400, 'BAD_REQUEST', 'slug and meta.title are required');
  }
  pruefeSeitenIcon(meta);

  const result = await pool.query(
    'INSERT INTO app.application_page (app_id, slug, meta) VALUES ($1, $2, $3) RETURNING id, slug, meta, sort_order',
    [appId, slug, JSON.stringify(meta)]
  );

  res.status(201).json({ data: result.rows[0] });
});

// PATCH /api/admin/apps/:appId/pages/reorder — sort order + optional parent_id (menu nesting).
// `parent_id` is included only when the key is present on an item, so a plain reorder still works.
pagesRouter.patch('/apps/:appId/pages/reorder', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { order } = req.body as {
    order?: Array<{ id: number; sort_order: number; parent_id?: number | null }>;
  };

  if (!Array.isArray(order)) throw new AppError(400, 'BAD_REQUEST', 'order must be an array');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const item of order) {
      if ('parent_id' in item) {
        // A page may not be its own parent; the tree depth is bounded client-side.
        const parentId = item.parent_id === item.id ? null : (item.parent_id ?? null);
        await client.query(
          'UPDATE app.application_page SET sort_order = $1, parent_id = $2 WHERE id = $3 AND app_id = $4',
          [item.sort_order, parentId, item.id, appId]
        );
      } else {
        await client.query(
          'UPDATE app.application_page SET sort_order = $1 WHERE id = $2 AND app_id = $3',
          [item.sort_order, item.id, appId]
        );
      }
    }
    await client.query('COMMIT');
    res.json({ data: { updated: order.length } });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
});

// PATCH /api/admin/pages/:pageId/meta
pagesRouter.patch('/pages/:pageId/meta', async (req, res) => {
  const pageId = parseId(req.params['pageId']);
  const { meta, isActive } = req.body as { meta?: Record<string, unknown>; isActive?: boolean };

  const sets: string[] = [];
  const values: unknown[] = [];

  if (meta !== undefined) {
    // Until ADR 0496 this path saved every icon unchecked — a wrong name showed nothing in the menu.
    await pruefeSeitenIconGegen(meta, async () => {
      const r = await pool.query<{ meta: unknown }>(
        'SELECT meta FROM app.application_page WHERE id = $1',
        [pageId]
      );
      return r.rows[0]?.meta ?? null;
    });
    sets.push(`meta = $${values.length + 1}`);
    values.push(JSON.stringify(meta));
  }
  if (isActive !== undefined) {
    sets.push(`is_active = $${values.length + 1}`);
    values.push(isActive);
  }

  if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'Nothing to update');

  values.push(pageId);
  const result = await pool.query(
    `UPDATE app.application_page SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length} RETURNING id, slug, meta, is_active`,
    values
  );

  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Page not found');
  res.json({ data: result.rows[0] });
});

// DELETE /api/admin/pages/:pageId — hard delete: removes the page and everything that hangs on it.
// The DB cleans up itself (element/layout/UI rule/version via `page_id`, **subpages via
// `parent_id`** — all ON DELETE CASCADE, migration 039); the UI therefore names the subpages
// in the follow-up question. Deactivating (“stays, is just no longer shown”) is a different operation
// and runs via PATCH /pages/:pageId/meta { isActive: false } — as with apps (PUT isActive).
pagesRouter.delete('/pages/:pageId', async (req, res) => {
  const pageId = parseId(req.params['pageId']);

  const found = await pool.query<{ app_id: number; slug: string; meta: PageMeta }>(
    'SELECT app_id, slug, meta FROM app.application_page WHERE id = $1',
    [pageId]
  );
  const page = found.rows[0];
  if (!page) throw new AppError(404, 'NOT_FOUND', 'Page not found');

  // Log before deleting, as long as the row (and with it the app_id) still exists —
  // the entry is afterwards the only proof that the page existed.
  await audit({
    appId: page.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application_page',
    objectId: page.slug,
    before: { title: page.meta?.title ?? null },
  });

  await pool.query('DELETE FROM app.application_page WHERE id = $1', [pageId]);
  res.json({ data: { id: pageId } });
});

// POST /api/admin/pages/:pageId/duplicate
pagesRouter.post('/pages/:pageId/duplicate', async (req, res) => {
  const sourceId = parseId(req.params['pageId']);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const sourceRes = await client.query('SELECT * FROM app.application_page WHERE id = $1', [
      sourceId,
    ]);
    if (sourceRes.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Page not found');

    const source = sourceRes.rows[0] as Record<string, unknown>;
    const newSlug = `${source['slug'] as string}-copy-${Date.now()}`;

    const newPageRes = await client.query(
      'INSERT INTO app.application_page (app_id, slug, parent_id, meta, sort_order) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [source['app_id'], newSlug, source['parent_id'], source['meta'], source['sort_order']]
    );
    const newPageId = newPageRes.rows[0]['id'] as number;

    // Copy elements
    await client.query(
      `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order)
       SELECT app_id, $1, element_type, ref_name, config, data_source, sort_order
       FROM app.application_page_element WHERE page_id = $2 AND is_active = true`,
      [newPageId, sourceId]
    );

    // Copy layout
    await client.query(
      `INSERT INTO app.application_page_layout (app_id, page_id, layout, breakpoint)
       SELECT app_id, $1, layout, breakpoint FROM app.application_page_layout WHERE page_id = $2`,
      [newPageId, sourceId]
    );

    await client.query('COMMIT');
    res.status(201).json({ data: { id: newPageId, slug: newSlug } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ── UI Rules (CP-5.1) ─────────────────────────────────────────────────────────

// GET /api/admin/pages/:pageId/ui-rules
pagesRouter.get('/pages/:pageId/ui-rules', async (req, res) => {
  const pageId = parseId(req.params['pageId']);
  const result = await pool.query(
    'SELECT id, rule, is_active, sort_order FROM app.application_page_ui_rule WHERE page_id = $1 AND is_active = true ORDER BY sort_order',
    [pageId]
  );
  res.json({ data: result.rows });
});

// PUT /api/admin/pages/:pageId/ui-rules — full replace
pagesRouter.put('/pages/:pageId/ui-rules', async (req, res) => {
  const pageId = parseId(req.params['pageId']);
  const { rules } = req.body as { rules: Array<{ rule: unknown; sort_order?: number }> };
  if (!Array.isArray(rules)) throw new AppError(400, 'BAD_REQUEST', 'rules array required');

  const pageRow = await pool.query('SELECT app_id FROM app.application_page WHERE id = $1', [
    pageId,
  ]);
  if (pageRow.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Page not found');
  const appId = pageRow.rows[0]['app_id'] as number;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM app.application_page_ui_rule WHERE page_id = $1', [pageId]);
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i]!;
      await client.query(
        'INSERT INTO app.application_page_ui_rule (app_id, page_id, rule, sort_order) VALUES ($1, $2, $3, $4)',
        [appId, pageId, JSON.stringify(r.rule), r.sort_order ?? i]
      );
    }
    await client.query('COMMIT');
    res.json({ data: { saved: rules.length } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ── Versions (CP-5.2) ─────────────────────────────────────────────────────────

// GET /api/admin/pages/:pageId/versions
pagesRouter.get('/pages/:pageId/versions', async (req, res) => {
  const pageId = parseId(req.params['pageId']);
  const result = await pool.query(
    'SELECT id, version, created_by, created_at, comment FROM app.application_page_version WHERE page_id = $1 ORDER BY version DESC LIMIT 50',
    [pageId]
  );
  res.json({ data: result.rows });
});

// GET /api/admin/pages/:pageId/versions/:v — full snapshot
pagesRouter.get('/pages/:pageId/versions/:v', async (req, res) => {
  const pageId = parseId(req.params['pageId']);
  const v = parseId(req.params['v']);
  const result = await pool.query(
    'SELECT id, version, snapshot, created_by, created_at, comment FROM app.application_page_version WHERE page_id = $1 AND version = $2',
    [pageId, v]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  res.json({ data: result.rows[0] });
});

// POST /api/admin/pages/:pageId/versions/:v/restore
//
// A version is the body of a page PUT (layout via the **position** in the elements array,
// container children via the identifier sent along) — it is therefore restored via the same
// write path. Until 2026-11 this route wrote elements and layout separately: the elements got
// new identifiers, the layout kept the positions 0, 1, 2 … — the page was empty afterwards, tabs
// and containers pointed to identifiers that no longer existed.
pagesRouter.post('/pages/:pageId/versions/:v/restore', async (req, res) => {
  const pageId = parseId(req.params['pageId']);
  const v = parseId(req.params['v']);

  const verResult = await pool.query(
    'SELECT snapshot FROM app.application_page_version WHERE page_id = $1 AND version = $2',
    [pageId, v]
  );
  if (verResult.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Version not found');

  const snapshot = verResult.rows[0]['snapshot'] as PageContent;
  if (!snapshot.meta || !Array.isArray(snapshot.elements) || !snapshot.layout) {
    throw new AppError(400, 'BAD_REQUEST', 'Version snapshot is incomplete');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const pageRow = await client.query(
      'SELECT app_id FROM app.application_page WHERE id = $1 FOR UPDATE',
      [pageId]
    );
    if (pageRow.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Page not found');
    const appId = pageRow.rows[0]['app_id'] as number;

    await client.query(
      'UPDATE app.application_page SET meta = $1, updated_at = NOW() WHERE id = $2',
      [JSON.stringify(snapshot.meta), pageId]
    );
    const written = await writePageContent(client, pageId, appId, snapshot);
    const nextV = await recordPageVersion(
      client,
      pageId,
      written.snapshot,
      req.auth!.username,
      `Restore from v${v}`
    );

    await client.query('COMMIT');
    res.json({ data: { restoredFrom: v, newVersion: nextV } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ── Element Templates (CP-5.3) ────────────────────────────────────────────────

// GET /api/admin/element-templates?appId=X
pagesRouter.get('/element-templates', async (req, res) => {
  const appId = req.query['appId'] ? parseInt(String(req.query['appId']), 10) : null;
  const result = await pool.query(
    'SELECT id, app_id, name, description, category, template, is_shared, created_by, created_at FROM app.application_page_element_template WHERE (app_id = $1 OR is_shared = true) ORDER BY name',
    [appId ?? 0]
  );
  res.json({ data: result.rows });
});

// POST /api/admin/element-templates
pagesRouter.post('/element-templates', async (req, res) => {
  const { appId, name, description, category, template, isShared } = req.body as {
    appId: number;
    name: string;
    description?: string;
    category?: string;
    template: unknown;
    isShared?: boolean;
  };
  if (!appId || !name || !template)
    throw new AppError(400, 'BAD_REQUEST', 'appId, name and template required');

  const result = await pool.query(
    'INSERT INTO app.application_page_element_template (app_id, name, description, category, template, is_shared, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [
      appId,
      name,
      description ?? null,
      category ?? null,
      JSON.stringify(template),
      isShared ?? false,
      req.auth!.username,
    ]
  );
  res.status(201).json({ data: { id: result.rows[0]['id'] as number } });
});

// DELETE /api/admin/element-templates/:id
pagesRouter.delete('/element-templates/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  await pool.query('DELETE FROM app.application_page_element_template WHERE id = $1', [id]);
  res.json({ data: { id } });
});

// ── Actions (Phase 8) ─────────────────────────────────────────────────────────

function mapElement(row: Record<string, unknown>) {
  return {
    id: row['id'] as number,
    app_id: row['app_id'] as number,
    page_id: row['page_id'] as number,
    element_type: row['element_type'] as string,
    ref_name: row['ref_name'] as string | null,
    config: row['config'] as Record<string, unknown>,
    data_source: row['data_source'] as Record<string, unknown> | null,
    sort_order: row['sort_order'] as number,
    is_active: row['is_active'] as boolean,
  };
}

/**
 * Old element identifier → new identifier: via the **identifier sent along** (ADR 0362), otherwise via
 * the **ref name** (ADR 0133).
 *
 * Pure and exported, because the bug sat here and a guard has to reach it without Express.
 * The editor sends each element's identifier along; the position in the body is the bridge to the new one.
 * Only this way does a child newly created in the editor survive (negative identifier, never in the
 * database) — before, it fell out of the tab on saving. Callers without an identifier fall back to the
 * ref name; whatever neither of the two paths maps is removed by `remapElementChildren`.
 */
export function kindMapper(
  refNachAlterId: Map<number, string>,
  neueIdNachRef: Map<string, number>,
  neueIdNachGesendet: Map<number, number> = new Map()
): (alt: number) => number | undefined {
  return (alt) => {
    const direkt = neueIdNachGesendet.get(alt);
    if (direkt !== undefined) return direkt;
    const ref = refNachAlterId.get(alt);
    return ref ? neueIdNachRef.get(ref) : undefined;
  };
}

/** An element in the body of a page PUT — and in a version that stores exactly this body. */
interface PageElementInput {
  /** Identifier in the editor — negative for new elements (ADR 0362); in a version the stored one. */
  id?: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: DataSource | null;
  sort_order: number;
  is_active?: boolean;
}

/**
 * The content of a page in the shape of the PUT body: `layout.items[].elementId` means the
 * **position** in the elements array, `config.children` the identifier of an element sent along.
 */
interface PageContent {
  meta: PageMeta;
  elements: PageElementInput[];
  layout: PageLayout;
  breakpointLayouts?: { tablet?: PageLayout; mobile?: PageLayout };
}

/**
 * Writes the elements, container children and layouts of a page completely anew — the one path for
 * saving **and** restoring a version.
 *
 * Elements the body sends with their identifier keep it; new ones get a new identifier. Three
 * references must therefore be updated: the children of a container (old identifier → new, ADR 0133/0362), the
 * layout entries (position → new identifier) and the device layouts. A device layout that the
 * body does not bring along is removed — it pointed to the identifiers just deleted, and a
 * page without its own tablet/phone layout falls back to the default layout instead of being empty.
 *
 * The returned version again has the shape of the body, but carries the **new** identifiers
 * together with updated children: this way it can be restored via the same path, even if the
 * caller sent no identifiers along.
 */
async function writePageContent(
  client: PoolClient,
  pageId: number,
  appId: number,
  content: PageContent
): Promise<{
  layout: PageLayout;
  breakpointLayouts: { tablet?: PageLayout; mobile?: PageLayout };
  snapshot: PageContent;
}> {
  /**
   * Save the old identifiers together with ref names **before** deleting (ADR 0133).
   *
   * `config.children` of a container carries element **identifiers**, and this path creates every
   * element anew: after saving, the children of a dialog pointed to elements that no
   * longer existed. On 2026-09-06 an operations instance had a popup with three lines
   * “Element 8328 nicht gefunden”, while the page carried the identifiers 8338 ff. — the dialog
   * had been torn apart on saving in the editor, without a message.
   *
   * The **ref name** is the bridge: it survives re-creation, the identifier does not.
   */
  const alteRes = await client.query<{ id: number; ref_name: string | null; element_type: string }>(
    'SELECT id, ref_name, element_type FROM app.application_page_element WHERE page_id = $1',
    [pageId]
  );
  const refNachAlterId = new Map(
    alteRes.rows.filter((r) => r.ref_name).map((r) => [r.id, r.ref_name as string])
  );

  /**
   * An element that already exists on this page keeps its row and identifier (updated in place);
   * only new elements are inserted and only removed ones deleted. Until 2026-12 every save deleted
   * all elements and created them anew — and with them, via ON DELETE CASCADE, every person's
   * table view (`application_element_layout`: widths, sorting, filters), while saved views
   * (`application_saved_view.layouts`, keyed by element identifier) pointed into the void.
   *
   * Kept is what the body sends with the identifier of an element of this page and the same
   * type; a second element with the same identifier (a copy) is new.
   */
  const vorhandenerTyp = new Map(alteRes.rows.map((r) => [r.id, r.element_type]));
  const behalten = new Set<number>();
  const zielIds = content.elements.map((el) => {
    const id = el.id;
    if (typeof id === 'number' && vorhandenerTyp.get(id) === el.element_type && !behalten.has(id)) {
      behalten.add(id);
      return id;
    }
    return undefined;
  });
  const wegfallend = alteRes.rows.map((r) => r.id).filter((id) => !behalten.has(id));
  if (wegfallend.length > 0) {
    await client.query('DELETE FROM app.application_page_element WHERE id = ANY($1::int[])', [
      wegfallend,
    ]);
  }

  // `UNIQUE (page_id, ref_name)` holds after every single statement: two kept elements that swap
  // their ref names, or a new element taking the old name of a kept one, would collide on the way.
  // Kept elements whose ref name changes therefore let go of it first (NULL never collides).
  const alterRef = new Map(alteRes.rows.map((r) => [r.id, r.ref_name]));
  const umbenannt = content.elements
    .map((_el, i) => zielIds[i])
    .filter(
      (id, i): id is number =>
        id !== undefined && (alterRef.get(id) ?? null) !== (content.elements[i]!.ref_name ?? null)
    );
  if (umbenannt.length > 0) {
    await client.query(
      'UPDATE app.application_page_element SET ref_name = NULL WHERE id = ANY($1::int[])',
      [umbenannt]
    );
  }

  // Identifiers in the order of the body: `ids[i]` belongs to the element at position i.
  const ids: number[] = [];
  for (const [i, el] of content.elements.entries()) {
    const werte = [
      el.ref_name,
      JSON.stringify(el.config ?? {}),
      el.data_source ? JSON.stringify(el.data_source) : null,
      el.sort_order,
      el.is_active ?? true,
    ];
    const bleibt = zielIds[i];
    if (bleibt !== undefined) {
      await client.query(
        `UPDATE app.application_page_element
            SET ref_name = $2, config = $3, data_source = $4, sort_order = $5, is_active = $6,
                updated_at = NOW()
          WHERE id = $1`,
        [bleibt, ...werte]
      );
      ids.push(bleibt);
      continue;
    }
    const result = await client.query(
      `INSERT INTO app.application_page_element
         (app_id, page_id, element_type, ref_name, config, data_source, sort_order, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [appId, pageId, el.element_type, ...werte]
    );
    ids.push(result.rows[0]['id'] as number);
  }

  /**
   * Update container children (ADR 0133): old identifier → ref name → new identifier.
   *
   * Possible only here, because the new identifiers are known only after insertion. A child that
   * can be mapped neither via the identifier sent along nor via the ref name is removed by
   * `remapElementChildren` from the list (see `kindMapper`).
   */
  const neueIdNachRef = new Map<string, number>();
  // First the identifier sent along (ADR 0362): it also hits a new element whose
  // negative editor identifier the database never saw, and a child without a ref name.
  const neueIdNachGesendet = new Map<number, number>();
  content.elements.forEach((el, i) => {
    const id = ids[i];
    if (id === undefined) return;
    if (el.ref_name) neueIdNachRef.set(el.ref_name, id);
    if (typeof el.id === 'number') neueIdNachGesendet.set(el.id, id);
  });
  const kindMap = kindMapper(refNachAlterId, neueIdNachRef, neueIdNachGesendet);
  const configs = content.elements.map((el) => (el.config ?? {}) as Record<string, unknown>);
  for (let i = 0; i < configs.length; i++) {
    const roh = configs[i]!;
    const gezogen = remapElementChildren(roh, kindMap);
    if (JSON.stringify(gezogen) === JSON.stringify(roh)) continue;
    configs[i] = gezogen;
    await client.query('UPDATE app.application_page_element SET config = $1 WHERE id = $2', [
      JSON.stringify(gezogen),
      ids[i],
    ]);
  }

  // Layout entries: position in the body → new identifier (all breakpoints alike).
  const mitEchtenIds = (layout: PageLayout): PageLayout => ({
    ...layout,
    items: layout.items.map((item) => ({
      ...item,
      elementId: ids[item.elementId] ?? item.elementId,
    })),
  });
  const layout = mitEchtenIds(content.layout);
  const breakpointLayouts: { tablet?: PageLayout; mobile?: PageLayout } = {};
  if (content.breakpointLayouts?.tablet) {
    breakpointLayouts.tablet = mitEchtenIds(content.breakpointLayouts.tablet);
  }
  if (content.breakpointLayouts?.mobile) {
    breakpointLayouts.mobile = mitEchtenIds(content.breakpointLayouts.mobile);
  }
  const layoutsToSave: Array<[string, PageLayout]> = [
    ['default', layout],
    ...Object.entries(breakpointLayouts),
  ];
  for (const [breakpoint, l] of layoutsToSave) {
    await client.query(
      `INSERT INTO app.application_page_layout (app_id, page_id, layout, breakpoint, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (page_id, breakpoint)
       DO UPDATE SET layout = EXCLUDED.layout, updated_at = NOW()`,
      [appId, pageId, JSON.stringify(l), breakpoint]
    );
  }
  await client.query(
    'DELETE FROM app.application_page_layout WHERE page_id = $1 AND NOT (breakpoint = ANY($2::text[]))',
    [pageId, layoutsToSave.map(([bp]) => bp)]
  );

  const { breakpointLayouts: gesendeteGeraete, ...ohneGeraete } = content;
  return {
    layout,
    breakpointLayouts,
    snapshot: {
      ...ohneGeraete,
      elements: content.elements.map((el, i) => ({
        ...el,
        ...(ids[i] !== undefined ? { id: ids[i] } : {}),
        config: configs[i] ?? {},
      })),
      ...(gesendeteGeraete ? { breakpointLayouts: gesendeteGeraete } : {}),
    },
  };
}

/** Creates a version of the page and returns its number. */
async function recordPageVersion(
  client: PoolClient,
  pageId: number,
  snapshot: PageContent,
  username: string,
  comment?: string
): Promise<number> {
  const verRes = await client.query(
    'SELECT COALESCE(MAX(version), 0) + 1 AS next FROM app.application_page_version WHERE page_id = $1',
    [pageId]
  );
  const nextVersion = (verRes.rows[0]?.['next'] as number | undefined) ?? 1;
  await client.query(
    `INSERT INTO app.application_page_version (page_id, version, snapshot, created_by, comment)
     VALUES ($1, $2, $3, $4, $5)`,
    [pageId, nextVersion, JSON.stringify(snapshot), username, comment ?? null]
  );
  return nextVersion;
}
