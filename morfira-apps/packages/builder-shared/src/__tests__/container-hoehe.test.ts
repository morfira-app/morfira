import { describe, it, expect } from 'vitest';
import {
  aufgabeZeilenbedarf,
  containerZeilenbedarf,
  formularZeilenbedarf,
  formularZeilenbedarfAuto,
  type HoehenElement,
} from '../container-hoehe.js';
import { collectDesignProblems } from '../design-problems.js';
import { collectPageProblems } from '../builder-problems.js';

const RASTER = { rowHeight: 60, gap: 8 };
const feld = (id: number, extra: Record<string, unknown> = {}): HoehenElement => ({
  id,
  type: 'input',
  config: { label: 'Feld', ...extra },
});

/** The tab “Neues Buch” (new book) of the page “Bücher” (books), as the assistant built it on 2026-10-30. */
const buecher: HoehenElement[] = [
  {
    id: 1,
    type: 'tabs',
    config: {
      tabs: [
        { label: 'Bücherliste', children: [2] },
        { label: 'Neues Buch', children: [3, 4, 5, 6, 7, 8, 9, 10, 11] },
      ],
    },
  },
  { id: 2, type: 'table', config: {} },
  feld(3, { helpText: 'Mit dem Scanner in dieses Feld scannen …' }),
  { id: 4, type: 'button', config: { label: 'Daten laden' } },
  feld(5),
  feld(6),
  feld(7),
  feld(8),
  { id: 9, type: 'dropdown', config: { label: 'Besitzer' } },
  feld(10),
  { id: 11, type: 'button', config: { label: 'Buch speichern' } },
];
const byId = new Map(buecher.map((e) => [e.id, e]));

describe('Zeilenbedarf eines Reiter-Blocks', () => {
  it('rechnet den höchsten Reiter (gemessen: ≈ 650 px ⇒ 10 Zeilen statt der Vorgabe 6)', () => {
    expect(containerZeilenbedarf(buecher[0]!, byId, RASTER)).toBe(10);
  });

  it('zählt nebeneinander stehende Kinder als eine Zeile (ADR 0370)', () => {
    // 8+4 | 12 | 6+4+2 | 6+6 | full: five rows instead of nine. The ISBN with help text (98 px) is
    // the tallest child of its row; the button next to it no longer counts.
    const breiten: Record<number, number> = { 3: 8, 4: 4, 6: 6, 7: 4, 8: 2, 9: 6, 10: 6 };
    const nebeneinander = buecher.map((e) =>
      breiten[e.id] ? { ...e, config: { ...(e.config as object), slotSpan: breiten[e.id] } } : e
    );
    const map = new Map(nebeneinander.map((e) => [e.id, e]));
    // 46 Rahmen + 98 + 62 + 62 + 62 + 38 + 4 · 8 Abstand = 400 px ⇒ 6 Zeilen.
    expect(containerZeilenbedarf(nebeneinander[0]!, map, RASTER)).toBe(6);
  });

  it('zählt keinen Reiter mit anpassbarem Inhalt (eine Tabelle scrollt innen, wie sie soll)', () => {
    const nurListe = { id: 1, type: 'tabs', config: { tabs: [{ label: 'L', children: [2] }] } };
    expect(containerZeilenbedarf(nurListe, byId, RASTER)).toBeNull();
  });

  it('schätzt nur Reiter — andere Container bleiben außen vor', () => {
    expect(
      containerZeilenbedarf({ id: 1, type: 'container', config: { children: [5] } }, byId, RASTER)
    ).toBeNull();
  });
});

describe('Linter: Reiter schneidet ab, Verweis ins Leere (Seite „Bücher")', () => {
  const layout = (h: number, fillY?: boolean) => ({
    default: {
      rowHeight: 60,
      gap: 8,
      items: [{ elementId: 1, x: 0, y: 0, w: 12, h, ...(fillY ? { fillY } : {}) }],
    },
  });
  const design = (h: number, fillY?: boolean) =>
    collectDesignProblems(
      buecher.map((e) => ({ id: e.id, type: e.type, ref: `r${e.id}`, config: e.config })),
      layout(h, fillY)
    ).filter((p) => p.messageKey === 'problems.designContainerClipped');

  it('warnt, wenn die Zelle zu niedrig ist — nicht, wenn sie reicht oder füllt', () => {
    expect(design(6).map((p) => p.messageParams)).toEqual([{ name: 'r1', h: 6, needed: 10 }]);
    expect(design(10)).toEqual([]);
    expect(design(6, true)).toEqual([]);
  });

  // ADR 0486: From generation 2, a tab on scrolling pages grows with its content (ADR 0483) — the fixed
  // row count then cuts nothing off. On a workspace, with `fitContent: false` or in generation 1 the
  // finding remains.
  const designMit = (generation: number, extra: { fit?: 'viewport'; fitContent?: boolean } = {}) =>
    collectDesignProblems(
      buecher.map((e) => ({ id: e.id, type: e.type, ref: `r${e.id}`, config: e.config })),
      {
        default: {
          rowHeight: 60,
          gap: 8,
          ...(extra.fit ? { fit: extra.fit } : {}),
          items: [
            {
              elementId: 1,
              x: 0,
              y: 0,
              w: 12,
              h: 6,
              ...(extra.fitContent !== undefined ? { fitContent: extra.fitContent } : {}),
            },
          ],
        },
      },
      undefined,
      { generation }
    ).filter((p) => p.messageKey === 'problems.designContainerClipped');

  it('Generation 2: der wachsende Reiter schneidet nicht ab — Arbeitsfläche und feste Höhe schon', () => {
    expect(designMit(2)).toEqual([]);
    expect(designMit(1)).toHaveLength(1);
    expect(designMit(2, { fit: 'viewport' })).toHaveLength(1);
    expect(designMit(2, { fitContent: false })).toHaveLength(1);
    // An explicit `fitContent` grows in every generation — up to 640 px; 10 rows ≈ 672 px do not.
    expect(designMit(1, { fitContent: true })).toHaveLength(1);
  });

  const tote = (els: Array<{ id: number; ref_name: string; config: unknown }>) =>
    collectPageProblems(els.map((e) => ({ ...e, type: 'x' })))
      .filter((p) => p.messageKey === 'problems.deadRefField')
      .map((p) => p.messageParams);

  it('meldet submitRef und clearRefs auf ein Element, das es nicht gibt', () => {
    expect(
      tote([
        { id: 1, ref_name: 'isbn_scan', config: { submitRef: 'daten_laden' } },
        { id: 2, ref_name: 'button_11', config: { clearRefs: 'isbn_scan, titel_scan' } },
      ])
    ).toEqual([
      { ref: 'daten_laden', field: 'submitRef', element: 'isbn_scan' },
      { ref: 'titel_scan', field: 'clearRefs', element: 'button_11' },
    ]);
  });

  it('meldet focusRef auf ein Element, das es nicht gibt (ADR 0372)', () => {
    expect(
      tote([
        { id: 1, ref_name: 'isbn_scan', config: {} },
        { id: 2, ref_name: 'speichern', config: { focusRef: 'isbn' } },
        { id: 3, ref_name: 'speichern_2', config: { focusRef: 'isbn_scan' } },
      ])
    ).toEqual([{ ref: 'isbn', field: 'focusRef', element: 'speichern' }]);
  });

  it('lässt virtuelle Namen zu: resultMappings schreibt, valueRef/beforeRef liest (ADR 0117)', () => {
    expect(
      tote([
        {
          id: 1,
          ref_name: 'vergleich_knopf',
          config: { action: { resultMappings: { a: 'snap_current' } } },
        },
        { id: 2, ref_name: 'diff', config: { beforeRef: 'snap_current' } },
      ])
    ).toEqual([]);
    // A write target that nobody reads and that is not an element goes nowhere.
    expect(
      tote([{ id: 1, ref_name: 'k', config: { action: { resultMappings: { t: 'titel' } } } }])
    ).toEqual([{ ref: 'titel', field: 'resultMappings', element: 'k' }]);
  });
});

describe('formularZeilenbedarf (EL7)', () => {
  const text = { type: 'text' };
  it('drei Felder nebeneinander brauchen drei Rasterzeilen, nicht die Vorgabe von sieben', () => {
    // Cooling log in the Dorfladen: device, temperature, shift — one field row + buttons ≈ 156 px.
    expect(formularZeilenbedarf([text, text, text], 3, RASTER)).toBe(3);
  });
  it('untereinander wächst es mit jedem Feld, mehrzeilige Felder zählen mehr', () => {
    const vier = formularZeilenbedarf([text, text, text, text], 1, RASTER);
    expect(formularZeilenbedarf([text, text, text, { type: 'textarea' }], 1, RASTER)).toBe(
      vier + 1
    );
    expect(vier).toBeGreaterThan(formularZeilenbedarf([text, text], 1, RASTER));
  });
  it('ein Hilfetext macht sein Feld höher, in schmalen Spalten mehr (Pflege-Lauf 925)', () => {
    // Cooling log after the maintenance run: five fields in three columns, “Maßnahme” (action) with a
    // 113-character hint — calculated without the hint it was 4 rows, and the form scrolled inside.
    const hinweis = { type: 'text', helpText: 'x'.repeat(113) };
    const kuehl = [text, text, text, text, hinweis];
    expect(formularZeilenbedarf(kuehl, 3, RASTER, true)).toBe(5);
    expect(formularZeilenbedarf([text, text, text, text, text], 3, RASTER, true)).toBe(4);
    // Every wrapped line counts: 300 characters in a third column are ten lines.
    const lang = { type: 'text', helpText: 'x'.repeat(300) };
    expect(formularZeilenbedarf([lang], 3, RASTER)).toBeGreaterThanOrEqual(
      formularZeilenbedarf([text], 3, RASTER) + 2
    );
    // Across the full width the same hint wraps less often than in a third column.
    const breit =
      formularZeilenbedarf([hinweis], 1, RASTER) - formularZeilenbedarf([text], 1, RASTER);
    expect(breit).toBeLessThanOrEqual(1);
    expect(formularZeilenbedarf([{ type: 'text', helpText: '  ' }], 1, RASTER)).toBe(
      formularZeilenbedarf([text], 1, RASTER)
    );
  });
  it('eine Rasterzeile ist so hoch wie ihr höchstes Feld; ein Titel kostet eine halbe Zeile', () => {
    const zwei = formularZeilenbedarf([text, { type: 'textarea' }], 2, RASTER);
    expect(zwei).toBe(formularZeilenbedarf([{ type: 'textarea' }], 1, RASTER));
    expect(formularZeilenbedarf([text], 1, RASTER, true)).toBeGreaterThanOrEqual(
      formularZeilenbedarf([text], 1, RASTER)
    );
  });
});

describe('formularZeilenbedarfAuto — das Formular zu zweit (ADR 0485/0491)', () => {
  const kurz = (name: string) => ({ name, type: 'text', maxLength: 40 });
  const acht = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(kurz);
  it('acht kurze Felder stehen in vier Zeilen — weniger Höhe als einspaltig', () => {
    const auto = formularZeilenbedarfAuto(acht, undefined, RASTER);
    // The same height as a fixed grid with two columns: four field rows.
    expect(auto).toBe(formularZeilenbedarf(acht, 2, RASTER));
    expect(auto).toBeLessThan(formularZeilenbedarf(acht, 1, RASTER));
  });
  it('ein langes Feld steht allein, und das kurze davor auch (Lesereihenfolge)', () => {
    const notiz = { name: 'notiz', type: 'textarea' };
    // a | notiz | b c  → drei Zeilen statt zwei.
    const mit = formularZeilenbedarfAuto(
      [kurz('a'), notiz, kurz('b'), kurz('c')],
      undefined,
      RASTER
    );
    const ohne = formularZeilenbedarfAuto(
      [kurz('a'), kurz('b'), kurz('c'), kurz('d')],
      undefined,
      RASTER
    );
    expect(mit).toBeGreaterThan(ohne);
  });
  it('jede Zwischenüberschrift kostet Höhe, eine Gruppe ohne Feld nicht', () => {
    const ohne = formularZeilenbedarfAuto(acht, undefined, RASTER);
    const gruppen = [
      { field: 'a', title: 'Kunde' },
      { field: 'c', title: 'Anschrift' },
      { field: 'e', title: 'Kontakt' },
      { field: 'g', title: 'Notizen' },
    ];
    expect(formularZeilenbedarfAuto(acht, gruppen, RASTER)).toBeGreaterThan(ohne);
    expect(formularZeilenbedarfAuto(acht, [{ field: 'gibt-es-nicht', title: 'X' }], RASTER)).toBe(
      ohne
    );
  });
});

describe('aufgabeZeilenbedarf (Demo-Befund EA2)', () => {
  const raster = { rowHeight: 60, gap: 8 };
  const px = (zeilen: number) => zeilen * raster.rowHeight + (zeilen - 1) * raster.gap;

  it('die Angebotsprüfung mit fünf Feldern bekommt mehr als die Vorgabe von fünf Zeilen', () => {
    const felder = [{}, {}, { type: 'number' }, { type: 'number' }, { type: 'file' }];
    const zeilen = aufgabeZeilenbedarf(felder, raster);
    expect(zeilen).toBeGreaterThan(5);
    // measured: a good 500 px — the rows must hold it
    expect(px(zeilen)).toBeGreaterThanOrEqual(505);
  });

  it('ein Raster braucht mehr Platz als ein einzelnes Feld', () => {
    expect(aufgabeZeilenbedarf([{ type: 'rows' }], raster)).toBeGreaterThan(
      aufgabeZeilenbedarf([{ type: 'text' }], raster)
    );
  });

  it('ohne Felder bleibt der Rahmen (Meldung, Begründung, Knöpfe)', () => {
    expect(px(aufgabeZeilenbedarf([], raster))).toBeGreaterThanOrEqual(240);
  });
});
