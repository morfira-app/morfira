import { describe, it, expect } from 'vitest';
import {
  columnFieldOf,
  editFromField,
  showsReferenceLabel,
  writtenField,
  type SchemaFieldRef,
} from '../column-edit.js';

/**
 * Which field a column writes and how a field of the data model is entered (ADR 0641). A relation
 * is the case where the two names differ: the column shows `kunde_label`, the record store knows
 * `kunde` — written under the column name every save fails with `unknown_field`.
 */

const kunde: SchemaFieldRef = {
  name: 'kunde',
  type: 'reference',
  reference: { collection: 'kunden', display: 'name' },
};

describe('writtenField', () => {
  it('schreibt bei einer Verweis-Spalte den Schlüssel, nicht die Beschriftung', () => {
    expect(writtenField({ field: 'kunde_label', edit: { inputType: 'reference' } })).toBe('kunde');
  });

  it('lässt jede andere Spalte bei ihrem Namen — auch eine, die zufällig so endet', () => {
    expect(writtenField({ field: 'kunde_label' })).toBe('kunde_label');
    expect(writtenField({ field: 'kunde_label', edit: { inputType: 'text' } })).toBe('kunde_label');
    // A relation without a display field shows its key — column and field are the same.
    expect(writtenField({ field: 'kunde', edit: { inputType: 'reference' } })).toBe('kunde');
  });

  it('glaubt dem Datenmodell mehr als der Endung', () => {
    const spalte = { field: 'etikett_label', edit: { inputType: 'reference' as const } };
    expect(writtenField(spalte, [{ name: 'etikett_label' }])).toBe('etikett_label');
    expect(writtenField(spalte, [{ name: 'etikett' }])).toBe('etikett');
  });

  it('macht aus der bloßen Endung keinen leeren Namen', () => {
    expect(writtenField({ field: '_label', edit: { inputType: 'reference' } })).toBe('_label');
  });
});

describe('columnFieldOf', () => {
  it('nennt die Spalte, in der ein Feld steht', () => {
    expect(columnFieldOf(kunde)).toBe('kunde_label');
    expect(columnFieldOf({ ...kunde, reference: { collection: 'kunden' } })).toBe('kunde');
    expect(columnFieldOf({ name: 'datum', type: 'date' })).toBe('datum');
    expect(showsReferenceLabel(kunde)).toBe(true);
  });

  it('ist die Umkehrung von writtenField', () => {
    for (const f of [kunde, { ...kunde, reference: { collection: 'kunden' } }]) {
      expect(writtenField({ field: columnFieldOf(f), edit: editFromField(f) }, [f])).toBe(f.name);
    }
  });
});

describe('editFromField: Beziehung (ADR 0641)', () => {
  it('bietet die Datensätze der Zieltabelle an, Pflicht wie im Modell', () => {
    expect(editFromField(kunde)).toEqual({ editable: true, inputType: 'reference' });
    expect(editFromField({ ...kunde, required: true })).toEqual({
      editable: true,
      inputType: 'reference',
      required: true,
    });
  });

  it('gibt einer Beziehung ohne Zieltabelle keine Eingabe — das Modell ist dort unfertig', () => {
    expect(editFromField({ name: 'kunde', type: 'reference' })).toBeUndefined();
  });

  it('nimmt keine Zieltabelle in die Spalte auf — sie steht im Datenmodell', () => {
    expect(JSON.stringify(editFromField(kunde))).not.toContain('kunden');
  });
});
