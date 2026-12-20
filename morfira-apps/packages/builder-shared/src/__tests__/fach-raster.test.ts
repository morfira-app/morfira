import { describe, it, expect } from 'vitest';
import {
  beschriftungsVersatz,
  fachHatRaster,
  fachZeilen,
  rasterSpalten,
  slotSpanVon,
  umbruchSpan,
} from '../fach-raster.js';
import { collectDesignProblems } from '../design-problems.js';

describe('slotSpanVon — nur ganze Zwölftel zählen', () => {
  it('liest 1–12', () => {
    expect(slotSpanVon({ slotSpan: 1 })).toBe(1);
    expect(slotSpanVon({ slotSpan: 6 })).toBe(6);
    expect(slotSpanVon({ slotSpan: 12 })).toBe(12);
  });

  it('rät nicht: fehlend, 0, 13, Bruch und Text sind keine Breite', () => {
    for (const config of [
      {},
      { slotSpan: 0 },
      { slotSpan: 13 },
      { slotSpan: 4.5 },
      { slotSpan: '6' },
      null,
      undefined,
    ]) {
      expect(slotSpanVon(config)).toBeNull();
    }
  });
});

describe('fachHatRaster — bestehende Fächer bleiben gestapelt', () => {
  it('ohne Breiten und mit lauter vollen Breiten: kein Raster', () => {
    expect(fachHatRaster([])).toBe(false);
    expect(fachHatRaster([null, null])).toBe(false);
    expect(fachHatRaster([12, null, 12])).toBe(false);
  });

  it('ein schmaleres Kind genügt', () => {
    expect(fachHatRaster([null, 6, null])).toBe(true);
  });
});

describe('rasterSpalten — derselbe Anteil in einem Raster mit n Spalten', () => {
  it('„Halb" bleibt halb, „Voll" füllt die Zeile', () => {
    expect(rasterSpalten(6, 2)).toBe(1);
    expect(rasterSpalten(12, 3)).toBe(3);
    expect(rasterSpalten(6, 4)).toBe(2);
    expect(rasterSpalten(8, 3)).toBe(2);
  });

  it('mindestens eine Spalte, ohne Breite eine wie bisher', () => {
    expect(rasterSpalten(1, 3)).toBe(1);
    expect(rasterSpalten(null, 3)).toBe(1);
  });
});

describe('fachZeilen — wie CSS Grid die Kinder legt', () => {
  it('ohne Breiten steht jedes Kind in seiner Zeile', () => {
    expect(fachZeilen([null, null, null])).toEqual([[0], [1], [2]]);
  });

  it('die Seite „Bücher": 8+4 | 12 | 6+4+2 | 6+6 | voll', () => {
    expect(fachZeilen([8, 4, null, 6, 4, 2, 6, 6, null])).toEqual([
      [0, 1],
      [2],
      [3, 4, 5],
      [6, 7],
      [8],
    ]);
  });

  it('was nicht mehr passt, beginnt eine neue Zeile', () => {
    expect(fachZeilen([6, 4, 4])).toEqual([[0, 1], [2]]);
  });
});

describe('Design-Linter: Breite im Fach (Seite „Bücher")', () => {
  const feld = (id: number, type = 'input', extra: Record<string, unknown> = {}) => ({
    id,
    type,
    ref: `feld_${id}`,
    config: { label: 'F', ...extra },
  });
  const knopf = (id: number, extra: Record<string, unknown> = {}) => ({
    id,
    type: 'button',
    ref: `knopf_${id}`,
    config: { label: 'K', fullWidth: true, ...extra },
  });
  const reiter = (w: number) => ({
    default: { items: [{ elementId: 1, x: 0, y: 0, w, h: 10 }] },
  });
  const seite = (kinder: ReturnType<typeof feld>[]) => [
    {
      id: 1,
      type: 'tabs',
      ref: 'reiter',
      config: { tabs: [{ label: 'Neues Buch', children: kinder.map((k) => k.id) }] },
    },
    ...kinder,
  ];
  const keys = (p: { messageKey: string }[]) =>
    p.map((x) => x.messageKey).filter((k) => /SlotAllFull|ButtonFullWide/.test(k));

  it('meldet die Seite, wie der Assistent sie baute: Felder voll breit, Knöpfe voll breit', () => {
    const els = seite([feld(2), knopf(3), feld(4), feld(5), feld(6, 'dropdown'), knopf(7)]);
    expect(keys(collectDesignProblems(els, reiter(12)))).toEqual([
      'problems.designSlotAllFull',
      'problems.designButtonFullWide',
      'problems.designButtonFullWide',
    ]);
  });

  it('schweigt, sobald Breiten gesetzt sind (Gegenprobe)', () => {
    const els = seite([
      feld(2, 'input', { slotSpan: 8 }),
      knopf(3, { slotSpan: 4 }),
      feld(4),
      feld(5, 'input', { slotSpan: 6 }),
      feld(6, 'dropdown', { slotSpan: 6 }),
      knopf(7, { fullWidth: false }),
    ]);
    expect(keys(collectDesignProblems(els, reiter(12)))).toEqual([]);
  });

  it('schweigt in einem schmalen Fach — dort ist volle Breite richtig', () => {
    const els = seite([feld(2), knopf(3), feld(4), feld(5), feld(6)]);
    expect(keys(collectDesignProblems(els, reiter(6)))).toEqual([]);
  });

  it('meldet einen voll breiten Knopf direkt auf der Seite ab sechs Spalten', () => {
    const els = [knopf(9)];
    const layout = (w: number) => ({
      default: { items: [{ elementId: 9, x: 0, y: 0, w, h: 1 }] },
    });
    expect(keys(collectDesignProblems(els, layout(6)))).toEqual(['problems.designButtonFullWide']);
    expect(keys(collectDesignProblems(els, layout(4)))).toEqual([]);
  });
});

describe('beschriftungsVersatz — ein Knopf trifft die Eingabezeile daneben (ADR 0371)', () => {
  const isbn = { type: 'input', config: { label: 'ISBN oder EAN scannen' } };
  const knopf = { type: 'button', config: { label: 'Daten laden' } };
  const ohneLabel = { type: 'input', config: {} };

  it('„Bücher": der Knopf neben der beschrifteten ISBN rückt, der allein stehende nicht', () => {
    const kinder = [isbn, knopf, { type: 'input', config: { label: 'Titel' } }, knopf];
    expect(beschriftungsVersatz(kinder, [8, 4, null, null])).toEqual([false, true, false, false]);
  });

  it('nach dem Umbruch (8 + 4 → 8 + 6) steht der Knopf allein und rückt nicht', () => {
    const spans = [8, 4];
    expect(beschriftungsVersatz([isbn, knopf], spans.map(umbruchSpan))).toEqual([false, false]);
    // 6 + 4 → 6 + 6: stays one row, the offset stays.
    expect(beschriftungsVersatz([isbn, knopf], [6, 4].map(umbruchSpan))).toEqual([false, true]);
  });

  it('Gegenprobe: neben einem Feld ohne Beschriftung gibt es nichts auszugleichen', () => {
    expect(beschriftungsVersatz([ohneLabel, knopf], [8, 4])).toEqual([false, false]);
  });

  it('unbekannte Kinder (fehlendes Element) stören die Rechnung nicht', () => {
    expect(beschriftungsVersatz([undefined, knopf], [8, 4])).toEqual([false, false]);
  });
});

describe('umbruchSpan — unter 48 rem mindestens halb', () => {
  it('hebt schmale Breiten auf 6, lässt breite und fehlende stehen', () => {
    expect([1, 4, 6, 8, 12, null].map(umbruchSpan)).toEqual([6, 6, 6, 8, 12, null]);
  });
});
