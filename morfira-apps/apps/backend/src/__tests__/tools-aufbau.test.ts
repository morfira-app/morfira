import { describe, expect, it, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn(), connect: vi.fn() } }));

const { layoutSicht, menuOrder, planNavigation, NAV_MAX_DEPTH } =
  await import('../services/ai/tools-aufbau.js');
type NavSeite = Parameters<typeof menuOrder>[0][number];

const seite = (id: number, extra: Partial<NavSeite> = {}): NavSeite => ({
  id,
  slug: `s${id}`,
  parentId: null,
  sortOrder: id,
  isActive: true,
  meta: { title: `Seite ${id}` },
  ...extra,
});

describe('layoutSicht (D14)', () => {
  const elemente = [
    { id: 11, element_type: 'table', ref_name: 'liste' },
    { id: 12, element_type: 'record-form', ref_name: 'details' },
  ];

  it('nennt je Platz Ref und Typ, in Lesereihenfolge', () => {
    const sicht = layoutSicht(
      [
        {
          breakpoint: 'default',
          layout: {
            version: 3,
            gridCols: 12,
            fit: 'viewport',
            items: [
              { elementId: 12, x: 8, y: 0, w: 4, h: 8, fillY: true },
              { elementId: 11, x: 0, y: 0, w: 8, h: 8, fillY: 2, minW: 3 },
            ],
          },
        },
      ],
      elemente
    );
    expect(sicht).toEqual({
      default: {
        fit: 'viewport',
        items: [
          { elementId: 11, ref: 'liste', type: 'table', x: 0, y: 0, w: 8, h: 8, fillY: 2 },
          {
            elementId: 12,
            ref: 'details',
            type: 'record-form',
            x: 8,
            y: 0,
            w: 4,
            h: 8,
            fillY: true,
          },
        ],
      },
    });
  });

  it('führt Zonen und eine abweichende Rasterbreite mit, je Breakpoint', () => {
    const sicht = layoutSicht(
      [
        {
          breakpoint: 'tablet',
          layout: {
            gridCols: 8,
            items: [{ elementId: 11, x: 0, y: 0, w: 8, h: 4 }],
            zones: [{ id: 'z', label: 'Reiter', itemIds: [11, 12], mode: 'tabs' }],
          },
        },
      ],
      elemente
    );
    expect(sicht['tablet']).toMatchObject({
      gridCols: 8,
      zones: [{ label: 'Reiter', mode: 'tabs', elementIds: [11, 12] }],
    });
    expect(sicht['default']).toBeUndefined();
  });
});

describe('menuOrder (D26)', () => {
  it('ordnet wie das Menü: Tiefensuche, Geschwister nach sortOrder', () => {
    const order = menuOrder(
      [
        seite(1, { sortOrder: 2 }),
        seite(2, { sortOrder: 1 }),
        seite(3, {
          parentId: 1,
          sortOrder: 0,
          meta: { title: 'Kunden', icon: 'boxicons:bx-user' },
        }),
        seite(4, { meta: { title: 'Versteckt', showInMenu: false } }),
      ],
      's3'
    );
    expect(order.map((e) => [e.id, e.depth])).toEqual([
      [2, 0],
      [1, 0],
      [3, 1],
      [4, 0],
    ]);
    expect(order[2]).toMatchObject({ icon: 'boxicons:bx-user', isStartPage: true, parentId: 1 });
    expect(order[3]!.showInMenu).toBe(false);
  });

  it('verliert keine Seite, auch nicht in einem Ring aus alten Daten', () => {
    const order = menuOrder([seite(1, { parentId: 2 }), seite(2, { parentId: 1 }), seite(3)]);
    expect(order.map((e) => e.id).sort()).toEqual([1, 2, 3]);
  });
});

describe('planNavigation (D26)', () => {
  const bestand = [seite(1), seite(2), seite(3), seite(4)];

  it('ändert nur, was genannt ist, und nimmt Icon und Sichtbarkeit wieder heraus', () => {
    const mitIcon = [
      seite(1, { meta: { title: 'A', icon: 'boxicons:bx-home', showInMenu: false } }),
    ];
    const plan = planNavigation(mitIcon, [{ pageId: 1, icon: '', showInMenu: true }], undefined);
    expect(plan.problems).toEqual([]);
    expect(plan.seiten[0]!.meta).toEqual({ title: 'A' });
    expect(plan.startPage).toBeUndefined();
  });

  it('setzt Gruppe, Reihenfolge, Icon, Klappmodus und Startseite in einem Zug', () => {
    const plan = planNavigation(
      bestand,
      [
        {
          pageId: 3,
          parentId: 1,
          sortOrder: 0,
          icon: 'boxicons:bx-user',
          collapseMode: 'expanded',
        },
        { pageId: 1, collapseMode: 'collapsed' },
      ],
      's3'
    );
    expect(plan.problems).toEqual([]);
    expect(plan.geaendert.sort()).toEqual([1, 3]);
    const drei = plan.seiten.find((s) => s.id === 3)!;
    expect(drei).toMatchObject({ parentId: 1, sortOrder: 0 });
    expect(drei.meta).toMatchObject({ icon: 'boxicons:bx-user', collapseMode: 'expanded' });
    expect(plan.startPage).toBe('s3');
  });

  it('weist ein unbekanntes Icon ab und schlägt passende vor (D9)', () => {
    const plan = planNavigation(bestand, [{ pageId: 1, icon: 'edit' }], undefined);
    expect(plan.problems).toHaveLength(1);
    expect(plan.problems[0]).toMatch(/unknown icon "edit"/);
    expect(plan.problems[0]).toContain('boxicons:bx-edit');
  });

  it('sammelt alle Probleme: fremde Seite, Ring, eigene Elternseite, Startseite', () => {
    const plan = planNavigation(
      bestand,
      [
        { pageId: 99, sortOrder: 1 },
        { pageId: 1, parentId: 2 },
        { pageId: 2, parentId: 1 },
        { pageId: 3, parentId: 3 },
        { pageId: 4, collapseMode: 'zu' },
      ],
      'gibt-es-nicht'
    );
    expect(plan.problems.join('\n')).toMatch(/pageId 99 is not a page of this app/);
    expect(plan.problems.join('\n')).toMatch(/cycle/);
    expect(plan.problems.join('\n')).toMatch(/own parent/);
    expect(plan.problems.join('\n')).toMatch(/collapseMode must be one of/);
    expect(plan.problems.join('\n')).toMatch(/startPage "gibt-es-nicht"/);
  });

  it('lässt einen Tausch zu, der nur als Ganzes gültig ist', () => {
    const verschachtelt = [seite(1), seite(2, { parentId: 1 })];
    const plan = planNavigation(
      verschachtelt,
      [
        { pageId: 2, parentId: null },
        { pageId: 1, parentId: 2 },
      ],
      undefined
    );
    expect(plan.problems).toEqual([]);
  });

  it(`erlaubt höchstens ${NAV_MAX_DEPTH + 1} Ebenen`, () => {
    const kette = [seite(1), seite(2, { parentId: 1 }), seite(3, { parentId: 2 }), seite(4)];
    expect(planNavigation(kette, [{ pageId: 4, parentId: 3 }], undefined).problems).toEqual([
      `page 4: the menu allows at most ${NAV_MAX_DEPTH + 1} levels.`,
    ]);
  });

  it('setzt die Startseite mit "" zurück', () => {
    expect(planNavigation(bestand, [], '').startPage).toBeNull();
  });
});
