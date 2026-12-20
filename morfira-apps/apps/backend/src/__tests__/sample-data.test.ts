import { describe, it, expect } from 'vitest';
import type { RecordField } from '@morfira/zod-schemas';

import { buildSampleRecords, SAMPLE_KEY_PREFIX } from '../services/records/sample-data.js';

const today = new Date('2026-07-31T12:00:00Z');
const build = (fields: RecordField[], count = 3, referenceKeys?: Record<string, string[]>) =>
  buildSampleRecords(fields, count, { today, ...(referenceKeys ? { referenceKeys } : {}) });

describe('buildSampleRecords', () => {
  it('markiert jeden Datensatz über den Schlüssel als Beispiel', () => {
    const rows = build([{ name: 'titel', type: 'text' }], 3);
    expect(rows.map((r) => r.recordKey)).toEqual(['sample-1', 'sample-2', 'sample-3']);
    expect(rows.every((r) => r.recordKey.startsWith(SAMPLE_KEY_PREFIX))).toBe(true);
  });

  it('trifft den Sinn des Feldes über seinen Namen', () => {
    const rows = build(
      [
        { name: 'email', type: 'text' },
        { name: 'firma', type: 'text' },
        { name: 'plz', type: 'text' },
      ],
      1
    );
    expect(rows[0]!.data['email']).toMatch(/@/);
    expect(rows[0]!.data['firma']).toMatch(/GmbH|AG|KG/);
    expect(rows[0]!.data['plz']).toMatch(/^\d{5}$/);
  });

  it('fällt bei unbekannten Feldnamen auf die Beschriftung zurück', () => {
    const rows = build([{ name: 'xyz', type: 'text', label: 'Sonderfeld' }], 2);
    expect(rows.map((r) => r.data['xyz'])).toEqual(['Sonderfeld 1', 'Sonderfeld 2']);
  });

  it('macht aus Geldfeldern Beträge mit Nachkommastellen, aus Mengen ganze Zahlen', () => {
    const rows = build(
      [
        { name: 'betrag', type: 'number' },
        { name: 'anzahl', type: 'number' },
      ],
      2
    );
    expect(rows[0]!.data['betrag']).toBe(49.9);
    expect(Number.isInteger(rows[0]!.data['anzahl'])).toBe(true);
  });

  it('erzeugt Werte, die zum Typ passen (sonst fielen sie beim Speichern durch)', () => {
    const rows = build(
      [
        { name: 'tag', type: 'date' },
        { name: 'zeitpunkt', type: 'datetime' },
        { name: 'aktiv', type: 'boolean' },
      ],
      3
    );
    for (const row of rows) {
      expect(row.data['tag']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(String(row.data['zeitpunkt'])))).toBe(false);
      expect(typeof row.data['aktiv']).toBe('boolean');
    }
    // The reference date comes from outside — generation is thereby reproducible.
    expect(rows[0]!.data['tag']).toBe('2026-07-31');
  });

  it('rotiert durch die Auswahlwerte, statt immer denselben zu nehmen', () => {
    const rows = build([{ name: 'status', type: 'select', options: ['offen', 'fertig'] }], 4);
    expect(rows.map((r) => r.data['status'])).toEqual(['offen', 'fertig', 'offen', 'fertig']);
  });

  it('lässt eine Auswahl ohne Optionen weg, statt etwas zu erfinden', () => {
    const rows = build([{ name: 'status', type: 'select' }], 2);
    expect(rows[0]!.data).not.toHaveProperty('status');
  });

  it('setzt Referenzen nur auf tatsächlich vorhandene Ziel-Datensätze', () => {
    const fields: RecordField[] = [
      { name: 'kunde', type: 'reference', reference: { collection: 'kunden' } },
    ];
    expect(build(fields, 3, { kunden: ['K-1', 'K-2'] }).map((r) => r.data['kunde'])).toEqual([
      'K-1',
      'K-2',
      'K-1',
    ]);
    // Without a target the field stays empty — an invented reference would point into nothing.
    expect(build(fields, 2)[0]!.data).not.toHaveProperty('kunde');
  });

  it('erzeugt genau die angeforderte Anzahl', () => {
    expect(build([{ name: 'a', type: 'text' }], 7)).toHaveLength(7);
    expect(build([{ name: 'a', type: 'text' }], 0)).toEqual([]);
  });
});
