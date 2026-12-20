import { describe, it, expect } from 'vitest';

import { collectionSchemaIssues, collectionSchemaSchema } from '../record.js';
import { appBundleSchema } from '../app-transfer.js';
import { diffCollectionSchema, protectionWeakened } from '../schema-diff.js';

/**
 * Lock ("Festschreiben") and retention obligation on the data model (ADR 0320): check
 * statements, detect changes, detect loosening — the same source for editor, admin endpoint and
 * assistant. The rule is enforced in the database (`festschreiben-pg.test.ts`).
 */

const FELDER = [
  { name: 'nummer', type: 'text' as const },
  {
    name: 'status',
    type: 'select' as const,
    options: ['entwurf', 'festgeschrieben', 'versendet', 'storniert'],
  },
  { name: 'betrag', type: 'number' as const },
  { name: 'versendet_am', type: 'datetime' as const },
  { name: 'erledigt', type: 'boolean' as const },
];
const LOCK = {
  field: 'status',
  values: ['festgeschrieben', 'versendet', 'storniert'],
  editable: ['versendet_am'],
};

describe('Schema', () => {
  it('nimmt Festschreiben und Aufbewahrung an — mit Grenzen', () => {
    expect(
      collectionSchemaSchema.safeParse({ fields: FELDER, lock: LOCK, retention: { years: 8 } })
        .success
    ).toBe(true);
    expect(
      collectionSchemaSchema.safeParse({ fields: FELDER, retention: { years: 0 } }).success
    ).toBe(false);
    expect(
      collectionSchemaSchema.safeParse({ fields: FELDER, retention: { years: 31 } }).success
    ).toBe(false);
    expect(
      collectionSchemaSchema.safeParse({ fields: FELDER, lock: { field: 'status', values: [] } })
        .success
    ).toBe(false);
  });

  it('eine gültige Regel hat keine Befunde', () => {
    expect(collectionSchemaIssues({ fields: FELDER, lock: LOCK, retention: { years: 8 } })).toEqual(
      []
    );
    expect(
      collectionSchemaIssues({ fields: FELDER, lock: { field: 'erledigt', values: ['true'] } })
    ).toEqual([]);
  });

  it('meldet unbekanntes Sperrfeld, falschen Typ, fremden Wert und falsche änderbare Felder', () => {
    const codes = (lock: { field: string; values: string[]; editable?: string[] }) =>
      collectionSchemaIssues({ fields: FELDER, lock }).map((i) => [i.code, i.field]);
    expect(codes({ field: 'zustand', values: ['x'] })).toEqual([['lock_unknown_field', 'zustand']]);
    expect(codes({ field: 'betrag', values: ['1'] })).toEqual([['lock_field_type', 'betrag']]);
    expect(codes({ field: 'status', values: ['fertig', 'versendet'] })).toEqual([
      ['lock_value_unknown', 'status'],
    ]);
    expect(codes({ field: 'erledigt', values: ['ja'] })).toEqual([
      ['lock_value_unknown', 'erledigt'],
    ]);
    expect(
      codes({ field: 'status', values: ['versendet'], editable: ['notiz', 'status'] })
    ).toEqual([
      ['lock_editable_unknown', 'notiz'],
      ['lock_editable_unknown', 'status'],
    ]);
    // A text field has no value list — every value is allowed.
    expect(codes({ field: 'nummer', values: ['abgeschlossen'] })).toEqual([]);
  });

  it('reist im Bündel mit — sonst nähme eine Versions-Rückgabe den Schutz still weg', () => {
    const parsed = appBundleSchema.parse({
      morfiraExport: 1,
      application: { slug: 'r', name: 'R' },
      pages: [],
      recordSchemas: [
        {
          collection: 'rechnungen',
          fields: FELDER,
          lock: LOCK,
          retention: { years: 8 },
          uniqueGroups: [{ fields: ['nummer', 'status'] }],
        },
      ],
    });
    expect(parsed.recordSchemas?.[0]).toMatchObject({
      lock: LOCK,
      retention: { years: 8 },
      uniqueGroups: [{ fields: ['nummer', 'status'] }],
    });
  });
});

describe('Änderungen', () => {
  it('Schutz geändert ist eine eigene Änderung, die keine Werte anfasst', () => {
    const vorher = { fields: FELDER };
    const nachher = { fields: FELDER, lock: LOCK, retention: { years: 8 } };
    expect(diffCollectionSchema(vorher, nachher)).toEqual([
      { kind: 'protection_changed', field: 'status', touchesData: false },
    ]);
    expect(diffCollectionSchema(nachher, nachher)).toEqual([]);
  });

  it('Umbenennen des Sperrfelds allein ist keine Schutz-Änderung', () => {
    const vorher = { fields: FELDER, lock: LOCK };
    const nachher = {
      fields: FELDER.map((f) => (f.name === 'status' ? { ...f, name: 'zustand' } : f)),
      lock: { ...LOCK, field: 'zustand' },
    };
    const kinds = diffCollectionSchema(vorher, nachher, [{ from: 'status', to: 'zustand' }]).map(
      (c) => c.kind
    );
    expect(kinds).toEqual(['field_renamed']);
  });
});

describe('Lockern', () => {
  const vorher = { lock: LOCK, retention: { years: 8 } };

  it('strenger ist kein Lockern', () => {
    expect(protectionWeakened(vorher, vorher)).toEqual({
      lock: false,
      retention: false,
      appendOnly: false,
    });
    expect(
      protectionWeakened(vorher, {
        lock: { ...LOCK, values: [...LOCK.values, 'entwurf'], editable: [] },
        retention: { years: 10 },
      })
    ).toEqual({ lock: false, retention: false, appendOnly: false });
    expect(protectionWeakened({}, vorher)).toEqual({
      lock: false,
      retention: false,
      appendOnly: false,
    });
  });

  it('erkennt jedes Lockern', () => {
    expect(protectionWeakened(vorher, {})).toEqual({
      lock: true,
      retention: true,
      appendOnly: false,
    });
    expect(protectionWeakened(vorher, { ...vorher, retention: { years: 6 } }).retention).toBe(true);
    expect(
      protectionWeakened(vorher, { ...vorher, lock: { ...LOCK, values: ['festgeschrieben'] } }).lock
    ).toBe(true);
    expect(
      protectionWeakened(vorher, {
        ...vorher,
        lock: { ...LOCK, editable: ['versendet_am', 'betrag'] },
      }).lock
    ).toBe(true);
    expect(protectionWeakened(vorher, { ...vorher, lock: { ...LOCK, field: 'nummer' } }).lock).toBe(
      true
    );
  });

  it('liest umbenannte Felder mit ihrem neuen Namen', () => {
    const nachher = {
      lock: { field: 'zustand', values: LOCK.values, editable: ['versandt'] },
      retention: { years: 8 },
    };
    expect(
      protectionWeakened(vorher, nachher, [
        { from: 'status', to: 'zustand' },
        { from: 'versendet_am', to: 'versandt' },
      ])
    ).toEqual({ lock: false, retention: false, appendOnly: false });
  });
});
