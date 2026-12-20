import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Merging the personal element layout (ADR 0535) against a **real** Postgres: two tabs of the
 * same person write different keys — both stay; the same key — the later one wins; at the same
 * time — nothing is lost; too large — nothing is written. A mocked pool checked neither `||` nor
 * the limit in the `WHERE` clause.
 *
 * Läuft nur mit `TEST_PG_URL` (über `pnpm test:pg`).
 */

const URL = process.env['TEST_PG_URL'];

const halter = vi.hoisted(() => ({ db: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (...a: unknown[]) => (halter.db as pg.Pool).query(...(a as [string])),
    connect: () => (halter.db as pg.Pool).connect(),
  },
}));

const { mergeElementLayout, saveElementLayout, loadElementLayout, LayoutTooLargeError } =
  await import('../services/element-layout-service.js');

describe.skipIf(!URL)('persönliches Element-Layout zusammenführen (Postgres)', () => {
  let appId = 0;
  let element = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.application_element_layout') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const slug = `layout-${Date.now()}`;
    appId = (
      await halter.db.query(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Layout', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    const seite = (
      await halter.db.query(
        "INSERT INTO app.application_page (app_id, slug, meta, sort_order) VALUES ($1, 'notizen', '{}', 1) RETURNING id",
        [appId]
      )
    ).rows[0].id;
    element = (
      await halter.db.query(
        `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, sort_order)
         VALUES ($1, $2, 'notebook', 'nb', '{}', 0) RETURNING id`,
        [appId, seite]
      )
    ).rows[0].id;
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('zwei Tabs, verschiedene Schlüssel: beide bleiben; derselbe Schlüssel: der spätere gilt', async () => {
    await mergeElementLayout(appId, element, 'anna', { recent: ['a'], view: { recent: true } });
    // The second tab does not know `view` as new — it only writes what it changed.
    await mergeElementLayout(appId, element, 'anna', { recent: ['b', 'a'] });
    await mergeElementLayout(appId, element, 'anna', { section: null });
    expect(await loadElementLayout(element, 'anna')).toEqual({
      recent: ['b', 'a'],
      view: { recent: true },
      // `null` is a value (top level), not a delete.
      section: null,
    });
  });

  it('gleichzeitige Schreiber verlieren nichts', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        mergeElementLayout(appId, element, 'ben', { [`k${i}`]: i })
      )
    );
    const stand = (await loadElementLayout(element, 'ben'))!;
    expect(Object.keys(stand)).toHaveLength(20);
  });

  it('zusammen zu groß: nichts wird geschrieben, der alte Stand bleibt', async () => {
    await saveElementLayout(appId, element, 'carla', { gross: 'x'.repeat(20_000) });
    await expect(
      mergeElementLayout(appId, element, 'carla', { noch: 'y'.repeat(20_000) })
    ).rejects.toBeInstanceOf(LayoutTooLargeError);
    expect(Object.keys((await loadElementLayout(element, 'carla'))!)).toEqual(['gross']);
  });

  it('der Ersatz der Tabelle bleibt ein Ersatz (ADR 0075)', async () => {
    await mergeElementLayout(appId, element, 'dora', { a: 1, b: 2 });
    await saveElementLayout(appId, element, 'dora', { a: 3 });
    expect(await loadElementLayout(element, 'dora')).toEqual({ a: 3 });
  });
});
