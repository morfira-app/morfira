import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Saving a page keeps its elements (README limitation “saving a page resets personal table
 * views”, fixed 2026-12): an element the editor sends with its identifier keeps row and
 * identifier, so the personal table views (`application_element_layout`, ON DELETE CASCADE) and
 * the saved views (`application_saved_view.layouts`, keyed by identifier) survive.
 *
 * The rest of this header is the setup shared with the version-restore test:
 *
 * A version stores the body of the page PUT: `layout.items[].elementId` means the
 * **position** in the elements array there, `config.children` the identifier that the editor sent along. The
 * restore route wrote elements and layout separately — the elements got new identifiers,
 * the layout kept 0, 1, 2 …, tabs and containers pointed to identifiers from back then. The page
 * was empty afterwards; a rescue function that empties the page.
 *
 * Against a **real**, fully migrated Postgres: the sequence assigns the identifiers, and exactly its
 * change is the error — a mocked pool would assign what the test expects.
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: [],
  isAdmin: true,
  isSuperAdmin: true,
});

interface Item {
  elementId: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Layout {
  version: number;
  gridCols: number;
  rowHeight: number;
  gap: number;
  items: Item[];
}
interface Element {
  id: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: null;
  sort_order: number;
}
interface Seite {
  page: { updated_at: string };
  elements: Element[];
  layout: Layout;
  breakpointLayouts: { tablet?: Layout; mobile?: Layout };
}

const raster = (items: Item[]): Layout => ({
  version: 3,
  gridCols: 12,
  rowHeight: 60,
  gap: 8,
  items,
});

const ELEMENTE = [
  { id: -1, element_type: 'text', ref_name: 'kopf', config: { content: 'KOPF' }, sort_order: 0 },
  { id: -2, element_type: 'table', ref_name: 'liste', config: { columns: [] }, sort_order: 1 },
  { id: -3, element_type: 'text', ref_name: 'a', config: { content: 'A' }, sort_order: 2 },
  { id: -4, element_type: 'text', ref_name: 'b', config: { content: 'B' }, sort_order: 3 },
].map((e) => ({ ...e, data_source: null }));

describe.skipIf(!URL)('Speichern einer Seite behält ihre Elemente — gegen Postgres', () => {
  let appId = 0;
  let pageId = 0;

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
    const kennung = `abgleich${Date.now()}`;
    appId = (
      await halter.db.query<{ id: number }>(
        'INSERT INTO app.application (slug, name, db_schema) VALUES ($1::text, $1::text, $1::text) RETURNING id',
        [kennung]
      )
    ).rows[0]!.id;
    pageId = (
      await halter.db.query<{ id: number }>(
        `INSERT INTO app.application_page (app_id, slug, meta) VALUES ($1, 'probe', '{"title":"Probe"}')
         RETURNING id`,
        [appId]
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  const lesen = async (): Promise<Seite> =>
    (
      await request(app)
        .get(`/api/admin/pages/${pageId}`)
        .set('Authorization', `Bearer ${admin}`)
        .expect(200)
    ).body.data as Seite;

  const speichern = (body: object) =>
    request(app)
      .put(`/api/admin/pages/${pageId}`)
      .set('Authorization', `Bearer ${admin}`)
      .send(body);

  /** As the editor saves: loaded elements with their identifiers, layout via position. */
  const wieDerEditor = (s: Seite, elements: Array<Omit<Element, 'sort_order'>>) => ({
    meta: { title: 'Probe' },
    elements: elements.map((e, i) => ({ ...e, sort_order: i })),
    layout: raster(elements.map((_e, i) => ({ elementId: i, x: 0, y: i, w: 12, h: 1 }))),
    baseUpdatedAt: s.page.updated_at,
  });

  const id = (s: Seite, ref: string) => s.elements.find((e) => e.ref_name === ref)!.id;

  it('keeps identifiers and the personal table view across a save', async () => {
    await speichern({
      meta: { title: 'Probe' },
      elements: ELEMENTE,
      layout: raster(ELEMENTE.map((_e, i) => ({ elementId: i, x: 0, y: i, w: 12, h: 1 }))),
    }).expect(200);
    const erste = await lesen();
    const listeId = id(erste, 'liste');

    await halter.db!.query(
      `INSERT INTO app.application_element_layout (app_id, element_id, username, state)
       VALUES ($1, $2, 'anna', '{"sort":"name"}')`,
      [appId, listeId]
    );

    // Change the table's config, drop "kopf", add a new element.
    const behalten = erste.elements.filter((e) => e.ref_name !== 'kopf');
    behalten.find((e) => e.ref_name === 'liste')!.config = { columns: [{ field: 'name' }] };
    const neu = {
      id: -9,
      element_type: 'text',
      ref_name: 'neu',
      config: { content: 'N' },
      data_source: null,
    };
    const antwort = await speichern(wieDerEditor(erste, [...behalten, neu])).expect(200);

    const zweite = await lesen();
    expect(id(zweite, 'liste')).toBe(listeId);
    expect(id(zweite, 'a')).toBe(id(erste, 'a'));
    expect(zweite.elements.map((e) => e.ref_name).sort()).toEqual(['a', 'b', 'liste', 'neu']);
    expect(zweite.elements.find((e) => e.ref_name === 'liste')!.config).toEqual({
      columns: [{ field: 'name' }],
    });
    // The response carries the same identifiers, and the layout points to them.
    const ids = new Set((antwort.body.data.elements as Element[]).map((e) => e.id));
    expect(ids.has(listeId)).toBe(true);
    for (const it of zweite.layout.items) expect(ids.has(it.elementId)).toBe(true);

    const layoutZeilen = await halter.db!.query(
      'SELECT state FROM app.application_element_layout WHERE element_id = $1',
      [listeId]
    );
    expect(layoutZeilen.rows).toEqual([{ state: { sort: 'name' } }]);
  });

  it('lets two kept elements swap their ref names', async () => {
    const s = await lesen();
    const aId = id(s, 'a');
    const bId = id(s, 'b');
    const getauscht = s.elements.map((e) =>
      e.id === aId ? { ...e, ref_name: 'b' } : e.id === bId ? { ...e, ref_name: 'a' } : e
    );
    await speichern(wieDerEditor(s, getauscht)).expect(200);
    const danach = await lesen();
    expect(id(danach, 'a')).toBe(bId);
    expect(id(danach, 'b')).toBe(aId);
  });

  it('treats a copy with the same identifier, or a changed type, as a new element', async () => {
    const s = await lesen();
    const aId = id(s, 'a');
    const a = s.elements.find((e) => e.id === aId)!;
    const nId = id(s, 'neu');
    const elemente = [
      ...s.elements.map((e) => (e.id === nId ? { ...e, element_type: 'button' } : e)),
      { ...a, ref_name: 'a_kopie' },
    ];
    await speichern(wieDerEditor(s, elemente)).expect(200);
    const danach = await lesen();
    expect(id(danach, 'a')).toBe(aId);
    expect(id(danach, 'a_kopie')).not.toBe(aId);
    expect(id(danach, 'neu')).not.toBe(nId);
    expect(danach.elements.find((e) => e.ref_name === 'neu')!.element_type).toBe('button');
  });

  it('ignores an identifier of an element on another page', async () => {
    const andereSeite = (
      await halter.db!.query<{ id: number }>(
        `INSERT INTO app.application_page (app_id, slug, meta)
         VALUES ($1, 'andere', '{"title":"Andere"}') RETURNING id`,
        [appId]
      )
    ).rows[0]!.id;
    const fremdesElement = (
      await halter.db!.query<{ id: number }>(
        `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name)
         VALUES ($1, $2, 'text', 'dort') RETURNING id`,
        [appId, andereSeite]
      )
    ).rows[0]!.id;

    const s = await lesen();
    await speichern(
      wieDerEditor(s, [
        ...s.elements,
        {
          id: fremdesElement,
          element_type: 'text',
          ref_name: 'hier',
          config: {},
          data_source: null,
        },
      ])
    ).expect(200);
    const danach = await lesen();
    expect(id(danach, 'hier')).not.toBe(fremdesElement);
    const dort = await halter.db!.query(
      'SELECT ref_name, page_id FROM app.application_page_element WHERE id = $1',
      [fremdesElement]
    );
    expect(dort.rows).toEqual([{ ref_name: 'dort', page_id: andereSeite }]);
  });
});
