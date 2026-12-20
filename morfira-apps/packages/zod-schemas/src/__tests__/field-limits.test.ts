import { describe, it, expect } from 'vitest';

import { fieldLimitIssues, limitViolation } from '../field-limits.js';
import { collectionSchemaIssues, collectionSchemaSchema } from '../record.js';
import { diffCollectionSchema } from '../schema-diff.js';

/**
 * Value limits on the field (ADR 0300). Occasion: `fortschritt_prozent` of the
 * roofer demo accepted 140 and −3; the model knew no limit, the table checked only in the
 * browser. The rule is pure, so that server, DDL service and form give the same answer.
 */

const prozent = { name: 'fortschritt', type: 'number', min: 0, max: 100 };

describe('limitViolation', () => {
  it('Zahl: unter, über und auf der Grenze', () => {
    expect(limitViolation(prozent, -3)).toEqual({ code: 'below_min', bound: '0' });
    expect(limitViolation(prozent, 140)).toEqual({ code: 'above_max', bound: '100' });
    expect(limitViolation(prozent, 0)).toBeNull();
    expect(limitViolation(prozent, 100)).toBeNull();
  });

  it('leer verletzt keine Grenze — Pflicht ist eine eigene Regel', () => {
    for (const v of [null, undefined, '']) expect(limitViolation(prozent, v)).toBeNull();
  });

  it('Datum und Zeitpunkt vergleichen als Kalendertag bzw. Zeitpunkt', () => {
    const abnahme = { name: 'abnahme', type: 'date', min: '2020-01-01', max: '2030-12-31' };
    expect(limitViolation(abnahme, '2019-12-31')?.code).toBe('below_min');
    expect(limitViolation(abnahme, '2031-01-01')?.code).toBe('above_max');
    expect(limitViolation(abnahme, '2026-10-18')).toBeNull();
    const ab = { name: 'beginn', type: 'datetime', min: '2026-01-01T00:00:00Z' };
    expect(limitViolation(ab, '2025-12-31T23:30:00Z')?.code).toBe('below_min');
    // The same second with a different offset is not a violation.
    expect(limitViolation(ab, '2026-01-01T01:00:00+01:00')).toBeNull();
  });

  it('Text: Höchstlänge in Zeichen, wie Postgres char_length — nicht in UTF-16-Einheiten', () => {
    const kurz = { name: 'kuerzel', type: 'text', maxLength: 3 };
    expect(limitViolation(kurz, 'abcd')).toEqual({ code: 'too_long', bound: '3' });
    expect(limitViolation(kurz, 'äöü')).toBeNull();
    expect(limitViolation(kurz, '🏠🏠🏠')).toBeNull(); // 6 UTF-16-Einheiten, 3 Zeichen
  });

  it('andere Typen tragen keine Grenze', () => {
    expect(limitViolation({ name: 'a', type: 'boolean', max: 1 }, true)).toBeNull();
  });
});

describe('fieldLimitIssues — die Angaben selbst', () => {
  it('Grenze am falschen Typ, unpassender Wert, Reihenfolge', () => {
    expect(fieldLimitIssues({ name: 'x', type: 'boolean', min: 0 })).toEqual(['limit_type']);
    expect(fieldLimitIssues({ name: 'x', type: 'number', maxLength: 5 })).toEqual(['limit_type']);
    expect(fieldLimitIssues({ name: 'x', type: 'number', min: '10' })).toEqual(['limit_value']);
    expect(fieldLimitIssues({ name: 'x', type: 'date', max: '31.12.2030' })).toEqual([
      'limit_value',
    ]);
    expect(fieldLimitIssues({ name: 'x', type: 'date', max: '2030-02-30' })).toEqual([
      'limit_value',
    ]);
    expect(fieldLimitIssues({ name: 'x', type: 'number', min: 100, max: 0 })).toEqual([
      'limit_order',
    ]);
    expect(fieldLimitIssues(prozent)).toEqual([]);
  });

  it('collectionSchemaIssues meldet sie als Fehler — Editor, Endpunkt und Assistent sperren', () => {
    const schema = collectionSchemaSchema.parse({
      fields: [{ name: 'x', type: 'number', min: 5, max: 1 }],
    });
    expect(collectionSchemaIssues(schema)).toEqual([
      expect.objectContaining({ field: 'x', code: 'limit_order', severity: 'error' }),
    ]);
  });
});

describe('diffCollectionSchema — limits_changed', () => {
  const ohne = { fields: [{ name: 'fortschritt', type: 'number' as const }] };
  const mit = { fields: [{ name: 'fortschritt', type: 'number' as const, min: 0, max: 100 }] };

  it('eine neue Grenze berührt den Bestand und trägt Typ und Grenzen', () => {
    expect(diffCollectionSchema(ohne, mit)).toEqual([
      {
        kind: 'limits_changed',
        field: 'fortschritt',
        to: 'number',
        limits: { min: 0, max: 100 },
        touchesData: true,
      },
    ]);
  });

  it('eine wegfallende Grenze entwertet nichts', () => {
    expect(diffCollectionSchema(mit, ohne)).toEqual([
      expect.objectContaining({ kind: 'limits_changed', touchesData: false }),
    ]);
  });

  it('unveränderte Grenzen sind keine Änderung', () => {
    expect(diffCollectionSchema(mit, mit)).toEqual([]);
  });
});
