import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Restoring a page version yields the same page (existing-data finding B1, 2026-11).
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

/** Two rows, a tab with children, a container with children — identifiers new as in the editor. */
const ERSTE_FASSUNG = {
  meta: { title: 'Layout-Probe' },
  elements: [
    { id: -1, element_type: 'text', ref_name: 'kopf', config: { content: 'KOPF' }, sort_order: 0 },
    { id: -2, element_type: 'text', ref_name: 'rechts', config: { content: 'R' }, sort_order: 1 },
    { id: -3, element_type: 'button', ref_name: 'knopf', config: { label: 'K' }, sort_order: 2 },
    {
      id: -4,
      element_type: 'tabs',
      ref_name: 'reiter',
      config: {
        tabs: [
          { label: 'Eins', children: [-5] },
          { label: 'Zwei', children: [-6] },
        ],
      },
      sort_order: 3,
    },
    { id: -5, element_type: 'text', ref_name: 'r1', config: { content: 'R1' }, sort_order: 4 },
    { id: -6, element_type: 'button', ref_name: 'r2', config: { label: 'R2' }, sort_order: 5 },
    {
      id: -7,
      element_type: 'container',
      ref_name: 'kasten',
      config: { layout: 'row', children: [-8, -9] },
      sort_order: 6,
    },
    { id: -8, element_type: 'text', ref_name: 'ka', config: { content: 'A' }, sort_order: 7 },
    // without ref names: only the identifier sent along leads to the child
    { id: -9, element_type: 'text', ref_name: null, config: { content: 'B' }, sort_order: 8 },
  ].map((e) => ({ ...e, data_source: null })),
  layout: raster([
    { elementId: 0, x: 0, y: 0, w: 6, h: 1 },
    { elementId: 1, x: 6, y: 0, w: 6, h: 1 },
    { elementId: 2, x: 0, y: 1, w: 3, h: 1 },
    { elementId: 3, x: 3, y: 1, w: 9, h: 4 },
    { elementId: 6, x: 0, y: 5, w: 12, h: 2 },
  ]),
  breakpointLayouts: {
    tablet: raster([
      { elementId: 0, x: 0, y: 0, w: 12, h: 1 },
      { elementId: 1, x: 0, y: 1, w: 12, h: 1 },
      { elementId: 2, x: 0, y: 2, w: 12, h: 1 },
      { elementId: 3, x: 0, y: 3, w: 12, h: 4 },
      { elementId: 6, x: 0, y: 7, w: 12, h: 2 },
    ]),
  },
};

/** Comparable by content: per element type, ref, content; children and layout via position. */
function form(s: Seite) {
  const pos = new Map(s.elements.map((e, i) => [e.id, i]));
  const ort = (l: Layout | undefined) =>
    l?.items.map(({ elementId, x, y, w, h }) => ({ el: pos.get(elementId), x, y, w, h }));
  const kinder = (c: Record<string, unknown>) =>
    JSON.stringify(c, (k, v: unknown) =>
      k === 'children' && Array.isArray(v) ? v.map((id) => pos.get(id as number)) : v
    );
  return {
    elements: s.elements.map((e) => [e.element_type, e.ref_name, kinder(e.config)]),
    layout: ort(s.layout),
    tablet: ort(s.breakpointLayouts.tablet),
  };
}

/** Every reference (layout of all breakpoints, children) points to an element that exists. */
function verweiseTragen(s: Seite) {
  const ids = new Set(s.elements.map((e) => e.id));
  const tote: string[] = [];
  for (const [bp, l] of [
    ['default', s.layout],
    ['tablet', s.breakpointLayouts.tablet],
    ['mobile', s.breakpointLayouts.mobile],
  ] as const) {
    for (const it of l?.items ?? []) if (!ids.has(it.elementId)) tote.push(`${bp}:${it.elementId}`);
  }
  for (const e of s.elements) {
    const c = e.config as { children?: number[]; tabs?: Array<{ children?: number[] }> };
    for (const k of [...(c.children ?? []), ...(c.tabs ?? []).flatMap((t) => t.children ?? [])]) {
      if (!ids.has(k)) tote.push(`${e.ref_name ?? e.id}→${k}`);
    }
  }
  return tote;
}

describe.skipIf(!URL)('Seiten-Fassung zurückholen gegen Postgres', () => {
  let appId = 0;
  let pageId = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.application_page_version') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const kennung = `fassung${Date.now()}`;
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

  const speichern = async (body: object): Promise<number> =>
    (
      await request(app)
        .put(`/api/admin/pages/${pageId}`)
        .set('Authorization', `Bearer ${admin}`)
        .send(body)
        .expect(200)
    ).body.data.version as number;

  const zurueckholen = async (v: number): Promise<number> =>
    (
      await request(app)
        .post(`/api/admin/pages/${pageId}/versions/${v}/restore`)
        .set('Authorization', `Bearer ${admin}`)
        .send({})
        .expect(200)
    ).body.data.newVersion as number;

  /** As the editor saves: loaded state, layout via position (`editor-store.save`). */
  function wieDerEditor(s: Seite, aendern: (s: Seite) => void, mitKennung = true) {
    const kopie = structuredClone(s);
    aendern(kopie);
    const pos = new Map(kopie.elements.map((e, i) => [e.id, i]));
    const nachPosition = (l: Layout) => ({
      ...l,
      items: l.items.map((it) => ({ ...it, elementId: pos.get(it.elementId) ?? it.elementId })),
    });
    return {
      meta: { title: 'Layout-Probe' },
      elements: kopie.elements.map((e, i) => {
        const { id, ...rest } = e;
        return { ...rest, ...(mitKennung ? { id } : {}), sort_order: i };
      }),
      layout: nachPosition(kopie.layout),
      breakpointLayouts: {
        ...(kopie.breakpointLayouts.tablet
          ? { tablet: nachPosition(kopie.breakpointLayouts.tablet) }
          : {}),
      },
      baseUpdatedAt: kopie.page.updated_at,
    };
  }

  it('Speichern, ändern, speichern, die erste Fassung zurückholen — dieselbe Seite', async () => {
    const v1 = await speichern(ERSTE_FASSUNG);
    const erste = await lesen();
    expect(verweiseTragen(erste)).toEqual([]);

    // Second version: the right header gets narrower, the box shifts, a child drops out.
    await speichern(
      wieDerEditor(erste, (s) => {
        s.layout.items[1]!.w = 4;
        s.layout.items[4]!.y = 6;
        s.elements = s.elements.filter((e) => e.ref_name !== 'r2');
        const reiter = s.elements.find((e) => e.ref_name === 'reiter')!;
        reiter.config = {
          tabs: [
            {
              label: 'Eins',
              children: (reiter.config as { tabs: Array<{ children: number[] }> }).tabs[0]!
                .children,
            },
          ],
        };
      })
    );
    expect(form(await lesen())).not.toEqual(form(erste));

    await zurueckholen(v1);
    const zurueck = await lesen();
    expect(verweiseTragen(zurueck), 'Layout und Kinder zeigen auf vorhandene Elemente').toEqual([]);
    expect(form(zurueck)).toEqual(form(erste));
  });

  it('die Fassung des Zurückholens lässt sich selbst wieder zurückholen', async () => {
    const versionen = (
      await request(app)
        .get(`/api/admin/pages/${pageId}/versions`)
        .set('Authorization', `Bearer ${admin}`)
        .expect(200)
    ).body.data as Array<{ version: number }>;
    const juengste = versionen[0]!.version;
    const vorher = form(await lesen());
    await speichern(wieDerEditor(await lesen(), (s) => (s.layout.items[0]!.w = 2)));
    await zurueckholen(juengste);
    const zurueck = await lesen();
    expect(verweiseTragen(zurueck)).toEqual([]);
    expect(form(zurueck)).toEqual(vorher);
  });

  it('eine Fassung von einem Aufrufer ohne Kennungen trägt ihre Kinder trotzdem', async () => {
    // A script that sends GET → change → PUT without `id`: the children point to the current
    // identifiers, the PUT pulls them along via the ref name — the version must record that.
    const ohne = await speichern(wieDerEditor(await lesen(), () => undefined, false));
    const damals = form(await lesen());
    await speichern(
      wieDerEditor(await lesen(), (s) => {
        s.elements = s.elements.filter((e) => e.ref_name !== 'ka');
        (
          s.elements.find((e) => e.ref_name === 'kasten')!.config as { children: number[] }
        ).children = [];
      })
    );
    await zurueckholen(ohne);
    const zurueck = await lesen();
    expect(verweiseTragen(zurueck)).toEqual([]);
    expect(form(zurueck)).toEqual(damals);
  });

  it('eine Fassung aus der Zeit vor der Korrektur (ohne Geräte-Layouts) ergibt eine sichtbare Seite', async () => {
    // This is how the PUT stored until 2026-11: body as sent, layout via position, children via
    // the editor identifiers from back then, no device layouts.
    const alt = {
      meta: ERSTE_FASSUNG.meta,
      elements: ERSTE_FASSUNG.elements
        .map((e, i) => ({ ...e, id: 500 + i }))
        .map((e) => ({
          ...e,
          config:
            e.ref_name === 'kasten'
              ? { layout: 'row', children: [507, 508] }
              : e.ref_name === 'reiter'
                ? {
                    tabs: [
                      { label: 'Eins', children: [504] },
                      { label: 'Zwei', children: [505] },
                    ],
                  }
                : e.config,
        })),
      layout: ERSTE_FASSUNG.layout,
    };
    await halter.db!.query(
      `INSERT INTO app.application_page_version (page_id, version, snapshot, created_by)
       VALUES ($1, 900, $2, 'test')`,
      [pageId, JSON.stringify(alt)]
    );
    await zurueckholen(900);
    const zurueck = await lesen();
    expect(verweiseTragen(zurueck)).toEqual([]);
    const f = form(zurueck);
    expect(f.layout?.map((i) => i.el)).toEqual([0, 1, 2, 3, 6]);
    // The tablet layout from before pointed to deleted elements — gone instead of dead, the page falls
    // back to the default layout.
    expect(zurueck.breakpointLayouts.tablet).toBeUndefined();
    const kasten = zurueck.elements.find((e) => e.ref_name === 'kasten')!;
    expect((kasten.config as { children: number[] }).children).toHaveLength(2);
  });
});
