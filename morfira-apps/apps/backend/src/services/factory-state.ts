import type { AppBundle } from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import {
  exportApp,
  ladeBuendelVerweise,
  schreibeSeiteninhalt,
  type BuendelSeitenInhalt,
} from './app-transfer.js';

/**
 * **Factory state** of an app (ADR 0066): the designated shipped state an admin can go back to at
 * any time — entirely or page by page.
 *
 * Why it is needed: a shipped app gets customized, and that is intended. Without a designated
 * starting point, though, all that is left is the list of version snapshots (ADR 0027), from which
 * nobody can tell after months which state was "the original". The factory state is exactly **one**
 * marked snapshot per app (`is_factory`, migration 109).
 *
 * Why page by page: an admin who has laboriously tailored ten pages and messed up an eleventh must
 * not face the choice of either living with the broken page or losing ten good pages along with
 * it. That is the difference between a usable way back and one that people would rather not touch.
 */

/** A page as it sits in the bundle (`exportApp`). */
interface BundlePage {
  slug: string;
  meta?: unknown;
  elements?: unknown[];
  layouts?: unknown;
  uiRules?: unknown;
  sortOrder?: number;
  parentSlug?: string | null;
}

export interface FactoryPageDiff {
  slug: string;
  title: string;
  /** `changed` = present on both sides, content differs · `added` = only now · `removed` = only in the factory state. */
  status: 'unchanged' | 'changed' | 'added' | 'removed';
}

export interface FactoryDiff {
  hasFactoryState: boolean;
  /** When the factory state was stored (ISO) — `null` if there is none. */
  capturedAt: string | null;
  pages: FactoryPageDiff[];
  /** Short form for the overview. */
  summary: { changed: number; added: number; removed: number; unchanged: number };
}

/**
 * Stable text form of a value — the basis of every comparison.
 *
 * Object keys are sorted because `JSON.stringify` would otherwise reflect insertion order: two
 * pages with identical content would look different just because the database returned their JSONB
 * fields in a different order. A diff that fires without a real difference gets ignored after the
 * third false alarm — then it might as well go.
 */
export function canonical(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, sort((v as Record<string, unknown>)[k])])
      );
    }
    return v;
  };
  return JSON.stringify(sort(value));
}

/**
 * Compares two bundles **page by page** — pure and without a database so it stays testable.
 *
 * What is compared is the visible content of a page (elements, layout, meta, UI rules), not its
 * position in the menu: an admin who only changes the order has not changed the page, and offering
 * a way back for that would be noise.
 */
export function diffPages(current: AppBundle, factory: AppBundle): FactoryPageDiff[] {
  const relevant = (p: BundlePage): string =>
    canonical({ meta: p.meta, elements: p.elements, layouts: p.layouts, uiRules: p.uiRules });
  const title = (p: BundlePage): string =>
    (p.meta as { title?: string } | undefined)?.title ?? p.slug;

  const cur = new Map((current.pages as unknown as BundlePage[]).map((p) => [p.slug, p]));
  const fac = new Map((factory.pages as unknown as BundlePage[]).map((p) => [p.slug, p]));

  const out: FactoryPageDiff[] = [];
  for (const [slug, p] of cur) {
    const f = fac.get(slug);
    if (!f) out.push({ slug, title: title(p), status: 'added' });
    else
      out.push({
        slug,
        title: title(p),
        status: relevant(p) === relevant(f) ? 'unchanged' : 'changed',
      });
  }
  for (const [slug, f] of fac) {
    if (!cur.has(slug)) out.push({ slug, title: title(f), status: 'removed' });
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** The marked factory-state snapshot of an app, if there is one. */
export async function getFactoryState(
  appId: number
): Promise<{ id: number; version: number; snapshot: AppBundle; createdAt: string } | null> {
  const res = await pool.query<{
    id: number;
    version: number;
    snapshot: AppBundle;
    created_at: string;
  }>(
    `SELECT id, version, snapshot, created_at FROM app.application_version
     WHERE app_id = $1 AND is_factory ORDER BY id DESC LIMIT 1`,
    [appId]
  );
  const row = res.rows[0];
  return row
    ? { id: row.id, version: row.version, snapshot: row.snapshot, createdAt: row.created_at }
    : null;
}

/**
 * Stores the current state as the factory state and replaces an earlier one.
 *
 * Replace instead of putting it alongside: the partial unique index (migration 109) allows only
 * one, and two "factory states" would be two truths. The replaced one stays as an **ordinary**
 * snapshot — it only loses its designation, not its content.
 */
export async function captureFactoryState(
  appId: number,
  username: string,
  title = 'Werkszustand'
): Promise<{ versionId: number; version: number }> {
  const snapshot = await exportApp(appId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE app.application_version SET is_factory = false WHERE app_id = $1 AND is_factory',
      [appId]
    );
    const next = await client.query<{ v: number }>(
      'SELECT coalesce(max(version), 0) + 1 AS v FROM app.application_version WHERE app_id = $1',
      [appId]
    );
    const version = next.rows[0]!.v;
    const ins = await client.query<{ id: number }>(
      `INSERT INTO app.application_version (app_id, version, title, description, snapshot, created_by, is_factory)
       VALUES ($1, $2, $3, $4, $5, $6, true) RETURNING id`,
      [
        appId,
        version,
        title,
        'Auslieferungsstand — Ziel von „auf Werkszustand zurücksetzen".',
        JSON.stringify(snapshot),
        username,
      ]
    );
    await client.query('COMMIT');
    return { versionId: ins.rows[0]!.id, version };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** The deviation report: what has changed since shipping? */
export async function diffAgainstFactory(appId: number): Promise<FactoryDiff> {
  const factory = await getFactoryState(appId);
  if (!factory) {
    return {
      hasFactoryState: false,
      capturedAt: null,
      pages: [],
      summary: { changed: 0, added: 0, removed: 0, unchanged: 0 },
    };
  }
  const current = await exportApp(appId);
  const pages = diffPages(current, factory.snapshot);
  const summary = { changed: 0, added: 0, removed: 0, unchanged: 0 };
  for (const p of pages) summary[p.status] += 1;
  return { hasFactoryState: true, capturedAt: factory.createdAt, pages, summary };
}

/**
 * Resets **individual pages** to the factory state — the case the mechanism exists for in the
 * first place. Everything outside the named pages is left untouched.
 *
 * Runs in **one** transaction: a half-reset set of pages would be worse than the messed-up
 * starting state, because nobody would know anymore what applies now.
 */
export async function resetPagesToFactory(
  appId: number,
  slugs: string[]
): Promise<{ reset: string[]; missing: string[] }> {
  const factory = await getFactoryState(appId);
  if (!factory) {
    throw new AppError(404, 'NOT_FOUND', 'This app has no factory state').withMessageKey(
      'serverErrors.factoryState.none'
    );
  }

  const byslug = new Map(
    (factory.snapshot.pages as unknown as BundlePage[]).map((p) => [p.slug, p])
  );
  const wanted = slugs.filter((s) => byslug.has(s));
  const missing = slugs.filter((s) => !byslug.has(s));
  if (wanted.length === 0) {
    return { reset: [], missing };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // References of the elements travel in the bundle as names (`_actionName`, `_connectorName`, …); they point
    // to the objects the app has **today** — the same translation as on import (ADR 0458).
    const verweise = await ladeBuendelVerweise(client, appId);
    const neuAngelegt: { pageId: number; parentSlug: string }[] = [];
    for (const slug of wanted) {
      const page = byslug.get(slug)!;
      const row = await client.query<{ id: number }>(
        'SELECT id FROM app.application_page WHERE app_id = $1 AND slug = $2',
        [appId, slug]
      );
      let pageId = row.rows[0]?.id;
      if (pageId === undefined) {
        // Page was deleted — the factory state brings it back. (`application_page` has no
        // `created_by` column; until ADR 0458 exactly this case failed because of that.)
        const created = await client.query<{ id: number }>(
          `INSERT INTO app.application_page (app_id, slug, meta, sort_order)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [appId, slug, JSON.stringify(page.meta ?? {}), page.sortOrder ?? 0]
        );
        pageId = created.rows[0]!.id;
        if (page.parentSlug) neuAngelegt.push({ pageId, parentSlug: page.parentSlug });
      } else {
        await client.query(
          'UPDATE app.application_page SET meta = $1, updated_at = NOW() WHERE id = $2',
          [JSON.stringify(page.meta ?? {}), pageId]
        );
      }
      // Replace elements, layout and UI rules completely (full-PUT semantics like the normal save,
      // ADR 0027): a partial merge could leave behind elements that never existed in the factory state. Without
      // layout the elements would sit at arbitrary positions, without rules their behavior would be missing.
      await client.query('DELETE FROM app.application_page_element WHERE page_id = $1', [pageId]);
      await client.query('DELETE FROM app.application_page_layout WHERE page_id = $1', [pageId]);
      await client.query('DELETE FROM app.application_page_ui_rule WHERE page_id = $1', [pageId]);
      await schreibeSeiteninhalt(
        client,
        appId,
        pageId,
        page as unknown as BuendelSeitenInhalt,
        verweise
      );
    }
    // A restored page goes under its parent page if there is one — only after the loop,
    // because the parents can come back in the same selection. Existing pages keep their place.
    for (const { pageId, parentSlug } of neuAngelegt) {
      await client.query(
        `UPDATE app.application_page SET parent_id = (
           SELECT id FROM app.application_page WHERE app_id = $1 AND slug = $2)
         WHERE id = $3`,
        [appId, parentSlug, pageId]
      );
    }
    await client.query('COMMIT');
    return { reset: wanted, missing };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
