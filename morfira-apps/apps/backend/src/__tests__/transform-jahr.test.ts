import { describe, it, expect } from 'vitest';
import { transformStepSchema } from '@morfira/zod-schemas';
import { applyTransform } from '../services/actions/transform-ops.js';

/**
 * ADR 0375 — the full date went into the field “Jahr” (year) (`2001-10-15` on “CDs”, `2008-07-29` on
 * “Bücher”). The date operation now also returns just the year and reads nested fields.
 */
describe('Datumsoperation: nur das Jahr', () => {
  it('macht aus Tag, Monat oder Jahr allein das Jahr', () => {
    const out = applyTransform(
      [{ d: '2001-10-15' }, { d: '2008-07' }, { d: '2008' }, { d: 'kein Datum' }],
      [{ op: 'date', field: 'd', action: 'format', format: 'year', to: 'jahr' }]
    );
    expect(out.map((r) => r['jahr'])).toEqual(['2001', '2008', '2008', null]);
  });

  it('liest ein verschachteltes Feld (Google Books: volumeInfo.publishedDate)', () => {
    const out = applyTransform(
      [{ volumeInfo: { publishedDate: '2008-07-29', title: '1984' } }],
      [
        {
          op: 'date',
          field: 'volumeInfo.publishedDate',
          action: 'format',
          format: 'year',
          to: 'jahr',
        },
      ]
    );
    expect(out[0]!['jahr']).toBe('2008');
  });

  it('ohne `to` zurück in den Pfad, nicht in eine Spalte mit Punkt', () => {
    const out = applyTransform(
      [{ volumeInfo: { publishedDate: '2008-07-29', title: '1984' } }],
      [{ op: 'date', field: 'volumeInfo.publishedDate', action: 'format', format: 'year' }]
    );
    expect(out[0]).toEqual({ volumeInfo: { publishedDate: '2008', title: '1984' } });
  });

  it('das Schema nimmt das Format an', () => {
    const r = transformStepSchema.safeParse({
      type: 'transform',
      sourceKey: 'x',
      resultKey: 'y',
      operations: [{ op: 'date', field: 'd', action: 'format', format: 'year' }],
    });
    expect(r.success).toBe(true);
  });
});
