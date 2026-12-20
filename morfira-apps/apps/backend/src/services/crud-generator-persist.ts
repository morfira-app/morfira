import type { PoolClient } from 'pg';
import type { CrudForm, CrudPageRequest } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { AppError, nameVergeben } from '../middleware/error-handler.js';
import { loadCollectionSchema } from './records/record-store.js';
import {
  buildCrudPage,
  crudSlugBase,
  crudTitle,
  freeSlug,
  type CrudBreakpoint,
  type CrudPageSpec,
} from './crud-generator.js';

/**
 * Persistence side of auto-CRUD (A2, ADR 0080/0261): writes a page built by the **pure**
 * `crud-generator` as page + elements + layouts of all three breakpoints. Admin route
 * and agent tool `generate_crud_page` share it (ADR 0085) — two copies would be drift.
 */

/** A page that already shows the table as a list. */
export interface ExistingCrudPage {
  id: number;
  slug: string;
  title: string;
}

export interface CrudPageProposal {
  title: string;
  slug: string;
  existing: ExistingCrudPage[];
}

/**
 * The request from `crudPageRequestSchema` — one shape for route and agent tool. Only the tool
 * passes in the menu icon (ADR 0491), checked as in `create_page`; the route does not know it.
 */
export type GenerateCrudPageInput = CrudPageRequest & {
  icon?: string;
  /** Language of the generated texts — the builder's (`spracheVon`); default the instance's. */
  sprache?: string;
};

export interface GeneratedCrudPage {
  pageId: number;
  slug: string;
  form: CrudForm;
}

export function slugTaken(slug: string): AppError {
  return nameVergeben(`Page slug '${slug}' is already taken`, slug);
}

export async function takenSlugs(client: PoolClient, appId: number): Promise<Set<string>> {
  const res = await client.query<{ slug: string }>(
    'SELECT slug FROM app.application_page WHERE app_id = $1',
    [appId]
  );
  return new Set(res.rows.map((r) => r.slug));
}

/**
 * Pages on which a table already shows this table as a `record` list — generated or built by
 * hand. A marker on the page was not enough: older pages carry none, and the
 * editor rewrites the meta on save.
 */
async function existingListPages(
  client: PoolClient,
  appId: number,
  collection: string
): Promise<ExistingCrudPage[]> {
  const res = await client.query<{ id: number; slug: string; title: string | null }>(
    `SELECT DISTINCT p.id, p.slug, p.meta->>'title' AS title
       FROM app.application_page p
       JOIN app.application_page_element e ON e.page_id = p.id
      WHERE p.app_id = $1 AND p.is_active AND e.is_active
        AND e.element_type = 'table'
        AND e.data_source->>'type' = 'record'
        AND e.data_source->>'collection' = $2
      ORDER BY p.id`,
    [appId, collection]
  );
  return res.rows.map((r) => ({ id: r.id, slug: r.slug, title: r.title ?? r.slug }));
}

async function requireSchema(client: PoolClient, appId: number, collection: string) {
  const schema = await loadCollectionSchema(client, appId, collection);
  // The schema is the source of the columns and form fields — without it there is nothing to generate.
  if (!schema) throw new AppError(404, 'NOT_FOUND', `Collection '${collection}' has no schema`);
  return schema;
}

/** What the dialog shows before generating: title, free address and already existing lists. */
export async function proposeCrudPage(
  appId: number,
  collection: string
): Promise<CrudPageProposal> {
  const client = await pool.connect();
  try {
    await requireSchema(client, appId, collection);
    const [taken, existing] = await Promise.all([
      takenSlugs(client, appId),
      existingListPages(client, appId, collection),
    ]);
    return {
      title: crudTitle(collection),
      slug: freeSlug(crudSlugBase(collection), taken),
      existing,
    };
  } finally {
    client.release();
  }
}

const BREAKPOINTS: CrudBreakpoint[] = ['default', 'tablet', 'mobile'];

export async function insertCrudPageSpec(
  client: PoolClient,
  appId: number,
  slug: string,
  spec: CrudPageSpec
): Promise<number> {
  // At the end of the menu, not before it: whoever generates a list does not expect it above the start page.
  const pageRes = await client.query<{ id: number }>(
    `INSERT INTO app.application_page (app_id, slug, meta, sort_order)
     VALUES ($1, $2, $3,
             (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM app.application_page WHERE app_id = $1))
     RETURNING id`,
    [appId, slug, JSON.stringify(spec.meta)]
  );
  const pageId = pageRes.rows[0]!.id;
  await insertPageContent(client, appId, pageId, spec);
  return pageId;
}

/** Write the elements and layouts of all three breakpoints of a generated page. */
async function insertPageContent(
  client: PoolClient,
  appId: number,
  pageId: number,
  spec: CrudPageSpec
): Promise<void> {
  const ids: number[] = [];
  for (let i = 0; i < spec.elements.length; i++) {
    const el = spec.elements[i]!;
    const elRes = await client.query<{ id: number }>(
      `INSERT INTO app.application_page_element
         (app_id, page_id, element_type, ref_name, config, data_source, sort_order, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING id`,
      [
        appId,
        pageId,
        el.elementType,
        el.refName,
        JSON.stringify(el.config),
        el.dataSource ? JSON.stringify(el.dataSource) : null,
        i,
      ]
    );
    ids.push(elRes.rows[0]!.id);
  }
  for (const breakpoint of BREAKPOINTS) {
    const { items, fit } = spec.layouts[breakpoint];
    const layout = {
      version: 3,
      gridCols: 12,
      rowHeight: 60,
      gap: 8,
      items: items.map(({ index, ...pos }) => ({ elementId: ids[index]!, ...pos })),
      ...(fit ? { fit } : {}),
    };
    await client.query(
      `INSERT INTO app.application_page_layout (app_id, page_id, layout, breakpoint)
       VALUES ($1, $2, $3, $4)`,
      [appId, pageId, JSON.stringify(layout), breakpoint]
    );
  }
}

export interface ReplacedCrudPage extends GeneratedCrudPage {
  /** How many elements the page had before — they are replaced. */
  replacedElements: number;
}

/**
 * Regenerates the **content** of an existing page (finding D12): elements, layouts and UI rules
 * are replaced, the page itself stays — identifier, address, menu position, parent page, icon, help.
 * Previously "regenerate page" meant creating under `-neu`, deleting the old one, renaming; links and
 * menu position were lost in the process. The title changes only if one is given. The human's
 * consent is obtained by the caller (ADR 0169) — here it is only executed, in **one** transaction.
 */
export async function replaceCrudPage(
  appId: number,
  pageId: number,
  collection: string,
  input: Omit<GenerateCrudPageInput, 'slug'> = {}
): Promise<ReplacedCrudPage> {
  const client = await pool.connect();
  try {
    const schema = await requireSchema(client, appId, collection);
    const form = input.form ?? 'list';
    await client.query('BEGIN');
    try {
      const cur = await client.query<{ slug: string; meta: Record<string, unknown> | null }>(
        'SELECT slug, meta FROM app.application_page WHERE id = $1 AND app_id = $2 FOR UPDATE',
        [pageId, appId]
      );
      const page = cur.rows[0];
      if (!page) throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found in this app');
      const spec = buildCrudPage(collection, schema.fields, {
        form,
        ...(input.title ? { title: input.title } : {}),
        ...(input.showInMenu !== undefined ? { showInMenu: input.showInMenu } : {}),
        ...(schema.keyField ? { keyField: schema.keyField } : {}),
        ...(input.sprache ? { sprache: input.sprache } : {}),
      });
      const alt = await client.query(
        'DELETE FROM app.application_page_element WHERE page_id = $1 AND app_id = $2',
        [pageId, appId]
      );
      await client.query('DELETE FROM app.application_page_layout WHERE page_id = $1', [pageId]);
      // The rules hung on the old elements (ref names) — they led nowhere.
      await client.query('DELETE FROM app.application_page_ui_rule WHERE page_id = $1', [pageId]);
      const meta = {
        ...spec.meta,
        ...(page.meta ?? {}),
        ...(input.title ? { title: spec.meta['title'] } : {}),
        ...(input.showInMenu !== undefined ? { showInMenu: input.showInMenu } : {}),
      };
      if (input.showInMenu === true) delete meta['showInMenu'];
      await client.query(
        'UPDATE app.application_page SET meta = $1, updated_at = NOW() WHERE id = $2',
        [JSON.stringify(meta), pageId]
      );
      await insertPageContent(client, appId, pageId, spec);
      await client.query('COMMIT');
      return { pageId, slug: page.slug, form, replacedElements: alt.rowCount ?? 0 };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  } finally {
    client.release();
  }
}

/**
 * Generates the page in **one** transaction. Without an address it takes the first one free next to
 * the table name; an explicitly chosen one that is already taken is a 409 — silently taking
 * another would mean changing the link the admin just chose.
 */
export async function generateCrudPage(
  appId: number,
  collection: string,
  input: GenerateCrudPageInput = {}
): Promise<GeneratedCrudPage> {
  const client = await pool.connect();
  try {
    const schema = await requireSchema(client, appId, collection);
    const form = input.form ?? 'list';

    await client.query('BEGIN');
    try {
      const taken = await takenSlugs(client, appId);
      if (input.slug && taken.has(input.slug)) throw slugTaken(input.slug);
      const slug = input.slug ?? freeSlug(crudSlugBase(collection), taken);

      const spec = buildCrudPage(collection, schema.fields, {
        form,
        ...(input.title ? { title: input.title } : {}),
        ...(input.showInMenu !== undefined ? { showInMenu: input.showInMenu } : {}),
        ...(input.icon ? { icon: input.icon } : {}),
        ...(schema.keyField ? { keyField: schema.keyField } : {}),
        ...(input.sprache ? { sprache: input.sprache } : {}),
      });
      const pageId = await insertCrudPageSpec(client, appId, slug, spec);
      await client.query('COMMIT');
      return { pageId, slug, form };
    } catch (err) {
      await client.query('ROLLBACK');
      // Two simultaneous creations of the same address: the unique index decides, not the
      // pre-check — the answer should be the same anyway.
      if ((err as { code?: unknown }).code === '23505') throw slugTaken(input.slug ?? collection);
      throw err;
    }
  } finally {
    client.release();
  }
}
