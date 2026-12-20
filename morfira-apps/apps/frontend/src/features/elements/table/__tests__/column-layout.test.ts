// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  actionsColumnWidth,
  angezeigteBreite,
  bleibtSchmal,
  computeColumnWidths,
  fillColumnWidths,
  naturalWidth,
  sichtbareSpalten,
  stableColumnWidths,
} from '../column-layout.js';

/**
 * Column widths (ADR 0081).
 *
 * The occasion was a reported behavior: when typing into a header filter the whole
 * table jumped, because the browser continuously derived the widths from the visible content. These
 * guards establish that the width depends on the **data** and not on what happens to be visible.
 */

const ZEILEN = [
  { kurz: 'a', lang: 'Ein sehr langer Bezeichnungstext für diese Zeile', zahl: 1 },
  { kurz: 'b', lang: 'kurz', zahl: 22 },
  { kurz: 'c', lang: 'mittel', zahl: 333 },
];

describe('naturalWidth', () => {
  it('richtet sich nach dem längsten Wert der Spalte', () => {
    const schmal = naturalWidth({ id: 'kurz' }, ZEILEN);
    const breit = naturalWidth({ id: 'lang' }, ZEILEN);
    expect(breit).toBeGreaterThan(schmal);
  });

  it('unterschreitet die Überschrift nicht — ein abgeschnittener Titel hilft niemandem', () => {
    const mitTitel = naturalWidth({ id: 'kurz', title: 'Eine lange Überschrift' }, ZEILEN);
    const ohne = naturalWidth({ id: 'kurz' }, ZEILEN);
    expect(mitTitel).toBeGreaterThan(ohne);
  });

  it('lässt eine konfigurierte Breite unangetastet — sie war eine Entscheidung', () => {
    expect(naturalWidth({ id: 'lang', width: 90 }, ZEILEN)).toBe(90);
  });

  it('deckelt nach oben: ein Freitextfeld darf die Tabelle nicht sprengen', () => {
    const roman = [{ text: 'x'.repeat(4000) }];
    expect(naturalWidth({ id: 'text' }, roman)).toBeLessThanOrEqual(420);
  });

  it('hält eine Untergrenze: auch eine leere Spalte bleibt benutzbar', () => {
    expect(naturalWidth({ id: 'leer' }, [{ leer: '' }])).toBeGreaterThanOrEqual(64);
  });
});

describe('computeColumnWidths', () => {
  const cols = [{ id: 'kurz' }, { id: 'lang' }, { id: 'zahl' }];

  it('gibt für `auto` nichts zurück — dort soll der Browser rechnen wie bisher', () => {
    expect(computeColumnWidths(cols, ZEILEN, 'auto')).toEqual({});
  });

  it('liefert für `fitData` je Spalte eine Breite', () => {
    const w = computeColumnWidths(cols, ZEILEN, 'fitData');
    expect(Object.keys(w).sort()).toEqual(['kurz', 'lang', 'zahl']);
  });

  it('streckt bei `fitColumns` auf die verfügbare Breite — proportional, nicht gleichmäßig', () => {
    const w = computeColumnWidths(cols, ZEILEN, 'fitColumns', 1200);
    // The label column stays the widest: equally wide columns would look tidy,
    // but read worse.
    expect(w['lang']!).toBeGreaterThan(w['kurz']!);
    const summe = Object.values(w).reduce((a, b) => a + b, 0);
    expect(summe).toBeGreaterThan(600);
  });

  it('behält eine konfigurierte Breite auch beim Strecken', () => {
    const w = computeColumnWidths(
      [{ id: 'fix', width: 80 }, { id: 'lang' }],
      ZEILEN,
      'fitColumns',
      900
    );
    expect(w['fix']).toBe(80);
  });

  // Roofing demo: “Material nachbestellen” (reorder material) at half width (580 px), four fixed columns with
  // 295 px and one free label. The factor was calculated over ALL columns, but applied
  // only to the free one — the sum was 595 px, and the table scrolled sideways.
  it('verteilt beim Stauchen nur den Platz, den die festen Spalten übrig lassen', () => {
    const zeilen = [{ bezeichnung: 'Dampfbremse feuchtevariabel 1,5 x 40 m (Rolle)' }];
    const w = computeColumnWidths(
      [
        { id: 'nr', width: 90 },
        { id: 'bezeichnung' },
        { id: 'bestand', width: 75 },
        { id: 'min', width: 65 },
        { id: 'fehlt', width: 65 },
      ],
      zeilen,
      'fitColumns',
      580
    );
    expect(w['bezeichnung']).toBe(580 - 295);
    expect(Object.values(w).reduce((a, b) => a + b, 0)).toBe(580);
  });

  it('streckt nur die freien Spalten und trifft die Breite', () => {
    const w = computeColumnWidths(
      [{ id: 'fix', width: 80 }, { id: 'kurz' }, { id: 'lang' }],
      ZEILEN,
      'fitColumns',
      700
    );
    expect(w['fix']).toBe(80);
    expect(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 700)).toBeLessThanOrEqual(1);
  });

  it('lässt nur feste Spalten unverändert', () => {
    const w = computeColumnWidths(
      [
        { id: 'a', width: 100 },
        { id: 'b', width: 120 },
      ],
      ZEILEN,
      'fitColumns',
      600
    );
    expect(w).toEqual({ a: 100, b: 120 });
  });
});

describe('stableColumnWidths — der Kern der Behebung', () => {
  const cols = [{ id: 'kurz' }, { id: 'lang' }];

  it('rechnet bei gleichen Spalten NICHT neu, auch wenn sich die Zeilen ändern', () => {
    const erst = stableColumnWidths(null, cols, ZEILEN, 'fitData');
    // Exactly the filter case: one row remains, and it is short. Without the hold
    // the column would shrink — that is the reported jumping.
    const nachFilter = stableColumnWidths(erst, cols, [{ kurz: 'b', lang: 'kurz' }], 'fitData');
    expect(nachFilter).toBe(erst);
    expect(nachFilter?.widths).toEqual(erst?.widths);
  });

  it('rechnet neu, wenn sich die Spalten ändern — dann ist es eine andere Tabelle', () => {
    const erst = stableColumnWidths(null, cols, ZEILEN, 'fitData');
    const andere = stableColumnWidths(erst, [...cols, { id: 'zahl' }], ZEILEN, 'fitData');
    expect(andere).not.toBe(erst);
    expect(Object.keys(andere?.widths ?? {})).toContain('zahl');
  });

  it('behält den alten Stand, wenn gerade keine Zeilen da sind', () => {
    const erst = stableColumnWidths(null, cols, ZEILEN, 'fitData');
    // Between two loads the list is briefly empty — no widths may result from it
    // that only the headings know.
    const leer = stableColumnWidths(erst, cols, [], 'fitData');
    expect(leer).toBe(erst);
  });

  it('gibt bei `auto` gar nichts zurück', () => {
    expect(stableColumnWidths(null, cols, ZEILEN, 'auto')).toBeNull();
  });
});

describe('actionsColumnWidth — die Aktionsspalte nach ihren Knöpfen', () => {
  it('misst die breiteste Zeile, nicht die Überschrift', () => {
    const vier = [
      { label: 'Öffnen' },
      { label: 'Umbenennen' },
      { label: 'Teilen' },
      { label: 'Löschen' },
    ];
    // Before, the column got the width of “Aktionen” (actions) (92 px) — the rear buttons fell out.
    expect(actionsColumnWidth([vier])).toBeGreaterThan(220);
  });

  it('zwei Aktionen, die sich ausschließen, bekommen nicht beide Platz', () => {
    const privat = [{ label: 'Öffnen' }, { label: 'Teilen' }];
    const geteilt = [{ label: 'Öffnen' }, { label: 'Nur für mich' }];
    const beide = [{ label: 'Öffnen' }, { label: 'Teilen' }, { label: 'Nur für mich' }];
    expect(actionsColumnWidth([privat, geteilt])).toBeLessThan(actionsColumnWidth([beide]));
    expect(actionsColumnWidth([privat, geteilt])).toBe(actionsColumnWidth([geteilt]));
  });

  it('ein Symbol braucht Platz, eine leere Zeile die Mindestbreite', () => {
    expect(actionsColumnWidth([[{ label: 'A', icon: true }]])).toBeGreaterThan(
      actionsColumnWidth([[{ label: 'A' }]])
    );
    expect(actionsColumnWidth([[]])).toBe(64);
  });
});

describe('Aktionsspalte für Tablet (ADR 0390)', () => {
  it('macht Platz für große Knöpfe', () => {
    const zeile = [[{ label: 'Abgeholt' }, { label: 'Behoben' }]];
    expect(actionsColumnWidth(zeile, true)).toBeGreaterThan(actionsColumnWidth(zeile) + 30);
  });
});

describe('fillColumnWidths — „Volle Breite füllen, nie stauchen“ (ADR 0457)', () => {
  const spalten = [
    { id: 'a', measured: 100 },
    { id: 'b', measured: 300 },
  ];

  it('streckt proportional auf den Platz, die Summe ist genau der Platz', () => {
    const r = fillColumnWidths(spalten, 801);
    expect(r?.total).toBe(801);
    expect(r?.widths['a']).toBe(200);
    expect(r?.widths['b']).toBe(601);
  });

  it('staucht nie: zu wenig Platz lässt jede Spalte bei ihrer Messung', () => {
    const r = fillColumnWidths(spalten, 250);
    expect(r).toEqual({ widths: { a: 100, b: 300 }, total: 400 });
  });

  it('feste Breiten bleiben, gestreckt wird nur der Rest', () => {
    const r = fillColumnWidths([{ id: 'f', fixed: 120 }, ...spalten], 920);
    expect(r?.widths['f']).toBe(120);
    expect((r?.widths['a'] ?? 0) + (r?.widths['b'] ?? 0)).toBe(800);
  });

  it('ohne Platzangabe die Messung; ohne Messung einer Spalte nichts', () => {
    expect(fillColumnWidths(spalten, undefined)?.total).toBe(400);
    expect(fillColumnWidths([{ id: 'x' }], 500)).toBeNull();
  });
});

describe('Startbreite beim Ziehen (ADR 0459)', () => {
  it('angezeigteBreite: konfiguriert → gestreckt → gemessen bzw. geschätzt', () => {
    const q = { gestreckt: 264, gemessen: 180, geschaetzt: 120 };
    expect(angezeigteBreite('fill', q)).toBe(264);
    expect(angezeigteBreite('fill', { gemessen: 180 })).toBe(180);
    expect(angezeigteBreite('fitData', q)).toBe(180);
    expect(angezeigteBreite('fitColumns', q)).toBe(120);
    expect(angezeigteBreite('fill', { ...q, konfiguriert: 99 })).toBe(99);
    expect(angezeigteBreite('auto', {})).toBeUndefined();
  });

  it('sichtbareSpalten ordnet wie TanStack und lässt Ausgeblendetes weg', () => {
    expect(sichtbareSpalten(['a', 'b', 'c'], [], {})).toEqual(['a', 'b', 'c']);
    expect(sichtbareSpalten(['a', 'b', 'c'], ['c', 'x', 'a'], {})).toEqual(['c', 'a', 'b']);
    expect(sichtbareSpalten(['a', 'b', 'c'], ['c'], { a: false })).toEqual(['c', 'b']);
  });
});

describe('fillColumnWidths — Zusatzbreite an Textspalten (ADR 0476)', () => {
  it('`grow: false` behält die Messung, die übrigen nehmen den Überschuss proportional', () => {
    const r = fillColumnWidths(
      [
        { id: 'text', measured: 100 },
        { id: 'zahl', measured: 80, grow: false },
        { id: 'notiz', measured: 150 },
      ],
      580
    );
    expect(r?.widths).toEqual({ text: 200, zahl: 80, notiz: 300 });
    expect(r?.total).toBe(580);
  });

  it('tragen alle `grow: false`, streckt es wie bisher über alle', () => {
    const alle = fillColumnWidths(
      [
        { id: 'a', measured: 100, grow: false },
        { id: 'b', measured: 300, grow: false },
      ],
      801
    );
    expect(alle?.widths).toEqual({ a: 200, b: 601 });
  });

  it('ohne Überschuss bleibt jede Spalte bei ihrer Messung', () => {
    const r = fillColumnWidths(
      [
        { id: 'a', measured: 100 },
        { id: 'b', measured: 300, grow: false },
      ],
      350
    );
    expect(r).toEqual({ widths: { a: 100, b: 300 }, total: 400 });
  });

  it('Zahl, Geld, Datum, Plakette und rechts/mittig ausgerichtet bleiben schmal; Text nicht', () => {
    expect(bleibtSchmal({ formatter: { type: 'money' } })).toBe(true);
    expect(bleibtSchmal({ formatter: { type: 'datetime' } })).toBe(true);
    expect(bleibtSchmal({ formatter: { type: 'badge' } })).toBe(true);
    expect(bleibtSchmal({ align: 'right' })).toBe(true);
    expect(bleibtSchmal({ align: 'center' })).toBe(true);
    expect(bleibtSchmal({})).toBe(false);
    expect(bleibtSchmal({ formatter: { type: 'link' } })).toBe(false);
    expect(bleibtSchmal({ align: 'left', formatter: { type: 'highlight' } })).toBe(false);
  });
});
