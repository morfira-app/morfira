import { describe, expect, it } from 'vitest';
import { ausAntworten, ausSeitenAntwort } from '../blick.js';

/**
 * What the Blick takes from the page response (ADR 0396): which elements fill — they scroll
 * inside on purpose, that is no finding — and which data sources failed. Per width the
 * layout that the page shows there: tablet takes its own, otherwise the default layout.
 */
const antwort = {
  elements: [
    { id: 1, ref_name: 'liste' },
    { id: 2, ref_name: 'formular' },
    { id: 3, ref_name: null },
  ],
  layout: { items: [{ elementId: 1, fillY: true }, { elementId: 2 }] },
  breakpointLayouts: { tablet: { items: [{ elementId: 2, fillY: true }] } },
  elementErrors: { '3': { kind: 'failed', detail: 'syntax error at or near "$"' } },
};

describe('ausSeitenAntwort', () => {
  it('füllende Elemente je Breite und gescheiterte Quellen mit Namen', () => {
    expect(ausSeitenAntwort(antwort, 'desktop')).toEqual({
      fuellend: ['liste'],
      quellenFehler: [{ ref: '#3', art: 'failed', detail: 'syntax error at or near "$"' }],
    });
    expect(ausSeitenAntwort(antwort, 'tablet').fuellend).toEqual(['formular']);
    expect(ausSeitenAntwort({ ...antwort, breakpointLayouts: {} }, 'tablet').fuellend).toEqual([
      'liste',
    ]);
  });
});

/**
 * BA8 — the acceptance missed a KPI with broken SQL: the page deferred the source, its error only
 * came with the reload (`POST …/resolve`), and the Blick read the page response alone. And when the
 * page response itself failed (429), nothing element-specific was reported at all.
 */
describe('ausAntworten', () => {
  const seite = { ...antwort, elementErrors: {} };

  it('Fehler einer nachgeladenen Quelle zählen — mit dem Namen aus der Seitenantwort', () => {
    const e = ausAntworten(
      [
        { art: 'seite', status: 200, antwort: seite },
        {
          art: 'nachladen',
          elementIds: [1, 2],
          errors: {
            '2': {
              kind: 'failed',
              detail: 'operator does not exist: timestamp with time zone + integer',
            },
          },
        },
      ],
      'desktop'
    );
    expect(e.quellenFehler).toEqual([
      {
        ref: 'formular',
        art: 'failed',
        detail: 'operator does not exist: timestamp with time zone + integer',
      },
    ]);
    expect(e.seiteNichtGeladen).toBeUndefined();
    expect(e.fuellend).toEqual(['liste']);
  });

  it('die jüngste Antwort je Element gilt — ein späteres Nachladen ohne Fehler räumt ihn weg', () => {
    const e = ausAntworten(
      [
        { art: 'seite', status: 200, antwort },
        { art: 'nachladen', elementIds: [3], errors: {} },
        { art: 'nachladen', elementIds: [1], errors: { '1': { kind: 'timeout' } } },
      ],
      'desktop'
    );
    expect(e.quellenFehler).toEqual([{ ref: 'liste', art: 'timeout' }]);
  });

  it('eine gescheiterte Seitenantwort (429) ist ein Befund mit Status', () => {
    expect(ausAntworten([{ art: 'seite', status: 429, antwort: null }], 'tablet')).toEqual({
      fuellend: [],
      quellenFehler: [],
      seiteNichtGeladen: { status: 429 },
    });
    // Without any page request: the app did not get as far as the page.
    expect(ausAntworten([], 'desktop').seiteNichtGeladen).toEqual({ status: null });
  });

  it('ein erfolgreicher zweiter Versuch nach 429 lädt die Seite', () => {
    const e = ausAntworten(
      [
        { art: 'seite', status: 429, antwort: null },
        { art: 'seite', status: 200, antwort },
      ],
      'desktop'
    );
    expect(e.seiteNichtGeladen).toBeUndefined();
    expect(e.quellenFehler).toEqual([
      { ref: '#3', art: 'failed', detail: 'syntax error at or near "$"' },
    ]);
  });
});
