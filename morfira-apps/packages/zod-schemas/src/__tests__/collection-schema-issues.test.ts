import { describe, it, expect } from 'vitest';

import { collectionSchemaIssues } from '../record.js';

/**
 * The semantic schema checks are the **one source** for agent tool, admin endpoint and
 * draft editor. The test pins down above all the separation of severity: what blocks, and what only advises.
 */
describe('collectionSchemaIssues', () => {
  it('lässt ein sauberes Schema durch', () => {
    expect(
      collectionSchemaIssues({
        fields: [
          { name: 'titel', type: 'text', required: true },
          { name: 'status', type: 'select', options: ['offen', 'fertig'] },
        ],
        keyField: 'titel',
      })
    ).toEqual([]);
  });

  it('blockiert ein select ohne Optionen (leeres Dropdown im Formular)', () => {
    const issues = collectionSchemaIssues({ fields: [{ name: 'status', type: 'select' }] });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'select_without_options', severity: 'error' });
  });

  it('blockiert ein keyField, das kein deklariertes Feld ist (stiller uuid-Rückfall)', () => {
    const issues = collectionSchemaIssues({
      fields: [{ name: 'titel', type: 'text' }],
      keyField: 'nummer',
    });
    expect(issues).toEqual([
      expect.objectContaining({ code: 'unknown_key_field', severity: 'error' }),
    ]);
  });

  it('blockiert doppelt deklarierte Felder', () => {
    const issues = collectionSchemaIssues({
      fields: [
        { name: 'titel', type: 'text' },
        { name: 'titel', type: 'number' },
      ],
    });
    expect(issues).toEqual([
      expect.objectContaining({ code: 'duplicate_field', severity: 'error' }),
    ]);
  });

  it('BLOCKIERT einen unsauberen Feldnamen — er wird ein Spaltenname (O4, ADR 0211)', () => {
    // Until the real tables this was only a warning, so that existing data stayed saveable. Since
    // migration 170 there is no such existing data anymore (the move aborts beforehand), and a field
    // is named like its column.
    const issues = collectionSchemaIssues({ fields: [{ name: 'Kunden-Nr', type: 'text' }] });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'invalid_field_name', severity: 'error' });
  });

  it('blockiert die festen Spaltennamen der Tabelle', () => {
    for (const name of ['record_key', '_erstellt', '_geaendert', '_anonymisiert']) {
      const issues = collectionSchemaIssues({ fields: [{ name, type: 'text' }] });
      expect(issues.some((i) => i.severity === 'error')).toBe(true);
    }
  });

  it('blockiert eine Referenz ohne Ziel-Sammlung', () => {
    const issues = collectionSchemaIssues({ fields: [{ name: 'kunde', type: 'reference' }] });
    expect(issues).toEqual([
      expect.objectContaining({ code: 'reference_without_collection', severity: 'error' }),
    ]);
  });

  it('lässt eine vollständige Referenz durch', () => {
    expect(
      collectionSchemaIssues({
        fields: [
          { name: 'kunde', type: 'reference', reference: { collection: 'kunden', display: 'name' } },
        ],
      })
    ).toEqual([]);
  });

  it('sammelt mehrere Befunde, statt beim ersten abzubrechen', () => {
    const issues = collectionSchemaIssues({
      fields: [
        { name: 'status', type: 'select' },
        { name: 'Betrag X', type: 'number' },
      ],
      keyField: 'fehlt',
    });
    expect(issues.map((i) => i.code).sort()).toEqual([
      'invalid_field_name',
      'select_without_options',
      'unknown_key_field',
    ]);
  });
});
