import { describe, expect, it } from 'vitest';
import {
  fillWeight,
  gridColumnOf,
  HOEHE_AUS_INHALT_ELEMENT_TYPES,
  KOPF_SPUR,
  mitHoeheAusInhalt,
  inhaltsGrenzePx,
  INHALT_MAX_PX,
  mitInhaltshoeheAlsVorgabe,
  inhaltsGrenzeCss,
  BIS_ANZEIGE_ELEMENT_TYPES,
  NACH_INHALT_ELEMENT_TYPES,
  OHNE_SCROLLKANTE_ELEMENT_TYPES,
  nimmtInhaltshoehe,
  seiteWaechstNachInhalt,
  planGridRows,
  waechstMitInhalt,
  fuellMindestPx,
  FUELL_MINDEST_ZEILEN,
  OHNE_MINDESTHOEHE_ELEMENT_TYPES,
} from '../layout-fill.js';

// Guiding example: KPI row on top, table fills, detail column on the right, totals row at the
// bottom.
const kpi = { x: 0, y: 0, w: 12, h: 2 };
const table = { x: 0, y: 2, w: 8, h: 4 };
const side = { x: 8, y: 2, w: 4, h: 2 };
const footer = { x: 0, y: 6, w: 12, h: 1 };

describe('fillWeight', () => {
  it('liest true als Anteil 1 und Zahlen als Gewicht', () => {
    expect(fillWeight(true)).toBe(1);
    expect(fillWeight(3)).toBe(3);
  });

  it('wertet aus, abwesend und Unsinn als „füllt nicht"', () => {
    for (const v of [undefined, false, 0, -2, Number.NaN]) expect(fillWeight(v)).toBe(0);
  });
});

describe('planGridRows', () => {
  it('lässt eine Seite ohne füllende Elemente unverändert', () => {
    const plan = planGridRows({ rowHeight: 60, items: [kpi, table, side, footer] });
    expect(plan).toEqual({ active: false, fit: 'scroll' });
  });

  it('streckt nur die Endzeile des füllenden Elements, mit fester Mindesthöhe', () => {
    const plan = planGridRows({
      rowHeight: 60,
      items: [kpi, { ...table, fillY: true }, side, footer],
    });
    expect(plan.active).toBe(true);
    expect(plan.rowTemplate).toBe('60px 60px 60px 60px 60px minmax(60px, 1fr) 60px');
  });

  it('nutzt nie eine inhaltsbemessene Spur — sonst bläht der Inhalt die Zelle auf (Spike V2)', () => {
    for (const fit of ['scroll', 'viewport'] as const) {
      const plan = planGridRows({ rowHeight: 60, fit, items: [{ ...table, fillY: true }] });
      // A bare `fr` track means `minmax(auto, 1fr)` — the `auto` is the content.
      expect(plan.rowTemplate).not.toMatch(/auto|(^|\s)\d+fr(?!\))/);
    }
  });

  it('lässt im Modus Arbeitsfläche das füllende Element schrumpfen — bis auf drei Zeilen (A4)', () => {
    const plan = planGridRows({
      rowHeight: 60,
      fit: 'viewport',
      items: [kpi, { ...table, fillY: true }, footer],
    });
    // Lower bound: three rows including two gaps (196 px), minus the three gaps that the four-row
    // element carries anyway, onto its three upper rows: (196 − 24) / 3 ≈ 57.34.
    expect(plan.rowTemplate).toBe(
      [
        '60px',
        '60px',
        'minmax(57.34px, 60px)',
        'minmax(57.34px, 60px)',
        'minmax(57.34px, 60px)',
        'minmax(0px, 1fr)',
        '60px',
      ].join(' ')
    );
  });

  it('A4: eine Liste über 18 festen Zeilen fällt am Tablet nicht auf ihre Abstände zusammen', () => {
    // `/elektro/auftraege`, tablet: list fills (6 rows), below it check block (6) and form (12).
    const plan = planGridRows({
      rowHeight: 60,
      gap: 8,
      fit: 'viewport',
      items: [
        { x: 0, y: 0, w: 12, h: 6, fillY: true },
        { x: 0, y: 6, w: 12, h: 6 },
        { x: 0, y: 12, w: 10, h: 12 },
      ],
    });
    const spuren = plan.rowTemplate!.split(/ (?![^(]*\))/);
    // Before: `minmax(0px, …)` in all six rows: the fixed rows did not fit, the list got
    // 0 + 5 × 8 = 40 px. Now the five upper rows carry (196 − 40) / 5 = 31.2 px each.
    expect(spuren.slice(0, 5)).toEqual(Array(5).fill('minmax(31.2px, 60px)'));
    expect(spuren[5]).toBe('minmax(0px, 1fr)');
    // Squeezed together, that is exactly the lower bound: 5 × 31.2 + 5 gaps = 196 px.
    expect(5 * 31.2 + 5 * 8).toBe(fuellMindestPx({ h: 6 }, { rowHeight: 60, gap: 8 }));
  });

  it('A4: teilt das füllende Element seine Zeilen, nimmt die Untergrenze den Nachbarn kaum etwas', () => {
    // `/elektro-v1/auftraege` on desktop: list across all 18 rows, next to it check block and form.
    // Placed on the last row, the lower bound would take height from the neighbors although the list
    // is 804 px tall (measured: check block 276 → 255 px). On the upper rows it is (196 − 17 × 8) / 17 ≈
    // 3.53 px per row — less than they have anyway; the last row stays free.
    const plan = planGridRows({
      rowHeight: 60,
      gap: 8,
      fit: 'viewport',
      items: [
        { x: 0, y: 0, w: 8, h: 18, fillY: true },
        { x: 8, y: 0, w: 4, h: 6 },
        { x: 8, y: 6, w: 4, h: 12 },
      ],
    });
    const spuren = plan.rowTemplate!.split(/ (?![^(]*\))/);
    expect(spuren[0]).toBe('minmax(3.53px, 60px)');
    expect(spuren[17]).toBe('minmax(0px, 1fr)');
  });

  it('A4: ein- bis dreizeilige füllende Elemente behalten ihre Höhe ganz', () => {
    const zwei = planGridRows({
      rowHeight: 60,
      fit: 'viewport',
      items: [{ x: 0, y: 0, w: 12, h: 2, fillY: true }],
    });
    expect(zwei.rowTemplate).toBe('minmax(60px, 60px) minmax(60px, 1fr)');
    const eine = planGridRows({
      rowHeight: 60,
      fit: 'viewport',
      items: [{ x: 0, y: 0, w: 12, h: 1, fillY: true }],
    });
    expect(eine.rowTemplate).toBe('minmax(60px, 1fr)');
  });

  it('A4: Untergrenze höchstens die eigene Höhe, mindestens eine Zeile', () => {
    const r = { rowHeight: 60, gap: 8 };
    expect(FUELL_MINDEST_ZEILEN).toBe(3);
    expect(fuellMindestPx({ h: 1 }, r)).toBe(60);
    expect(fuellMindestPx({ h: 2 }, r)).toBe(128);
    expect(fuellMindestPx({ h: 3 }, r)).toBe(196);
    expect(fuellMindestPx({ h: 10 }, r)).toBe(196);
    expect(fuellMindestPx({ h: 0 }, r)).toBe(60);
    // On a scrolling page `h` remains the lower bound, as before.
    const scroll = planGridRows({ rowHeight: 60, items: [{ ...table, fillY: true }] });
    expect(scroll.rowTemplate?.split(' ').at(-2)).toBe('minmax(60px,');
  });

  it('gewichtet mehrere füllende Elemente über ihren Anteil', () => {
    const plan = planGridRows({
      rowHeight: 40,
      items: [
        { x: 0, y: 0, w: 12, h: 2, fillY: 2 },
        { x: 0, y: 2, w: 12, h: 2, fillY: true },
      ],
    });
    expect(plan.rowTemplate).toBe('40px minmax(40px, 2fr) 40px minmax(40px, 1fr)');
  });

  it('nimmt beim Ende in derselben Zeile den größeren Anteil', () => {
    const plan = planGridRows({
      rowHeight: 60,
      items: [
        { x: 0, y: 0, w: 6, h: 2, fillY: 1 },
        { x: 6, y: 0, w: 6, h: 2, fillY: 3 },
      ],
    });
    expect(plan.rowTemplate).toBe('60px minmax(60px, 3fr)');
  });

  it('ist im Modus Arbeitsfläche auch ohne füllendes Element aktiv (die Seite wird fensterhoch)', () => {
    const plan = planGridRows({ rowHeight: 60, fit: 'viewport', items: [kpi] });
    expect(plan).toEqual({ active: true, fit: 'viewport', rowTemplate: '60px 60px', fills: true });
  });
});

describe('gridColumnOf', () => {
  it('spannt ohne fillX genau w Spalten', () => {
    expect(gridColumnOf({ x: 2, w: 4 })).toBe('3 / span 4');
  });

  it('reicht mit fillX bis zur letzten Rasterlinie', () => {
    expect(gridColumnOf({ x: 2, w: 4, fillX: true })).toBe('3 / -1');
  });
});

describe('Höhe nach Inhalt (Demo-Befund EL7)', () => {
  // Start page of the Elektro app: header, key figures, three lists one below the other.
  const kopf = { x: 0, y: 0, w: 12, h: 2 };
  const liste = (y: number) => ({ x: 0, y, w: 12, h: 3, fitContent: true });

  it('lässt die Endzeile jeder Liste mit dem Inhalt wachsen, ohne Hülle', () => {
    const plan = planGridRows({ rowHeight: 60, items: [kopf, liste(2), liste(5)] });
    expect(plan.active).toBe(true);
    expect(plan.fills).toBeUndefined();
    expect(plan.rowTemplate).toBe(
      '60px 60px 60px 60px minmax(60px, auto) 60px 60px minmax(60px, auto)'
    );
  });

  it('gilt nicht auf einer Arbeitsfläche und nicht neben eigenem Füllen', () => {
    const viewport = planGridRows({
      rowHeight: 60,
      fit: 'viewport',
      items: [kopf, liste(2), { ...liste(5), fillY: true }],
    });
    expect(viewport.rowTemplate).not.toContain('auto');
    const beides = planGridRows({ rowHeight: 60, items: [kopf, { ...liste(2), fillY: true }] });
    expect(beides.rowTemplate).toBe('60px 60px 60px 60px minmax(60px, 1fr)');
    expect(waechstMitInhalt({ ...liste(2), fillY: true }, 'scroll')).toBe(false);
    expect(waechstMitInhalt(liste(2), 'viewport')).toBe(false);
  });

  it('begrenzt die Zelle — nie unter der Mindesthöhe aus h', () => {
    expect(inhaltsGrenzePx(liste(2), { rowHeight: 60, gap: 8 })).toBe(INHALT_MAX_PX);
    const hoch = { ...liste(2), h: 12 };
    expect(inhaltsGrenzePx(hoch, { rowHeight: 60, gap: 8 })).toBe(12 * 60 + 11 * 8);
  });
});

describe('Höhe nach Inhalt als Vorgabe (ADR 0476, ab Optik-Generation 2)', () => {
  const typen: Record<number, string> = { 1: 'kpi', 2: 'table', 3: 'table', 4: 'chart' };
  const typVon = (i: { elementId: number }) => typen[i.elementId];
  const seite = (items: object[], fit?: 'scroll' | 'viewport') => ({
    rowHeight: 40,
    ...(fit ? { fit } : {}),
    items: [
      { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
      { elementId: 2, x: 0, y: 2, w: 12, h: 6 },
      { elementId: 3, x: 0, y: 8, w: 6, h: 6 },
      { elementId: 4, x: 6, y: 8, w: 6, h: 6 },
      ...items,
    ] as { elementId: number; x: number; y: number; w: number; h: number }[],
  });

  it('scrollende Seite ohne füllendes Element: jede Tabelle wächst, nichts sonst', () => {
    const l = mitInhaltshoeheAlsVorgabe(seite([]), typVon);
    expect(l.items.map((i) => (i as { fitContent?: boolean }).fitContent)).toEqual([
      undefined,
      true,
      true,
      undefined,
    ]);
    // And the grid calculates them like ADR 0403: last rows of the tables by content.
    const plan = planGridRows(l);
    expect(plan.active).toBe(true);
    expect(plan.fills).toBeUndefined();
    // The full table (rows 2–7, alone) measures its rows entirely by content (A5, ADR 0494); the
    // half next to the chart (rows 8–13) keeps the chart's height as a lower bound: a last row by
    // content with a minimum height.
    const spuren = plan.rowTemplate!.split(/ (?![^(]*\))/);
    expect(spuren.slice(2, 8)).toEqual(Array(6).fill(KOPF_SPUR));
    expect(plan.rowTemplate?.match(/minmax\(40px, auto\)/g)).toHaveLength(1);
    expect(spuren[13]).toBe('minmax(40px, auto)');
  });

  it('A5: eine kurze Tabelle ohne Nachbarn behält keine Mindesthöhe aus h — nur mit der Vorgabe', () => {
    expect([...OHNE_MINDESTHOEHE_ELEMENT_TYPES]).toEqual(['table', 'record-form']);
    const l = mitInhaltshoeheAlsVorgabe(seite([]), typVon);
    expect(l.items.map((i) => (i as { ohneMindesthoehe?: boolean }).ohneMindesthoehe)).toEqual([
      undefined,
      true,
      true,
      undefined,
    ]);
    // An explicit `fitContent` (EL7) keeps `h` as the lower bound — the default does not apply.
    const ausdruecklich = seite([]);
    ausdruecklich.items[1] = { ...ausdruecklich.items[1]!, fitContent: true } as never;
    const plan = planGridRows(mitInhaltshoeheAlsVorgabe(ausdruecklich, typVon));
    const spuren = plan.rowTemplate!.split(/ (?![^(]*\))/);
    expect(spuren[7]).toBe('minmax(40px, auto)');
    expect(spuren.slice(2, 7)).toEqual(Array(5).fill('40px'));
    // On a workspace nothing grows by content — not even without a minimum height.
    expect(
      planGridRows({
        rowHeight: 40,
        fit: 'viewport',
        items: [{ x: 0, y: 0, w: 12, h: 3, fitContent: true, ohneMindesthoehe: true }],
      }).rowTemplate
    ).toBe('40px 40px 40px');
  });

  // ADR 0636: list and form side by side in the same rows (demo apps) — neither keeps `h` as its
  // minimum; the rows follow the taller content, so the form no longer ends 70–120 px above its card.
  it('Liste und Formular nebeneinander: keine Mindesthöhe aus h für beide', () => {
    const nebeneinander = {
      rowHeight: 60,
      items: [
        { elementId: 10, x: 0, y: 0, w: 7, h: 14 },
        { elementId: 11, x: 7, y: 0, w: 5, h: 14 },
      ],
    };
    const typ = (i: { elementId: number }) => (i.elementId === 10 ? 'table' : 'record-form');
    const l = mitInhaltshoeheAlsVorgabe(nebeneinander, typ);
    expect(l.items.map((i) => (i as { ohneMindesthoehe?: boolean }).ohneMindesthoehe)).toEqual([
      true,
      true,
    ]);
    const spuren = planGridRows(l).rowTemplate!.split(/ (?![^(]*\))/);
    expect(spuren).toEqual(Array(14).fill(KOPF_SPUR));
  });

  it('ausdrücklich feste Höhe (`fitContent: false`) bleibt fest', () => {
    const basis = seite([]);
    basis.items[1] = { ...basis.items[1]!, fitContent: false } as never;
    const l = mitInhaltshoeheAlsVorgabe(basis, typVon);
    expect((l.items[1] as { fitContent?: boolean }).fitContent).toBe(false);
    expect((l.items[2] as { fitContent?: boolean }).fitContent).toBe(true);
  });

  it('Arbeitsfläche und Seite mit füllendem Element bleiben unberührt (dieselbe Referenz)', () => {
    const arbeit = seite([], 'viewport');
    expect(mitInhaltshoeheAlsVorgabe(arbeit, typVon)).toBe(arbeit);
    const fuellt = seite([]);
    fuellt.items[3] = { ...fuellt.items[3]!, fillY: true } as never;
    expect(mitInhaltshoeheAlsVorgabe(fuellt, typVon)).toBe(fuellt);
    expect(seiteWaechstNachInhalt(fuellt)).toBe(false);
  });

  it('nimmt die Vorgabe nur ohne eigene Angabe und nur für Listentypen', () => {
    const item = { x: 0, y: 0, w: 1, h: 1 };
    expect(nimmtInhaltshoehe(item, 'table')).toBe(true);
    expect(nimmtInhaltshoehe(item, 'chart')).toBe(false);
    expect(nimmtInhaltshoehe(item, undefined)).toBe(false);
    expect(nimmtInhaltshoehe({ ...item, fitContent: false }, 'table')).toBe(false);
    expect(nimmtInhaltshoehe({ ...item, fillY: true }, 'table')).toBe(false);
  });

  it('Reiter wachsen wie Tabellen nach ihrem gezeigten Inhalt (ADR 0483) — mit denselben Grenzen', () => {
    const item = { x: 0, y: 0, w: 1, h: 1 };
    expect(nimmtInhaltshoehe(item, 'tabs')).toBe(true);
    expect(nimmtInhaltshoehe({ ...item, fitContent: false }, 'tabs')).toBe(false);
    expect(nimmtInhaltshoehe({ ...item, fillY: true }, 'tabs')).toBe(false);
    // Workspace and page with a filling element: the tab also keeps its fixed height.
    const reiterSeite = {
      rowHeight: 40,
      items: [
        { elementId: 1, x: 0, y: 0, w: 12, h: 2 },
        { elementId: 9, x: 0, y: 2, w: 12, h: 8 },
      ],
    };
    const typ = (i: { elementId: number }) => (i.elementId === 9 ? 'tabs' : 'text');
    expect(
      mitInhaltshoeheAlsVorgabe(reiterSeite, typ).items.map(
        (i) => (i as { fitContent?: boolean }).fitContent
      )
    ).toEqual([undefined, true]);
    const arbeit = { ...reiterSeite, fit: 'viewport' as const };
    expect(mitInhaltshoeheAlsVorgabe(arbeit, typ)).toBe(arbeit);
  });

  it('ohne Tabelle bleibt das Layout dieselbe Referenz — kein neues Raster', () => {
    const ohne = { rowHeight: 40, items: [{ elementId: 1, x: 0, y: 0, w: 12, h: 2 }] };
    expect(mitInhaltshoeheAlsVorgabe(ohne, typVon)).toBe(ohne);
  });
});

describe('inhaltsGrenzeCss (ADR 0483)', () => {
  const layout = { rowHeight: 40, gap: 8 };
  it('Liste: die Grenze in px wie inhaltsGrenzePx', () => {
    expect(inhaltsGrenzeCss({ x: 0, y: 0, w: 12, h: 3 }, layout)).toBe('640px');
    expect(inhaltsGrenzeCss({ x: 0, y: 0, w: 12, h: 20 }, layout)).toBe('952px');
  });
  it('Reiter: bis zum Anzeigebereich, nie unter der Listengrenze', () => {
    expect(inhaltsGrenzeCss({ x: 0, y: 0, w: 12, h: 3 }, layout, true)).toBe(
      'max(640px, calc(100dvh - 96px))'
    );
    expect(BIS_ANZEIGE_ELEMENT_TYPES.has('tabs')).toBe(true);
    expect(BIS_ANZEIGE_ELEMENT_TYPES.has('table')).toBe(false);
  });
});

describe('Formular nach Inhalt, ohne Scrollkante (ADR 0485)', () => {
  it('wächst auf scrollenden Seiten wie Liste und Reiter, ohne Obergrenze im Raster', () => {
    expect(NACH_INHALT_ELEMENT_TYPES.has('record-form')).toBe(true);
    expect(OHNE_SCROLLKANTE_ELEMENT_TYPES.has('record-form')).toBe(true);
    // The upper bound up to the viewport does not apply: the cell without a scroll edge has none at all.
    expect(BIS_ANZEIGE_ELEMENT_TYPES.has('record-form')).toBe(false);
    // Only types with a sticky bar do without the scroll edge — a list never.
    expect(OHNE_SCROLLKANTE_ELEMENT_TYPES.has('table')).toBe(false);
  });

  it('nimmt die Vorgabe nur ohne eigene Angabe und nie füllend', () => {
    const f = { x: 0, y: 0, w: 4, h: 8 };
    expect(nimmtInhaltshoehe(f, 'record-form')).toBe(true);
    expect(nimmtInhaltshoehe({ ...f, fitContent: false }, 'record-form')).toBe(false);
    expect(nimmtInhaltshoehe({ ...f, fillY: true }, 'record-form')).toBe(false);
  });
});

describe('Höhe allein aus dem Inhalt — der Seitenkopf (ADR 0482)', () => {
  const kopf = { x: 0, y: 0, w: 12, h: 1, hoeheAusInhalt: true };
  const liste = { x: 0, y: 1, w: 12, h: 6 };
  /** The tracks individually — `minmax(…, …)` itself contains a space. */
  const spurenVon = (t: string | undefined) => t?.match(/minmax\([^)]*\)|\S+/g) ?? [];

  it('die Zeile des Kopfs folgt dem Inhalt — ohne Mindesthöhe aus h, sonst bliebe ein Loch', () => {
    const plan = planGridRows({ rowHeight: 60, items: [kopf, liste] });
    expect(plan.active).toBe(true);
    expect(spurenVon(plan.rowTemplate)[0]).toBe(KOPF_SPUR);
    // The rest stays fixed, and a page without filling gets no wrapper.
    expect(plan.rowTemplate).toBe([KOPF_SPUR, ...Array(6).fill('60px')].join(' '));
    expect(plan.fills).toBeUndefined();
  });

  it('gilt auch auf einer Arbeitsfläche — der füllende Rest rechnet die Kopfhöhe ab', () => {
    const plan = planGridRows({
      rowHeight: 60,
      fit: 'viewport',
      items: [kopf, { ...liste, fillY: true }],
    });
    const spuren = spurenVon(plan.rowTemplate);
    expect(spuren[0]).toBe(KOPF_SPUR);
    // Flexible; the lower bound from A4 is carried by the upper rows of the element.
    expect(spuren.at(-1)).toBe('minmax(0px, 1fr)');
    expect(spuren.at(-2)).toMatch(/^minmax\([1-9][\d.]*px, 60px\)$/);
    expect(plan.fills).toBe(true);
  });

  it('zwei Zeilen hoch: beide nach Inhalt — der Inhalt verteilt sich, kein Loch', () => {
    const plan = planGridRows({
      rowHeight: 60,
      items: [
        { ...kopf, h: 2 },
        { ...liste, y: 2 },
      ],
    });
    expect(spurenVon(plan.rowTemplate).slice(0, 2)).toEqual([KOPF_SPUR, KOPF_SPUR]);
  });

  it('teilt er die Zeile mit einem anderen Element, bleibt dessen Höhe die Untergrenze', () => {
    const plan = planGridRows({
      rowHeight: 60,
      items: [{ ...kopf, w: 8 }, { x: 8, y: 0, w: 4, h: 1 }, liste],
    });
    expect(spurenVon(plan.rowTemplate)[0]).toBe('minmax(60px, auto)');
  });

  it('wächst mit dem Inhalt in jedem Modus, füllend aber nie', () => {
    expect(waechstMitInhalt(kopf, 'scroll')).toBe(true);
    expect(waechstMitInhalt(kopf, 'viewport')).toBe(true);
    expect(waechstMitInhalt({ ...kopf, fillY: true }, 'scroll')).toBe(false);
  });

  it('markiert nur Seitenköpfe; ohne einen bleibt das Layout dieselbe Referenz', () => {
    expect(HOEHE_AUS_INHALT_ELEMENT_TYPES.has('page-header')).toBe(true);
    const typen = new Map([
      [1, 'page-header'],
      [2, 'table'],
      [3, 'text'],
    ]);
    const typ = (i: { elementId: number }) => typen.get(i.elementId);
    const layout = {
      rowHeight: 60,
      items: [
        { elementId: 1, x: 0, y: 0, w: 12, h: 1 },
        { elementId: 2, x: 0, y: 1, w: 12, h: 6 },
      ],
    };
    const markiert = mitHoeheAusInhalt(layout, typ);
    expect(markiert.items.map((i) => (i as { hoeheAusInhalt?: boolean }).hoeheAusInhalt)).toEqual([
      true,
      undefined,
    ]);
    const ohne = { rowHeight: 60, items: [{ elementId: 3, x: 0, y: 0, w: 12, h: 2 }] };
    expect(mitHoeheAusInhalt(ohne, typ)).toBe(ohne);
    // A filling page header remains filling.
    const fuellend = {
      rowHeight: 60,
      items: [{ elementId: 1, x: 0, y: 0, w: 12, h: 1, fillY: true }],
    };
    expect(mitHoeheAusInhalt(fuellend, typ)).toBe(fuellend);
  });

  it('eine Seite ohne Seitenkopf rechnet wie bisher (kein Raster, keine Hülle)', () => {
    expect(planGridRows({ rowHeight: 60, items: [liste] })).toEqual({
      active: false,
      fit: 'scroll',
    });
  });
});
