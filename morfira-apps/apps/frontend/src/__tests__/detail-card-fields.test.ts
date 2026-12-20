// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { normalizeFields } from '../features/elements/detail-card/fields.js';

/**
 * ADR 0126 — finding B15. The detail card expected `[{ column, label }]`; two agent runs
 * wrote two other forms, and both are understandable:
 *
 *  - Run 18: `["nr", "titel", …]` — the shortest conceivable form.
 *  - Run 22: `[{ field: "title" }]` — the notation of the **table**, which stands in the same context
 *    and calls its columns `field`/`title`.
 *
 * Both cards showed five empty rows: `row[field.column]` is `undefined` if `column` is missing.
 */
describe('normalizeFields', () => {
  it('liest die eigene Schreibweise', () => {
    expect(normalizeFields([{ column: 'nr', label: 'Nr.' }])).toEqual([
      { column: 'nr', label: 'Nr.' },
    ]);
  });

  it('liest Zeichenketten — der Fall aus Lauf 18', () => {
    expect(normalizeFields(['nr', 'titel'])).toEqual([{ column: 'nr' }, { column: 'titel' }]);
  });

  it('liest die Tabellen-Schreibweise — der Fall aus Lauf 22', () => {
    expect(normalizeFields([{ field: 'title', title: 'Titel' }])).toEqual([
      { column: 'title', label: 'Titel' },
    ]);
  });

  it('liest `key` — der Fall aus Lauf 23', () => {
    expect(normalizeFields([{ key: 'title', label: 'Titel' }])).toEqual([
      { column: 'title', label: 'Titel' },
    ]);
  });

  it('liest `name` — der Fall aus Lauf 25', () => {
    expect(normalizeFields([{ name: 'title', label: 'Titel' }])).toEqual([
      { column: 'title', label: 'Titel' },
    ]);
  });

  it('hält die Vorrangfolge column → field → key → name ein', () => {
    expect(normalizeFields([{ name: 'd', key: 'c', field: 'b', column: 'a' }])).toEqual([
      { column: 'a' },
    ]);
    expect(normalizeFields([{ name: 'd', key: 'c', field: 'b' }])).toEqual([{ column: 'b' }]);
    expect(normalizeFields([{ name: 'd', key: 'c' }])).toEqual([{ column: 'c' }]);
  });

  it('überspringt einen leeren Namen und nimmt den nächsten', () => {
    // An empty `column` must not win just because it comes first.
    expect(normalizeFields([{ column: '  ', field: 'titel' }])).toEqual([{ column: 'titel' }]);
  });

  it('nimmt `column` vor `field`, wenn beide dastehen', () => {
    expect(normalizeFields([{ column: 'a', field: 'b' }])).toEqual([{ column: 'a' }]);
  });

  it('nimmt `label` vor `title`', () => {
    expect(normalizeFields([{ column: 'a', label: 'L', title: 'T' }])).toEqual([
      { column: 'a', label: 'L' },
    ]);
  });

  it('lässt weg, was keinen Spaltennamen trägt', () => {
    // An empty label next to an empty value would be worse than one row fewer.
    expect(normalizeFields([{ label: 'nur ein Label' }, '', '   ', null, 42])).toEqual([]);
  });

  it('verträgt alles, was keine Liste ist', () => {
    for (const wert of [undefined, null, 'nr', {}, 7]) {
      expect(normalizeFields(wert)).toEqual([]);
    }
  });

  it('mischt Schreibweisen in einer Liste', () => {
    expect(normalizeFields(['nr', { column: 'titel' }, { field: 'disk', title: 'Disk' }])).toEqual([
      { column: 'nr' },
      { column: 'titel' },
      { column: 'disk', label: 'Disk' },
    ]);
  });
});
