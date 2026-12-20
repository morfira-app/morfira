import { describe, it, expect } from 'vitest';

import { diffCollectionSchema, diffTouchesData } from '../schema-diff.js';
import type { CollectionSchemaInput } from '../record.js';

const before: CollectionSchemaInput = {
  fields: [
    { name: 'titel', type: 'text' },
    { name: 'betrag', type: 'text' },
    { name: 'status', type: 'select', options: ['offen', 'geprüft', 'fertig'] },
  ],
};

function after(fields: CollectionSchemaInput['fields'], keyField?: string): CollectionSchemaInput {
  return { fields, ...(keyField ? { keyField } : {}) };
}

describe('diffCollectionSchema', () => {
  it('meldet bei einer neuen Sammlung nur Zugänge — Bestand kann es nicht geben', () => {
    const changes = diffCollectionSchema(null, before);
    expect(changes.every((c) => c.kind === 'field_added' && !c.touchesData)).toBe(true);
    expect(diffTouchesData(changes)).toBe(false);
  });

  it('erkennt ein neues Feld als folgenlos für den Bestand', () => {
    const changes = diffCollectionSchema(
      before,
      after([...before.fields, { name: 'notiz', type: 'text' }])
    );
    expect(changes).toEqual([{ kind: 'field_added', field: 'notiz', touchesData: false }]);
  });

  it('macht aus entfernt+hinzugefügt eine Umbenennung, wenn der Aufrufer sie meldet', () => {
    const changes = diffCollectionSchema(
      before,
      after([
        { name: 'bezeichnung', type: 'text' },
        { name: 'betrag', type: 'text' },
        { name: 'status', type: 'select', options: ['offen', 'geprüft', 'fertig'] },
      ]),
      [{ from: 'titel', to: 'bezeichnung' }]
    );
    expect(changes).toEqual([
      { kind: 'field_renamed', field: 'bezeichnung', previousName: 'titel', touchesData: true },
    ]);
  });

  it('hält dieselbe Änderung ohne gemeldete Umbenennung für entfernt + hinzugefügt', () => {
    const changes = diffCollectionSchema(
      before,
      after([
        { name: 'bezeichnung', type: 'text' },
        { name: 'betrag', type: 'text' },
        { name: 'status', type: 'select', options: ['offen', 'geprüft', 'fertig'] },
      ])
    );
    expect(changes.map((c) => c.kind).sort()).toEqual(['field_added', 'field_removed']);
  });

  it('ignoriert eine gemeldete Umbenennung auf ein Feld, das es schon gab', () => {
    // Otherwise the backfill would overwrite the values of an existing field.
    const changes = diffCollectionSchema(
      before,
      after([
        { name: 'betrag', type: 'text' },
        { name: 'status', type: 'select', options: ['offen', 'geprüft', 'fertig'] },
      ]),
      [{ from: 'titel', to: 'betrag' }]
    );
    expect(changes.some((c) => c.kind === 'field_renamed')).toBe(false);
    expect(changes).toEqual([{ kind: 'field_removed', field: 'titel', touchesData: true }]);
  });

  it('meldet ein entferntes Feld als datenrelevant (die Werte bleiben unsichtbar liegen)', () => {
    const changes = diffCollectionSchema(before, after(before.fields.slice(1)));
    expect(changes).toEqual([{ kind: 'field_removed', field: 'titel', touchesData: true }]);
  });

  it('erkennt nachträgliches required und unique', () => {
    const changes = diffCollectionSchema(
      before,
      after([
        { name: 'titel', type: 'text', required: true, unique: true },
        ...before.fields.slice(1),
      ])
    );
    expect(changes.map((c) => c.kind)).toEqual(['required_added', 'unique_added']);
    expect(changes.every((c) => c.touchesData)).toBe(true);
  });

  it('meldet einen Typwechsel mit Herkunft und Ziel', () => {
    const changes = diffCollectionSchema(
      before,
      after([
        { name: 'titel', type: 'text' },
        { name: 'betrag', type: 'number' },
        before.fields[2]!,
      ])
    );
    expect(changes).toEqual([
      { kind: 'type_changed', field: 'betrag', from: 'text', to: 'number', touchesData: true },
    ]);
  });

  it('meldet entfallene Auswahlwerte einzeln', () => {
    const changes = diffCollectionSchema(
      before,
      after([
        ...before.fields.slice(0, 2),
        { name: 'status', type: 'select', options: ['offen', 'fertig'] },
      ])
    );
    expect(changes).toEqual([
      {
        kind: 'option_removed',
        field: 'status',
        removedOptions: ['geprüft'],
        touchesData: true,
      },
    ]);
  });

  it('meldet einen gewechselten Schlüssel, aber nicht als Eingriff in den Bestand', () => {
    const changes = diffCollectionSchema(before, after(before.fields, 'titel'));
    expect(changes).toEqual([{ kind: 'key_field_changed', field: 'titel', touchesData: false }]);
  });

  it('schweigt bei einem unveränderten Schema', () => {
    expect(diffCollectionSchema(before, after(before.fields))).toEqual([]);
  });

  it('kombiniert Umbenennung und Verschärfung am selben Feld', () => {
    const changes = diffCollectionSchema(
      before,
      after([{ name: 'bezeichnung', type: 'text', required: true }, ...before.fields.slice(1)]),
      [{ from: 'titel', to: 'bezeichnung' }]
    );
    expect(changes.map((c) => c.kind).sort()).toEqual(['field_renamed', 'required_added']);
    // The required refers to the NEW name — otherwise the measurement would count the wrong field.
    expect(changes.find((c) => c.kind === 'required_added')?.field).toBe('bezeichnung');
  });
});
