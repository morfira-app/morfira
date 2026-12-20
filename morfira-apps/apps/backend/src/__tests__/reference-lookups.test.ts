import { describe, it, expect } from 'vitest';
import type { RecordField } from '@morfira/zod-schemas';

import {
  deriveReferenceLookups,
  applyReferenceLabels,
} from '../services/records/reference-lookups.js';

const ref = (name: string, collection: string, display?: string): RecordField => ({
  name,
  type: 'reference',
  reference: { collection, ...(display ? { display } : {}) },
});

describe('deriveReferenceLookups', () => {
  it('leitet aus einem Referenz-Feld mit Anzeigefeld einen projizierten Lookup ab', () => {
    const { lookups, labels } = deriveReferenceLookups([ref('kunde', 'kunden', 'name')]);
    expect(lookups).toEqual([
      { field: 'kunde', collection: 'kunden', as: 'kunde_ref', fields: ['name'] },
    ]);
    expect(labels).toEqual([
      { from: 'kunde_ref', to: 'kunde_label', field: 'name', ref: 'kunde', collection: 'kunden' },
    ]);
  });

  it('liefert ohne Anzeigefeld den ganzen Zieldatensatz und flacht nichts ab', () => {
    const { lookups, labels } = deriveReferenceLookups([ref('kunde', 'kunden')]);
    expect(lookups).toEqual([{ field: 'kunde', collection: 'kunden', as: 'kunde_ref' }]);
    expect(labels).toEqual([]);
  });

  it('lässt Felder anderer Typen unberührt', () => {
    const fields: RecordField[] = [
      { name: 'titel', type: 'text' },
      { name: 'betrag', type: 'number' },
    ];
    expect(deriveReferenceLookups(fields).lookups).toEqual([]);
  });

  it('überspringt eine Referenz ohne Ziel-Sammlung', () => {
    expect(deriveReferenceLookups([{ name: 'kunde', type: 'reference' }]).lookups).toEqual([]);
  });

  it('lässt einem manuell konfigurierten Lookup den Vorrang', () => {
    const manual = [{ field: 'kunde', collection: 'archiv_kunden', as: 'k', fields: ['firma'] }];
    const { lookups } = deriveReferenceLookups([ref('kunde', 'kunden', 'name')], manual);
    // Whoever deliberately resolves the relation differently is not overruled.
    expect(lookups).toEqual([]);
  });

  it('leitet mehrere Referenzen nebeneinander ab', () => {
    const { lookups } = deriveReferenceLookups([
      ref('kunde', 'kunden', 'name'),
      ref('projekt', 'projekte'),
      { name: 'titel', type: 'text' },
    ]);
    expect(lookups.map((l) => l.as)).toEqual(['kunde_ref', 'projekt_ref']);
  });
});

describe('applyReferenceLabels', () => {
  it('macht aus dem Zieldatensatz den reinen Anzeigewert und räumt den Zwischenschlüssel weg', () => {
    const rows: Array<Record<string, unknown>> = [
      { record_key: 'a', kunde: 'K-1', kunde_ref: { name: 'Muster GmbH' } },
    ];
    applyReferenceLabels(rows, [{ from: 'kunde_ref', to: 'kunde_label', field: 'name' }]);
    expect(rows[0]).toEqual({ record_key: 'a', kunde: 'K-1', kunde_label: 'Muster GmbH' });
  });

  it('setzt null, wenn die Referenz ins Leere zeigt', () => {
    const rows: Array<Record<string, unknown>> = [{ kunde: 'weg', kunde_ref: null }];
    applyReferenceLabels(rows, [{ from: 'kunde_ref', to: 'kunde_label', field: 'name' }]);
    expect(rows[0]).toEqual({ kunde: 'weg', kunde_label: null });
  });

  it('setzt null, wenn der Zieldatensatz das Anzeigefeld nicht trägt', () => {
    const rows: Array<Record<string, unknown>> = [{ kunde_ref: { andere: 1 } }];
    applyReferenceLabels(rows, [{ from: 'kunde_ref', to: 'kunde_label', field: 'name' }]);
    expect(rows[0]!['kunde_label']).toBeNull();
  });

  it('lässt die Zeilen unangetastet, wenn es nichts abzuflachen gibt', () => {
    const rows: Array<Record<string, unknown>> = [{ a: 1 }];
    applyReferenceLabels(rows, []);
    expect(rows[0]).toEqual({ a: 1 });
  });
});
