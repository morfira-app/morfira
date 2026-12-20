import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Read and navigation tools of the build assistant against a **real**, fully migrated Postgres
 * (ADR 0285/0286). The stand-in tests check the logic, but no SQL — and exactly there lay D15
 * (`object_id` as `int` against a text column). What is read here spans all tables that the
 * tools touch: page, element, layout, report, app meta, log.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 * If the schema is missing, all migrations run first (`pnpm db:migrate`). The test creates its
 * own app and deletes it again at the end.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
  },
  queryReadOnly: vi.fn(),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const werkzeug = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;

describe.skipIf(!URL)('Aufbau-Werkzeuge gegen Postgres', () => {
  let appId = 0;
  const seiten: Record<string, number> = {};
  let reportId = 0;
  let listeId = 0;
  const ctx = () => ({ appId, username: 'admin', lockedAppId: appId });

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.application_page') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const slug = `aufbau-${Date.now()}`;
    appId = (
      await halter.db.query(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Aufbau', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    for (const [i, s] of ['start', 'kunden', 'stammdaten'].entries()) {
      seiten[s] = (
        await halter.db.query(
          'INSERT INTO app.application_page (app_id, slug, meta, sort_order) VALUES ($1, $2, $3, $4) RETURNING id',
          [appId, s, JSON.stringify({ title: s, pageType: 'standard' }), i]
        )
      ).rows[0].id;
    }
    listeId = (
      await halter.db.query(
        `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, sort_order)
         VALUES ($1, $2, 'table', 'liste', '{}', 0) RETURNING id`,
        [appId, seiten['kunden']]
      )
    ).rows[0].id;
    await halter.db.query(
      `INSERT INTO app.application_page_layout (app_id, page_id, breakpoint, layout)
       VALUES ($1, $2, 'default', $3)`,
      [
        appId,
        seiten['kunden'],
        JSON.stringify({
          version: 3,
          gridCols: 12,
          rowHeight: 60,
          gap: 8,
          items: [{ elementId: listeId, x: 0, y: 0, w: 8, h: 8, fillY: true }],
        }),
      ]
    );
    reportId = (
      await halter.db.query(
        `INSERT INTO app.application_report (app_id, name, config, created_by)
         VALUES ($1, 'Rechnung', $2, 'admin') RETURNING id`,
        [appId, JSON.stringify({ blocks: [{ type: 'heading', text: 'Rechnung' }] })]
      )
    ).rows[0].id;
  }, 600_000);

  afterAll(async () => {
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  it('list_page_elements liefert die Rasterplätze mit Ref (D14)', async () => {
    const out = JSON.parse(
      await werkzeug('list_page_elements').handler({ pageId: seiten['kunden'] }, ctx())
    );
    expect(out.layouts.default.items).toEqual([
      { elementId: listeId, ref: 'liste', type: 'table', x: 0, y: 0, w: 8, h: 8, fillY: true },
    ]);
  });

  it('list_reports und get_report lesen den Bericht (D22)', async () => {
    const liste = JSON.parse(await werkzeug('list_reports').handler({}, ctx()));
    expect(liste).toEqual([
      { id: reportId, name: 'Rechnung', isActive: true, blockTypes: ['heading'] },
    ]);
    const bericht = JSON.parse(await werkzeug('get_report').handler({ reportId }, ctx()));
    expect(bericht.config).toEqual({ blocks: [{ type: 'heading', text: 'Rechnung' }] });
  });

  it('set_navigation schreibt Gruppe, Icon und Startseite, list_pages zeigt den Baum (D26)', async () => {
    const out = JSON.parse(
      await werkzeug('set_navigation').handler(
        {
          pages: [
            { pageId: seiten['kunden'], parentId: seiten['stammdaten'], icon: 'boxicons:bx-user' },
            { pageId: seiten['stammdaten'], sortOrder: 5, collapseMode: 'expanded' },
          ],
          startPage: 'kunden',
        },
        ctx()
      )
    );
    expect(out.updated).toBe(2);

    const baum = JSON.parse(await werkzeug('list_pages').handler({}, ctx()));
    expect(baum.map((e: { slug: string; depth: number }) => [e.slug, e.depth])).toEqual([
      ['start', 0],
      ['stammdaten', 0],
      ['kunden', 1],
    ]);
    expect(baum[2]).toMatchObject({ icon: 'boxicons:bx-user', isStartPage: true });
    expect(out.menu).toEqual(baum);

    const app = await halter.db!.query('SELECT meta FROM app.application WHERE id = $1', [appId]);
    expect(app.rows[0].meta.startPage).toBe('kunden');
    const spur = await halter.db!.query(
      "SELECT object_type, object_id FROM app.audit_log WHERE app_id = $1 AND username = 'admin' ORDER BY id",
      [appId]
    );
    expect(spur.rows.map((r) => r.object_type)).toEqual([
      'application_page',
      'application_page',
      'application',
    ]);
  });

  it('set_navigation schreibt nichts, wenn ein Teil ungültig ist', async () => {
    await expect(
      werkzeug('set_navigation').handler(
        {
          pages: [
            { pageId: seiten['start'], sortOrder: 9 },
            { pageId: seiten['start'], icon: 'edit' },
          ],
        },
        ctx()
      )
    ).rejects.toThrow(/unknown icon "edit"/);
    const start = await halter.db!.query(
      'SELECT sort_order FROM app.application_page WHERE id = $1',
      [seiten['start']]
    );
    expect(start.rows[0].sort_order).toBe(0);
  });

  it('setzt die Startseite mit "" zurück', async () => {
    await werkzeug('set_navigation').handler({ startPage: '' }, ctx());
    const app = await halter.db!.query('SELECT meta FROM app.application WHERE id = $1', [appId]);
    expect(app.rows[0].meta).not.toHaveProperty('startPage');
  });
});
