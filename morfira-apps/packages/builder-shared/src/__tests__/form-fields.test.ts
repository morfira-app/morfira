import { describe, it, expect } from 'vitest';
import {
  completeFormFields,
  formCreatesRecords,
  formFieldIsOpen,
  formFieldName,
  missingFormFields,
} from '../form-fields.js';
import type { SchemaFieldRef } from '../column-edit.js';

/**
 * The field list of a form, completed from the data model (ADR 0641). Occasion: three forms of the
 * electrician app listed plain names — the window showed unlabeled text boxes, and the customer had
 * to be typed in as a key.
 */

const modell: SchemaFieldRef[] = [
  { name: 'nummer', label: 'Nummer', type: 'text', required: true, auto: { kind: 'sequence' } },
  {
    name: 'kunde',
    label: 'Kunde',
    type: 'reference',
    required: true,
    reference: { collection: 'kunden', display: 'name' },
  },
  { name: 'datum', label: 'Datum', type: 'date', required: true },
  { name: 'status', label: 'Status', type: 'select', options: ['offen', 'bezahlt'] },
  { name: 'betrag', label: 'Betrag', type: 'number', unit: '€' },
];

describe('completeFormFields', () => {
  it('macht aus bloßen Namen die Felder des Datenmodells', () => {
    expect(completeFormFields(['kunde', 'datum'], modell)).toEqual([modell[1], modell[2]]);
  });

  it('lässt gewinnen, was der Eintrag selbst sagt', () => {
    expect(
      completeFormFields([{ name: 'kunde', label: 'Auftraggeber', required: false }], modell)
    ).toEqual([{ ...modell[1], label: 'Auftraggeber', required: false }]);
  });

  it('ergänzt einem Verweis das Ziel und einer Auswahl die Werte, wenn sie fehlen', () => {
    const [verweis, auswahl] = completeFormFields(
      [
        { name: 'kunde', type: 'reference' },
        { name: 'status', type: 'select', label: 'Stand' },
      ],
      modell
    );
    expect(verweis).toMatchObject({ reference: { collection: 'kunden', display: 'name' } });
    expect(auswahl).toMatchObject({ label: 'Stand', options: ['offen', 'bezahlt'] });
  });

  it('lässt leere Angaben nichts verdecken — sonst bliebe die Auswahl leer', () => {
    const [auswahl, verweis, betrag] = completeFormFields(
      [
        { name: 'status', type: 'select', options: [], label: '' },
        { name: 'kunde', type: 'reference', reference: { collection: '' } },
        { name: 'betrag', type: '' },
      ],
      modell
    );
    expect(auswahl).toEqual(modell[3]);
    expect(verweis).toEqual(modell[1]);
    expect(betrag).toEqual(modell[4]);
  });

  it('fasst einen beschriebenen Eintrag nicht an', () => {
    const eintraege = [
      { name: 'betrag', type: 'text', label: 'Summe' },
      { name: 'status', type: 'select', options: ['ja'] },
      { name: 'status', type: 'select', optionsSource: { ref: 'liste', valueField: 'wert' } },
    ];
    expect(completeFormFields(eintraege, modell)).toEqual(eintraege);
  });

  it('zeigt einen unbekannten Namen als Textfeld und einen Eintrag ohne Namen gar nicht', () => {
    expect(completeFormFields(['bemerkung', { label: 'Nur Text' }, null, ' '], modell)).toEqual([
      { type: 'text', name: 'bemerkung' },
    ]);
  });
});

describe('formFieldName und formFieldIsOpen', () => {
  it('liest beide Schreibweisen', () => {
    expect(formFieldName(' kunde ')).toBe('kunde');
    expect(formFieldName({ name: 'kunde' })).toBe('kunde');
    expect(formFieldName({ field: 'kunde' })).toBe('');
    expect(formFieldName(7)).toBe('');
  });

  it('hält nur einen Eintrag für offen, dem die Feldart fehlt', () => {
    expect(formFieldIsOpen('kunde')).toBe(true);
    expect(formFieldIsOpen({ name: 'kunde' })).toBe(true);
    expect(formFieldIsOpen({ name: 'status', type: 'select' })).toBe(true);
    expect(formFieldIsOpen({ name: 'notiz', type: 'textarea' })).toBe(false);
  });
});

describe('missingFormFields', () => {
  it('nennt die Pflichtfelder, die die Liste auslässt — nicht, was das Modell selbst setzt', () => {
    expect(missingFormFields(['datum'], { fields: modell }).map((f) => f.name)).toEqual(['kunde']);
    expect(missingFormFields(['datum', { name: 'kunde' }], { fields: modell })).toEqual([]);
    expect(missingFormFields(['datum'], undefined)).toEqual([]);
  });

  it('fragt niemanden nach sich selbst: Die Person der Zeile trägt der Server ein (ADR 0627)', () => {
    const model = { fields: modell, rowAccess: { see: { own: { field: 'kunde' } } } };
    expect(missingFormFields(['datum'], model)).toEqual([]);
  });
});

describe('formCreatesRecords', () => {
  const cfg = { collection: 'rechnungen', fields: ['datum'] };
  it('gilt nur, wo das Formular selbst in die Tabelle schreibt', () => {
    expect(formCreatesRecords(cfg, null)).toBe(true);
    expect(formCreatesRecords({ ...cfg, submitActionId: 4 }, null)).toBe(false);
    expect(formCreatesRecords({ ...cfg, readOnly: true }, null)).toBe(false);
    expect(formCreatesRecords({ fields: ['datum'] }, null)).toBe(false);
  });

  it('lässt ein Formular mit Datenquelle in Ruhe — es kann nur zum Ändern da sein', () => {
    expect(formCreatesRecords(cfg, { type: 'record', collection: 'rechnungen' })).toBe(false);
  });
});
