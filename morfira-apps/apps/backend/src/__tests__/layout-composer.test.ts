import { describe, it, expect } from 'vitest';
import {
  composePageLayout,
  kopfNachVorn,
  movedBelowSplit,
  SECTION_KINDS,
  type PageSection,
  type GridLayout,
} from '../services/ai/layout-composer.js';
import { PAGE_ARCHETYPES } from '../services/ai/page-archetypes.js';
import { collectDesignProblems, type DesignLayouts } from '@morfira/builder-shared';

/**
 * As an element for the design linter. A text carries a heading here: since ADR 0482 the
 * linter checks the header by the shell's rule (`hatSeitenKopf`) — a text without a heading is not one.
 */
function alsDesignElement(e: { elementId: number; elementType: string }) {
  const kopf =
    e.elementType === 'text'
      ? { config: { renderMode: 'markdown', content: '# Titel\n\nZweck der Seite.' } }
      : e.elementType === 'markdown'
        ? { config: { content: '# Titel' } }
        : {};
  return { id: e.elementId, type: e.elementType, ref: `e${e.elementId}`, ...kopf };
}

function el(elementId: number, elementType: string) {
  return { elementId, elementType };
}

function itemOf(layout: GridLayout, elementId: number) {
  const item = layout.items.find((i) => i.elementId === elementId);
  expect(item, `element ${elementId} missing from layout`).toBeDefined();
  return item!;
}

/** Every element exactly once, nothing overlaps, nothing leaves the 12-column grid. */
function assertLayoutInvariants(layout: GridLayout, elementIds: number[]) {
  expect(layout.items.map((i) => i.elementId).sort()).toEqual([...elementIds].sort());
  for (const item of layout.items) {
    expect(item.x).toBeGreaterThanOrEqual(0);
    expect(item.x + item.w).toBeLessThanOrEqual(layout.gridCols);
    expect(item.w).toBeGreaterThan(0);
    expect(item.h).toBeGreaterThan(0);
  }
  for (const a of layout.items) {
    for (const b of layout.items) {
      if (a === b) continue;
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap, `items ${a.elementId} and ${b.elementId} overlap`).toBe(false);
    }
  }
}

describe('composePageLayout (semantic layout grammar, Phase 1)', () => {
  const dashboard: PageSection[] = [
    { kind: 'page-header', elements: [el(1, 'text')] },
    { kind: 'kpi-row', elements: [el(2, 'kpi'), el(3, 'kpi'), el(4, 'kpi'), el(5, 'kpi')] },
    { kind: 'split', elements: [el(6, 'chart'), el(7, 'chart')] },
    { kind: 'full', elements: [el(8, 'table')] },
  ];

  it('composes a dashboard into clean rows on the default breakpoint', () => {
    const { default: layout } = composePageLayout(dashboard);
    expect(itemOf(layout, 1)).toMatchObject({ x: 0, y: 0, w: 12, h: 2 });
    // Four KPI tiles share one row…
    expect([2, 3, 4, 5].map((id) => itemOf(layout, id))).toEqual([
      { elementId: 2, x: 0, y: 2, w: 3, h: 2 },
      { elementId: 3, x: 3, y: 2, w: 3, h: 2 },
      { elementId: 4, x: 6, y: 2, w: 3, h: 2 },
      { elementId: 5, x: 9, y: 2, w: 3, h: 2 },
    ]);
    // …the chart pair splits the next row, the table takes a full-width row below.
    expect(itemOf(layout, 6)).toMatchObject({ x: 0, y: 4, w: 6, h: 5 });
    expect(itemOf(layout, 7)).toMatchObject({ x: 6, y: 4, w: 6, h: 5 });
    expect(itemOf(layout, 8)).toMatchObject({ x: 0, y: 9, w: 12, h: 6 });
    assertLayoutInvariants(layout, [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('derives tablet (tiles two per row) and mobile (full-width stack) automatically', () => {
    const { tablet, mobile } = composePageLayout(dashboard);
    // Tablet: KPI tiles wrap into two rows of two.
    expect([2, 3, 4, 5].map((id) => itemOf(tablet, id))).toEqual([
      { elementId: 2, x: 0, y: 2, w: 6, h: 2 },
      { elementId: 3, x: 6, y: 2, w: 6, h: 2 },
      { elementId: 4, x: 0, y: 4, w: 6, h: 2 },
      { elementId: 5, x: 6, y: 4, w: 6, h: 2 },
    ]);
    assertLayoutInvariants(tablet, [1, 2, 3, 4, 5, 6, 7, 8]);
    // Mobile: everything stacks full width in section order.
    for (const item of mobile.items) {
      expect(item.x).toBe(0);
      expect(item.w).toBe(12);
    }
    const ys = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => itemOf(mobile, id).y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    assertLayoutInvariants(mobile, [1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('ein Formular nimmt die Höhe seiner Felder — auch unter der Vorgabe (EL7)', () => {
    // Cooling log in the village shop: the default of 7 rows left an empty area under three fields.
    const seiten = (hoehe?: number) =>
      composePageLayout([
        { kind: 'page-header', elements: [el(1, 'text')] },
        { kind: 'form', elements: [{ ...el(2, 'record-form'), ...(hoehe ? { hoehe } : {}) }] },
        { kind: 'full', elements: [el(3, 'table')] },
      ]);
    expect(itemOf(seiten().default, 2).h).toBe(7);
    const { default: layout } = seiten(3);
    expect(itemOf(layout, 2).h).toBe(3);
    expect(itemOf(layout, 3).y).toBe(itemOf(layout, 2).y + 3);
    assertLayoutInvariants(layout, [1, 2, 3]);
  });

  it('renders liste-detail as filter row plus an 8+4 main/side split', () => {
    const { default: layout } = composePageLayout([
      { kind: 'page-header', elements: [el(1, 'text')] },
      { kind: 'filter-bar', elements: [el(2, 'search'), el(3, 'dropdown')] },
      { kind: 'main', elements: [el(4, 'table')] },
      { kind: 'side', elements: [el(5, 'detail-card'), el(6, 'record-history')] },
    ]);
    expect(itemOf(layout, 2)).toMatchObject({ x: 0, y: 2, w: 4, h: 2 });
    expect(itemOf(layout, 3)).toMatchObject({ x: 4, y: 2, w: 4, h: 2 });
    expect(itemOf(layout, 4)).toMatchObject({ x: 0, y: 4, w: 8, h: 6 });
    // Same height as the list next to it — one row, one height (designUnevenRow).
    expect(itemOf(layout, 5)).toMatchObject({ x: 8, y: 4, w: 4, h: 6 });
    expect(itemOf(layout, 6)).toMatchObject({ x: 8, y: 10, w: 4, h: 5 });
    assertLayoutInvariants(layout, [1, 2, 3, 4, 5, 6]);
  });

  it('puts a record form into the detail column next to the list (D13)', () => {
    const { default: layout, tablet } = composePageLayout([
      { kind: 'main', elements: [el(1, 'table')], fill: true },
      { kind: 'side', elements: [el(2, 'record-form')] },
    ]);
    // Before: minW 6 > 4 → below the list, x 0, y 6, w 10.
    expect(itemOf(layout, 1)).toMatchObject({ x: 0, y: 0, w: 8, h: 7, fillY: true });
    expect(itemOf(layout, 2)).toMatchObject({ x: 8, y: 0, w: 4, h: 7 });
    assertLayoutInvariants(layout, [1, 2]);
    // On the tablet it stays a stack.
    expect(itemOf(tablet, 2)).toMatchObject({ x: 0, y: itemOf(tablet, 1).h });
  });

  it('names what the desktop split had to put below it, and why (D13)', () => {
    expect(
      movedBelowSplit([
        { kind: 'main', elements: [el(1, 'chart')] },
        { kind: 'side', elements: [el(2, 'table'), el(3, 'record-form')] },
        { kind: 'split', elements: [el(4, 'chart'), el(5, 'kanban')] },
      ])
    ).toEqual([
      { elementId: 2, elementType: 'table', minW: 8, columnW: 4 },
      { elementId: 5, elementType: 'kanban', minW: 8, columnW: 6 },
    ]);
  });

  it.each(PAGE_ARCHETYPES.map((a) => a.key))(
    'archetype "%s" passes the design linter on every breakpoint',
    (key) => {
      const archetype = PAGE_ARCHETYPES.find((a) => a.key === key)!;
      const typical: Record<string, string[]> = {
        'page-header': ['page-header'],
        'kpi-row': ['kpi', 'kpi', 'kpi'],
        'filter-bar': ['search', 'dropdown'],
        split: ['chart', 'chart'],
        main: ['table'],
        side: ['record-form'],
        form: ['record-form'],
        full: ['table'],
        lists: ['table', 'table', 'table'],
      };
      let id = 0;
      const sections: PageSection[] = archetype.sections.map((kind) => ({
        kind,
        elements: (kind === 'full' && key === 'arbeitsvorrat' ? ['kanban'] : typical[kind]!).map(
          (type) => el(++id, type)
        ),
        ...(archetype.fill === kind ? { fill: true } : {}),
      }));
      const layouts = composePageLayout(sections);
      const elements = sections.flatMap((s) => s.elements.map(alsDesignElement));
      expect(collectDesignProblems(elements, layouts as unknown as DesignLayouts)).toEqual([]);
    }
  );

  it('drops the side column under main on tablet', () => {
    const { tablet } = composePageLayout([
      { kind: 'main', elements: [el(1, 'table')] },
      { kind: 'side', elements: [el(2, 'detail-card')] },
    ]);
    expect(itemOf(tablet, 1)).toMatchObject({ x: 0, y: 0, w: 12 });
    expect(itemOf(tablet, 2).y).toBeGreaterThanOrEqual(itemOf(tablet, 1).h);
    expect(itemOf(tablet, 2).w).toBe(12);
  });

  it('centers forms in a readable column on every breakpoint', () => {
    const sections: PageSection[] = [
      { kind: 'page-header', elements: [el(1, 'text')] },
      { kind: 'form', elements: [el(2, 'record-form')] },
    ];
    const { default: def, tablet, mobile } = composePageLayout(sections);
    expect(itemOf(def, 2)).toMatchObject({ x: 2, y: 2, w: 8, h: 7 });
    expect(itemOf(tablet, 2)).toMatchObject({ x: 1, y: 2, w: 10, h: 7 });
    expect(itemOf(mobile, 2)).toMatchObject({ x: 0, y: 2, w: 12, h: 7 });
  });

  it('ein Formular bei einer Liste in voller Breite ist am Tablet genauso breit (BA31)', () => {
    const mit = (liste: PageSection) =>
      composePageLayout([liste, { kind: 'form', elements: [el(2, 'record-form')] }]);
    for (const liste of [
      { kind: 'full', elements: [el(1, 'table')] },
      { kind: 'full', elements: [el(1, 'tabs')] },
      { kind: 'lists', elements: [el(1, 'table')] },
    ] as PageSection[]) {
      const { default: def, tablet } = mit(liste);
      expect(itemOf(tablet, 2)).toMatchObject({ x: 0, w: 12 });
      // On the desktop it stays a readable column.
      expect(itemOf(def, 2)).toMatchObject({ x: 2, w: 8 });
    }
    // Counter-check: next to tiles only, the centered column stays.
    const kacheln = mit({ kind: 'kpi-row', elements: [el(1, 'kpi')] });
    expect(itemOf(kacheln.tablet, 2)).toMatchObject({ x: 1, w: 10 });
  });

  it('ein Formular im Abschnitt `full` nimmt die volle Breite, in der Hauptspalte deren Breite', () => {
    const voll = composePageLayout([{ kind: 'full', elements: [el(1, 'record-form')] }]);
    expect(itemOf(voll.default, 1)).toMatchObject({ x: 0, w: 12 });
    expect(itemOf(voll.tablet, 1)).toMatchObject({ x: 0, w: 12 });
    const spalte = composePageLayout([
      { kind: 'main', elements: [el(1, 'record-form')] },
      { kind: 'side', elements: [el(2, 'detail-card')] },
    ]);
    expect(itemOf(spalte.default, 1).w).toBe(8);
  });

  it('never squeezes a data-heavy element below its minimum width — it drops below the split', () => {
    const { default: layout } = composePageLayout([
      { kind: 'main', elements: [el(1, 'chart')] },
      { kind: 'side', elements: [el(2, 'table')] }, // a table (minW 8) cannot live in a 4-wide column
    ]);
    expect(itemOf(layout, 1)).toMatchObject({ x: 0, y: 0, w: 8, h: 5 });
    expect(itemOf(layout, 2)).toMatchObject({ x: 0, y: 5, w: 12, h: 6 });
    assertLayoutInvariants(layout, [1, 2]);
  });

  it('degrades an orphan side section to a full-width stack and honors maxW in full stacks', () => {
    const { default: layout } = composePageLayout([
      { kind: 'side', elements: [el(1, 'detail-card')] },
      { kind: 'full', elements: [el(2, 'kpi')] }, // a KPI never stretches across the page
    ]);
    expect(itemOf(layout, 1)).toMatchObject({ x: 0, y: 0, w: 12 });
    expect(itemOf(layout, 2).w).toBe(6);
  });

  it('sizes KPI rows by tile count (1→4, 2→6, 3→4 columns wide)', () => {
    const widthFor = (count: number) => {
      const kpis = Array.from({ length: count }, (_, i) => el(i + 1, 'kpi'));
      const { default: layout } = composePageLayout([{ kind: 'kpi-row', elements: kpis }]);
      return itemOf(layout, 1).w;
    };
    expect(widthFor(1)).toBe(4);
    expect(widthFor(2)).toBe(6);
    expect(widthFor(3)).toBe(4);
    expect(widthFor(4)).toBe(3);
  });

  it('gives a metric-group in a KPI row the whole row; single tiles around it pack as before (ADR 0491)', () => {
    // Until ADR 0491 the group in `kpi-row` got 4 of 12 columns like a single tile.
    for (const bp of ['default', 'tablet', 'mobile'] as const) {
      const allein = composePageLayout([{ kind: 'kpi-row', elements: [el(1, 'metric-group')] }]);
      expect(itemOf(allein[bp], 1), bp).toMatchObject({ x: 0, w: 12 });
    }
    const { default: d, tablet: t } = composePageLayout([
      {
        kind: 'kpi-row',
        elements: [el(1, 'kpi'), el(2, 'kpi'), el(3, 'metric-group'), el(4, 'kpi')],
      },
    ]);
    // Two tiles share the first row (6 each), the group stands alone below, the last
    // tile below that like a single one (4 — “1 tile reads as a card”).
    expect(itemOf(d, 1)).toMatchObject({ x: 0, y: 0, w: 6 });
    expect(itemOf(d, 2)).toMatchObject({ x: 6, y: 0, w: 6 });
    expect(itemOf(d, 3)).toMatchObject({ x: 0, w: 12 });
    expect(itemOf(d, 3).y).toBe(itemOf(d, 1).y + itemOf(d, 1).h);
    expect(itemOf(d, 4)).toMatchObject({ x: 0, w: 4 });
    expect(itemOf(d, 4).y).toBe(itemOf(d, 3).y + itemOf(d, 3).h);
    expect(itemOf(t, 3)).toMatchObject({ x: 0, w: 12 });
    // Unchanged without a group.
    const nurKacheln = composePageLayout([
      { kind: 'kpi-row', elements: [el(1, 'kpi'), el(2, 'kpi'), el(3, 'kpi')] },
    ]).default;
    expect([1, 2, 3].map((i) => itemOf(nurKacheln, i).w)).toEqual([4, 4, 4]);
  });

  it('keeps every archetype expressible in the section grammar', () => {
    for (const archetype of PAGE_ARCHETYPES) {
      for (const kind of archetype.sections) {
        expect(SECTION_KINDS).toContain(kind);
      }
      // An archetype's fill section must be one of its sections (ADR 0187).
      if (archetype.fill) expect(archetype.sections).toContain(archetype.fill);
    }
  });

  describe('füllende Abschnitte (ADR 0187)', () => {
    const sections: PageSection[] = [
      { kind: 'page-header', elements: [el(1, 'text')] },
      { kind: 'kpi-row', elements: [el(2, 'kpi'), el(3, 'kpi')] },
      { kind: 'main', elements: [el(4, 'table')], fill: true },
      { kind: 'side', elements: [el(5, 'detail-card')] },
    ];

    it('markiert die Elemente des Abschnitts auf allen drei Breakpoints — nur sie', () => {
      const layouts = composePageLayout(sections);
      for (const bp of ['default', 'tablet', 'mobile'] as const) {
        expect(itemOf(layouts[bp], 4).fillY).toBe(true);
        for (const id of [1, 2, 3, 5]) expect(itemOf(layouts[bp], id).fillY).toBeUndefined();
        assertLayoutInvariants(layouts[bp], [1, 2, 3, 4, 5]);
      }
    });

    it('lässt die Geometrie unverändert — füllen ist eine Absicht, keine Koordinate', () => {
      const ohne = composePageLayout(sections.map(({ fill: _fill, ...rest }) => rest));
      const mit = composePageLayout(sections);
      for (const bp of ['default', 'tablet', 'mobile'] as const) {
        expect(mit[bp].items.map(({ fillY: _f, ...geo }) => geo)).toEqual(ohne[bp].items);
      }
    });

    it('setzt die Arbeitsfläche für Desktop und Tablet, nie für Mobil', () => {
      const layouts = composePageLayout(sections, { fit: 'viewport' });
      expect(layouts.default.fit).toBe('viewport');
      expect(layouts.tablet.fit).toBe('viewport');
      expect(layouts.mobile.fit).toBeUndefined();
      expect(composePageLayout(sections).default).not.toHaveProperty('fit');
    });
  });
});

describe('Abschnitt „lists“: mehrere Listen untereinander, jede in Inhaltshöhe (EL7)', () => {
  // Home page of the Elektro app (run 915): three lists with a fixed height — the empty one left an
  // empty area, the full ones scrolled inside. Now small as a minimum height, the grid lets them grow.
  const start: PageSection[] = [
    { kind: 'page-header', elements: [{ elementId: 1, elementType: 'text' }] },
    {
      kind: 'kpi-row',
      elements: [
        { elementId: 2, elementType: 'kpi' },
        { elementId: 3, elementType: 'kpi' },
      ],
    },
    {
      kind: 'lists',
      elements: [
        { elementId: 4, elementType: 'table' },
        { elementId: 5, elementType: 'table' },
        { elementId: 6, elementType: 'table' },
      ],
    },
  ];

  it('stapelt die Listen über die volle Breite, nach Inhalt, auf allen Geräten', () => {
    const layouts = composePageLayout(start);
    for (const bp of ['default', 'tablet', 'mobile'] as const) {
      const listen = layouts[bp].items.filter((i) => i.elementId >= 4);
      expect(listen.map((i) => i.fitContent)).toEqual([true, true, true]);
      expect(listen.every((i) => i.x === 0 && i.w === 12)).toBe(true);
      for (let k = 1; k < listen.length; k++) {
        expect(listen[k]!.y).toBe(listen[k - 1]!.y + listen[k - 1]!.h);
      }
    }
    // Small as a minimum height — smaller than a table's default, which would otherwise leave an empty area.
    const erste = layouts.default.items.find((i) => i.elementId === 4)!;
    expect(erste.h).toBeLessThan(6);
    expect(layouts.default.items.find((i) => i.elementId === 1)).not.toHaveProperty('fitContent');
  });

  it('ist linter-frei', () => {
    const elements = start.flatMap((s) => s.elements.map(alsDesignElement));
    expect(
      collectDesignProblems(elements, composePageLayout(start) as unknown as DesignLayouts)
    ).toEqual([]);
  });
});

describe('Seitenkopf an den Anfang (ADR 0482)', () => {
  it('holt ihn aus jedem Abschnitt in einen Kopf-Abschnitt ganz oben', () => {
    const { sections, verschoben } = kopfNachVorn([
      { kind: 'kpi-row', elements: [el(1, 'kpi'), el(2, 'kpi')] },
      { kind: 'full', elements: [el(3, 'table'), el(9, 'page-header')] },
    ]);
    expect(verschoben).toEqual([9]);
    expect(sections[0]).toEqual({ kind: 'page-header', elements: [el(9, 'page-header')] });
    expect(sections[2]!.elements).toEqual([el(3, 'table')]);
  });

  it('stellt ihn vor einen Text-Kopf im vorhandenen Kopf-Abschnitt', () => {
    const { sections, verschoben } = kopfNachVorn([
      { kind: 'page-header', elements: [el(1, 'text'), el(9, 'page-header')] },
      { kind: 'full', elements: [el(3, 'table')] },
    ]);
    expect(verschoben).toEqual([9]);
    expect(sections[0]!.elements.map((e) => e.elementId)).toEqual([9, 1]);
  });

  it('nimmt einen Kopf-Abschnitt von weiter unten mit nach oben', () => {
    const { sections } = kopfNachVorn([
      { kind: 'full', elements: [el(3, 'table')] },
      { kind: 'page-header', elements: [el(1, 'text'), el(9, 'page-header')] },
    ]);
    expect(sections.map((s) => s.kind)).toEqual(['page-header', 'full']);
    expect(sections[0]!.elements.map((e) => e.elementId)).toEqual([9, 1]);
  });

  it('ändert nichts, wenn er schon vorn steht — und ohne Seitenkopf erst recht nicht', () => {
    const richtig: PageSection[] = [
      { kind: 'page-header', elements: [el(9, 'page-header'), el(1, 'text')] },
      { kind: 'full', elements: [el(3, 'table')] },
    ];
    expect(kopfNachVorn(richtig)).toEqual({ sections: richtig, verschoben: [] });
    const ohne: PageSection[] = [{ kind: 'full', elements: [el(3, 'table')] }];
    expect(kopfNachVorn(ohne).sections).toBe(ohne);
  });

  it('composePageLayout setzt ihn auf jedem Gerät oben auf eine Rasterzeile, volle Breite', () => {
    const layouts = composePageLayout([
      { kind: 'main', elements: [el(3, 'table')] },
      { kind: 'side', elements: [el(4, 'record-form')] },
      { kind: 'full', elements: [el(9, 'page-header')] },
    ]);
    for (const bp of ['default', 'tablet', 'mobile'] as const) {
      const kopf = layouts[bp].items.find((i) => i.elementId === 9)!;
      expect(kopf).toEqual({ elementId: 9, x: 0, y: 0, w: 12, h: 1 });
      expect(Math.min(...layouts[bp].items.filter((i) => i.elementId !== 9).map((i) => i.y))).toBe(
        1
      );
    }
  });
});
