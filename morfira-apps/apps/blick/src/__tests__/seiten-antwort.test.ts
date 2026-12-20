import { describe, expect, it } from 'vitest';
import { ausSeitenAntwort } from '../blick.js';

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
