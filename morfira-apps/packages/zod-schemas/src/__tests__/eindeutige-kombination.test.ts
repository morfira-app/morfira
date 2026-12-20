import { describe, it, expect } from 'vitest';

import { collectionSchemaIssues, collectionSchemaSchema, uniqueGroupKey } from '../record.js';
import { diffCollectionSchema } from '../schema-diff.js';

/**
 * Unique field combinations (ADR 0302): check statements, detect changes
 * — also after renaming a field that is part of the combination.
 */

const FELDER = [
  { name: 'mitarbeiter', type: 'text' as const },
  { name: 'datum', type: 'date' as const },
  { name: 'auftrag', type: 'text' as const },
];

describe('Schema', () => {
  it('eine Kombination braucht mindestens zwei Felder', () => {
    expect(
      collectionSchemaSchema.safeParse({ fields: FELDER, uniqueGroups: [{ fields: ['datum'] }] })
        .success
    ).toBe(false);
  });

  it('unbekannte Felder und Wiederholungen sind Fehler', () => {
    const issues = collectionSchemaIssues({
      fields: FELDER,
      uniqueGroups: [
        { fields: ['mitarbeiter', 'tag'] },
        { fields: ['datum', 'mitarbeiter'] },
        { fields: ['mitarbeiter', 'datum'] },
      ],
    });
    expect(issues.map((i) => [i.code, i.field])).toEqual([
      ['unique_group_unknown_field', 'tag'],
      ['unique_group_duplicate', undefined],
    ]);
    expect(issues.every((i) => i.severity === 'error')).toBe(true);
  });

  it('die Reihenfolge der Felder bedeutet nichts', () => {
    expect(uniqueGroupKey(['datum', 'mitarbeiter'])).toBe(uniqueGroupKey(['mitarbeiter', 'datum']));
  });
});

describe('Diff', () => {
  const mit = {
    fields: FELDER,
    uniqueGroups: [{ fields: ['mitarbeiter', 'datum', 'auftrag'] }],
  };

  it('eine neue Kombination berührt den Bestand', () => {
    expect(diffCollectionSchema({ fields: FELDER }, mit)).toEqual([
      {
        kind: 'unique_group_added',
        field: 'mitarbeiter, datum, auftrag',
        groupFields: ['mitarbeiter', 'datum', 'auftrag'],
        touchesData: true,
      },
    ]);
  });

  it('dieselbe Kombination in anderer Reihenfolge ist keine Änderung', () => {
    const umgestellt = {
      fields: FELDER,
      uniqueGroups: [{ fields: ['auftrag', 'datum', 'mitarbeiter'] }],
    };
    expect(diffCollectionSchema(mit, umgestellt)).toEqual([]);
  });

  it('nach dem Umbenennen eines Feldes ist die Kombination nicht neu', () => {
    const umbenannt = {
      fields: FELDER.map((f) => (f.name === 'auftrag' ? { ...f, name: 'job' } : f)),
      uniqueGroups: [{ fields: ['mitarbeiter', 'datum', 'job'] }],
    };
    const changes = diffCollectionSchema(mit, umbenannt, [{ from: 'auftrag', to: 'job' }]);
    expect(changes.map((c) => c.kind)).toEqual(['field_renamed']);
  });

  it('eine entfallene Kombination entwertet nichts und ist keine Änderung mit Prüfbedarf', () => {
    expect(diffCollectionSchema(mit, { fields: FELDER })).toEqual([]);
  });
});
