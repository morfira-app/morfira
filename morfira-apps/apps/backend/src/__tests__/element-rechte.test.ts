import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Permissions per element (ADR 0336): `config.roles` (who sees)
 * and `config.writeRoles` (who writes) on an element, narrowing only, with inheritance via
 * containers and fragment carriers. Checked: the pure rule, the page load, the derivations, the
 * permissions overview including write path and tool. That every element route refuses a hidden
 * element is held by `seitenrecht-routen.test.ts` (recipe per route).
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const runDataSourceQuery = vi.fn().mockResolvedValue({ rows: [] });
vi.mock('../services/data-source.js', async () => ({
  ...(await vi.importActual<object>('../services/data-source.js')),
  runDataSourceQuery: (...a: unknown[]) => runDataSourceQuery(...a),
}));

const { elementSicht, fragmentTraeger, kindKennungen, ohneVersteckteKinder } =
  await import('../services/seitenrecht/element-recht.js');
const { elementRechte, elementHinweise } = await import('../services/seitenrecht/rechte.js');
const { seitenAktionen } = await import('../services/actions/seiten-aktionen.js');
const { tabellenDerSeiten } = await import('../services/seitenrecht/tabellen.js');
const { RECHTE_TOOLS } = await import('../services/ai/tools-rechte.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

type Json = Record<string, unknown>;
const el = (id: number, config: Json = {}) => ({ id, config });
const ids = (s: Set<number>) => [...s].sort((a, b) => a - b);
const sichtVon = (rollen: string[], nurLesen: number[] = []) => ({
  gesperrt: new Set<number>(),
  nurLesen: new Set(nurLesen),
  rollen: new Set(rollen),
});

describe('elementSicht — die eine Regel', () => {
  it('eigene Angabe versteckt bzw. sperrt das Schreiben', () => {
    const elemente = [el(1, { roles: ['meister'] }), el(2, { writeRoles: ['buero'] }), el(3)];
    const g = elementSicht(elemente, sichtVon(['geselle']), 9);
    expect(ids(g.versteckt)).toEqual([1]);
    expect(ids(g.nurLesen)).toEqual([2]);
    const b = elementSicht(elemente, sichtVon(['buero']), 9);
    expect(ids(b.versteckt)).toEqual([1]);
    expect(ids(b.nurLesen)).toEqual([]);
  });

  it('Container vererben — auch über tabs und steps; eine eigene Angabe öffnet nicht wieder', () => {
    const elemente = [
      el(1, { roles: ['meister'], children: [2] }),
      el(2, { roles: ['geselle'] }),
      el(3, { writeRoles: ['buero'], tabs: [{ children: [4] }], steps: [{ children: [5] }] }),
      el(4),
      el(5, { writeRoles: ['geselle'] }),
    ];
    const g = elementSicht(elemente, sichtVon(['geselle']), 9);
    expect(ids(g.versteckt)).toEqual([1, 2]);
    expect(ids(g.nurLesen)).toEqual([1, 2, 3, 4, 5].filter((i) => i !== 1 && i !== 2));
  });

  it('Fragment-Kinder erben vom Fragment-Element', () => {
    expect(fragmentTraeger(-(7 * 100 + 3))).toBe(7);
    expect(fragmentTraeger(7)).toBeNull();
    const elemente = [el(7, { roles: ['meister'] }), el(-701), el(-702)];
    expect(ids(elementSicht(elemente, sichtVon(['geselle']), 9).versteckt)).toEqual([
      -702, -701, 7,
    ]);
  });

  it('eine Seite nur zum Lesen macht jedes Element nur lesend; Verwalter (alle) trifft nichts', () => {
    const elemente = [el(1), el(2, { roles: ['meister'] })];
    expect(ids(elementSicht(elemente, sichtVon(['geselle'], [9]), 9).nurLesen)).toEqual([1, 2]);
    const v = elementSicht(elemente, 'alle', 9);
    expect(v.versteckt.size + v.nurLesen.size).toBe(0);
  });

  it('ohne Rollen in der Sicht (öffentlich) ist jedes Element mit Angabe versteckt', () => {
    expect(
      ids(elementSicht([el(1, { roles: ['buero'] }), el(2)], { gesperrt: new Set() }, 9).versteckt)
    ).toEqual([1]);
  });

  it('ein Zyklus in children endet — die eigene Angabe greift, die Erbrichtung ist dort offen', () => {
    const elemente = [el(1, { children: [2], roles: ['x'] }), el(2, { children: [1] })];
    expect(elementSicht(elemente, sichtVon(['geselle']), 9).versteckt.has(1)).toBe(true);
  });

  it('kindKennungen liest children, tabs[].children und steps[].children', () => {
    expect(
      kindKennungen({ children: [1], tabs: [{ children: [2] }], steps: [{ children: [3] }] })
    ).toEqual([1, 2, 3]);
  });

  it('drops a tab whose children are all hidden, keeps one empty by itself (ADR 0630)', () => {
    const config = {
      tabs: [
        { key: 'fristen', children: [5] },
        { key: 'budget', children: [6] },
        { key: 'leer', children: [] },
      ],
      steps: [{ children: [6] }],
    };
    expect(ohneVersteckteKinder(config, new Set([6]))).toEqual({
      tabs: [
        { key: 'fristen', children: [5] },
        { key: 'leer', children: [] },
      ],
      // A step of a wizard stays — its order carries the flow.
      steps: [{ children: [] }],
    });
  });
});

// ── Mock database: page 80 “Baustelle” (construction site) with four elements ──────────────────
const SEITE = 80;
const ELEMENTE = [
  {
    id: 11,
    element_type: 'button',
    ref_name: 'freigeben',
    config: { label: 'Freigeben', roles: ['meister'], action: { type: 'run_action', actionId: 7 } },
    data_source: null,
    sort_order: 0,
  },
  {
    id: 12,
    element_type: 'dialog',
    ref_name: 'fenster',
    config: { title: 'Kalkulation', roles: ['meister'], children: [13] },
    data_source: null,
    sort_order: 1,
  },
  {
    id: 13,
    element_type: 'record-form',
    ref_name: 'kalkulation',
    config: { collection: 'kalkulation' },
    data_source: null,
    sort_order: 2,
  },
  {
    id: 14,
    element_type: 'table',
    ref_name: 'zeiten',
    config: {
      writeRoles: ['buero'],
      options: { editing: { saveBuiltin: 'record_save_cell' } },
    },
    data_source: { type: 'record', collection: 'zeiten' },
    sort_order: 3,
  },
];
const mitSeite = (e: (typeof ELEMENTE)[number]) => ({
  ...e,
  page_id: SEITE,
  slug: 'baustelle',
  meta: { title: 'Baustelle' },
  is_active: true,
});

function datenbank(rolle: string, level = 'editor') {
  queryMock.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('application_user_role')) return { rows: [{ total: '1', role: level }] };
    if (sql.includes('app.app_role_member') && sql.includes('r.level')) {
      return { rows: [{ name: rolle, level }] };
    }
    if (/SELECT id, parent_id, meta FROM app\.application_page WHERE app_id = \$1/.test(sql)) {
      return { rows: [{ id: SEITE, parent_id: null, meta: {} }] };
    }
    if (/FROM app\.application_page WHERE app_id = \$1 AND slug = \$2/.test(sql)) {
      return { rows: [{ id: SEITE, app_id: 3, slug: params[1], meta: { title: 'Baustelle' } }] };
    }
    if (/SELECT id, name FROM app\.application WHERE id = \$1/.test(sql)) {
      return { rows: [{ id: 3, name: 'Dach' }] };
    }
    if (sql.includes('application_page_layout')) {
      return {
        rows: [
          {
            breakpoint: 'default',
            layout: {
              version: 3,
              items: ELEMENTE.map((e, i) => ({ elementId: e.id, x: 0, y: i, w: 6, h: 2 })),
            },
          },
        ],
      };
    }
    if (sql.includes('application_page_element')) return { rows: ELEMENTE.map(mitSeite) };
    return { rows: [], rowCount: 0 };
  });
}

const token = (username: string) =>
  signToken({
    userId: 3,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
  });
const app = createApp();

beforeEach(() => {
  queryMock.mockReset();
  runDataSourceQuery.mockClear();
});

describe('Seiten-Load: versteckte Elemente fehlen, nur lesende kommen in Lese-Form', () => {
  it('der Geselle bekommt weder Knopf noch Dialog samt Formular; die Tabelle nur lesend', async () => {
    datenbank('geselle');
    const res = await request(app)
      .get('/api/apps/3/pages/baustelle')
      .set('Authorization', `Bearer ${token('geselle')}`);
    expect(res.status).toBe(200);
    const refs = res.body.data.elements.map((e: Json) => e['ref_name']);
    expect(refs).toEqual(['zeiten']);
    expect(res.body.data.layout.items.map((i: Json) => i['elementId'])).toEqual([14]);
    const tabelle = res.body.data.elements[0];
    expect(tabelle.config.options.editing).toBeUndefined();
    // The form's data source in the hidden dialog did not even run.
    expect(runDataSourceQuery).toHaveBeenCalledTimes(1);
  });

  it('der Meister (Verwalter) bekommt alles, unverändert', async () => {
    datenbank('meister', 'admin');
    const res = await request(app)
      .get('/api/apps/3/pages/baustelle')
      .set('Authorization', `Bearer ${token('meister')}`);
    expect(res.body.data.elements.map((e: Json) => e['ref_name'])).toEqual([
      'freigeben',
      'fenster',
      'kalkulation',
      'zeiten',
    ]);
    const tabelle = res.body.data.elements.find((e: Json) => e['ref_name'] === 'zeiten');
    expect(tabelle.config.options.editing).toBeDefined();
  });

  it('Gegenprobe: das Büro sieht die Tabelle schreibend, Knopf und Dialog nicht', async () => {
    datenbank('buero');
    const res = await request(app)
      .get('/api/apps/3/pages/baustelle')
      .set('Authorization', `Bearer ${token('buero')}`);
    const tabelle = res.body.data.elements.find((e: Json) => e['ref_name'] === 'zeiten');
    expect(tabelle.config.options.editing).toBeDefined();
    expect(res.body.data.elements).toHaveLength(1);
  });
});

describe('Ableitungen: was ein verstecktes oder nur lesendes Element nicht mehr anbietet', () => {
  const sicht = (r: string) => ({
    gesperrt: new Set<number>(),
    nurLesen: new Set<number>(),
    rollen: new Set([r]),
  });

  it('die Aktion des Meister-Knopfs bietet dem Gesellen nichts an', async () => {
    datenbank('geselle');
    expect([...(await seitenAktionen(3, sicht('geselle'))).keys()]).toEqual([]);
    expect([...(await seitenAktionen(3, sicht('meister'))).keys()]).toEqual([7]);
  });

  it('Schreibmaske: Formular im versteckten Dialog und nur lesende Tabelle schreiben nicht', async () => {
    datenbank('geselle');
    const g = await tabellenDerSeiten(3, sicht('geselle'));
    expect([...g.anlegen, ...g.aendern]).toEqual([]);
    expect(g.gezeigt.has('zeiten')).toBe(true);
    expect(g.gezeigt.has('kalkulation')).toBe(false);
    const b = await tabellenDerSeiten(3, sicht('buero'));
    expect([...b.aendern].sort()).toEqual(['zeiten']);
  });
});

describe('Rechte-Übersicht der Elemente', () => {
  const zeilen = ELEMENTE.map((e) => ({ ...e, page_id: SEITE }));

  it('eigene und vom Container geerbte Angabe, Titel und Container', () => {
    const r = Object.fromEntries(elementRechte(zeilen).map((e) => [e.refName, e]));
    expect(r['freigeben']).toMatchObject({
      title: 'Freigeben',
      roles: ['meister'],
      wirksam: ['meister'],
    });
    expect(r['kalkulation']).toMatchObject({
      parentId: 12,
      roles: [],
      wirksam: ['meister'],
      geerbtVon: 'fenster',
    });
    expect(r['zeiten']).toMatchObject({ wirksam: null, schreibWirksam: ['buero'] });
  });

  it('Hinweise: unbekannte Rolle und Rolle, die die Seite nicht sieht', () => {
    const seiten = [
      { id: SEITE, slug: 'baustelle', isActive: true, wirksam: ['buero', 'geselle'] },
    ] as never;
    const elemente = elementRechte([
      {
        id: 1,
        page_id: SEITE,
        ref_name: 'a',
        element_type: 'button',
        config: { roles: ['azubi'] },
        sort_order: 0,
      },
      {
        id: 2,
        page_id: SEITE,
        ref_name: 'b',
        element_type: 'button',
        config: { roles: ['lager'] },
        sort_order: 1,
      },
    ]);
    const rollen = [
      { name: 'buero', level: 'editor' },
      { name: 'geselle', level: 'editor' },
      { name: 'lager', level: 'editor' },
    ] as never;
    const h = elementHinweise(rollen, seiten, elemente).map(
      (x) => `${x.code}:${x.element}:${x.roles}`
    );
    expect(h).toEqual(['unbekannte-rolle:a:azubi', 'element-rolle-ohne-seite:b:lager']);
  });

  it('PUT /rollen/elemente/:id setzt die Liste, schiebt updated_at der Seite und protokolliert', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('application_user_role')) return { rows: [{ total: '1', role: 'admin' }] };
      if (sql.includes('app.app_role_member') && sql.includes('r.level')) {
        return { rows: [{ name: 'meister', level: 'admin' }] };
      }
      if (sql.includes('FROM app.app_role')) {
        return {
          rows: [
            { id: 1, name: 'meister', level: 'admin', builtin: false, members: [] },
            { id: 2, name: 'buero', level: 'editor', builtin: false, members: [] },
          ],
        };
      }
      if (/SELECT e\.page_id, e\.ref_name/.test(sql)) {
        return {
          rows: [{ page_id: SEITE, ref_name: 'freigeben', element_type: 'button', config: {} }],
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const res = await request(app)
      .put('/api/apps/3/rollen/elemente/11')
      .set('Authorization', `Bearer ${token('meister')}`)
      .send({ roles: ['meister'], writeRoles: [] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ elementId: 11, roles: ['meister'], writeRoles: [] });
    const sqls = queryMock.mock.calls.map(([q]) => String(q));
    expect(sqls.some((q) => q.includes("'{roles}'"))).toBe(true);
    expect(sqls.some((q) => q.includes("- 'writeRoles'"))).toBe(true);
    expect(sqls.some((q) => q.includes('UPDATE app.application_page SET updated_at'))).toBe(true);
    expect(sqls.some((q) => q.includes('INSERT INTO app.audit_log'))).toBe(true);
  });

  it('Werkzeug set_element_roles findet das Element über Seite und Ref-Name', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (/SELECT e\.id FROM app\.application_page_element/.test(sql))
        return { rows: [{ id: 11 }] };
      if (sql.includes('FROM app.app_role')) {
        return { rows: [{ id: 1, name: 'meister', level: 'admin', builtin: false, members: [] }] };
      }
      if (/SELECT e\.page_id, e\.ref_name/.test(sql)) {
        return {
          rows: [
            {
              page_id: SEITE,
              ref_name: 'freigeben',
              element_type: 'button',
              config: { roles: ['buero'] },
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    });
    const werkzeug = RECHTE_TOOLS.find((t) => t.definition.name === 'set_element_roles')!;
    const out = JSON.parse(
      await werkzeug.handler({ page: 'baustelle', element: 'freigeben', roles: ['meister'] }, {
        appId: 3,
        username: 'admin',
        runId: 1,
      } as never)
    );
    expect(out).toEqual({
      page: 'baustelle',
      element: 'freigeben',
      roles: ['meister'],
      before: { roles: ['buero'] },
    });
  });
});

describe('Fragmente und Vorbelegung — dieselbe Regel an zwei weiteren Stellen', () => {
  it('ein Fragment-Element nur für den Meister bietet dem Gesellen seine Aktion nicht an', async () => {
    const fragment = {
      id: 21,
      page_id: SEITE,
      element_type: 'fragment',
      ref_name: 'kopf',
      config: { fragmentName: 'freigabe', roles: ['meister'] },
      data_source: null,
      sort_order: 0,
      slug: 'baustelle',
      meta: {},
    };
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('application_page_element')) return { rows: [fragment] };
      if (sql.includes('application_fragment')) {
        return {
          rows: [
            {
              name: 'freigabe',
              config: {
                elements: [
                  {
                    element_type: 'button',
                    ref_name: 'los',
                    config: { action: { type: 'run_action', actionId: 8 } },
                    data_source: null,
                  },
                ],
              },
            },
          ],
        };
      }
      return { rows: [] };
    });
    const sicht = (r: string) => ({
      gesperrt: new Set<number>(),
      nurLesen: new Set<number>(),
      rollen: new Set([r]),
    });
    expect([...(await seitenAktionen(3, sicht('geselle'))).keys()]).toEqual([]);
    expect([...(await seitenAktionen(3, sicht('meister'))).keys()]).toEqual([8]);
  });

  it('eine versteckte Eingabe belegt beim Nachladen keinen Seitenwert vor', async () => {
    const { applyPageInitialValues } = await import('../services/element-initial-values.js');
    queryMock.mockResolvedValue({
      rows: [
        {
          id: 1,
          element_type: 'dropdown',
          ref_name: 'kosten',
          config: { roles: ['meister'], defaultValue: 'netto' },
        },
        {
          id: 2,
          element_type: 'dropdown',
          ref_name: 'zeitraum',
          config: { defaultValue: 'woche' },
        },
      ],
    });
    const context = {
      page: { elements: {} },
      sys: { LOCALE: 'de' },
      params: {},
      user: {},
      app: {},
      flow: {},
    } as never;
    await applyPageInitialValues(context, 3, SEITE, {
      gesperrt: new Set(),
      rollen: new Set(['geselle']),
    });
    expect(Object.keys((context as { page: { elements: object } }).page.elements)).toEqual([
      'zeitraum',
    ]);
  });
});
