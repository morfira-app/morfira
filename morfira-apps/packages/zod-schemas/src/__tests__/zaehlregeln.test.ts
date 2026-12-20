import { describe, it, expect } from 'vitest';
import { collectionSchemaIssues, collectionSchemaSchema } from '../record.js';

/**
 * Rules across several rows (ADR 0412): what the kind needs must be there — otherwise the DDL service would create
 * a trigger that never counts anything, and nobody would notice.
 */
const FELDER = [
  { name: 'therapeut', type: 'text' as const },
  { name: 'beginn', type: 'datetime' as const },
  { name: 'ende', type: 'datetime' as const },
  { name: 'tag', type: 'date' as const },
  { name: 'verordnung', type: 'reference' as const, reference: { collection: 'verordnungen' } },
  { name: 'notiz', type: 'text' as const },
];

const codes = (groupRules: unknown[]) =>
  collectionSchemaIssues(collectionSchemaSchema.parse({ fields: FELDER, groupRules })).map(
    (i) => i.code
  );

describe('Regeln über mehrere Zeilen — Form', () => {
  it('nimmt die drei Arten der Physio-Praxis an', () => {
    expect(
      codes([
        {
          name: 'frei',
          kind: 'no_overlap',
          groupBy: ['therapeut'],
          start: 'beginn',
          end: 'ende',
          message: 'belegt',
        },
        { name: 'einmal', kind: 'unique', groupBy: ['verordnung'], message: 'schon da' },
        {
          name: 'hoechstens',
          kind: 'max_count',
          groupBy: ['verordnung'],
          max: { via: 'verordnung', field: 'anzahl' },
          message: 'voll',
        },
        {
          name: 'drei_am_tag',
          kind: 'max_count',
          groupBy: ['therapeut', 'tag'],
          max: 3,
          message: 'x',
        },
      ])
    ).toEqual([]);
  });

  it('meldet fehlende Felder, doppelte Namen und was der Art fehlt', () => {
    expect(
      codes([
        { name: 'a', kind: 'unique', groupBy: [], message: 'x' },
        { name: 'a', kind: 'no_overlap', groupBy: ['raum'], start: 'beginn', message: 'x' },
        { name: 'b', kind: 'no_overlap', start: 'beginn', end: 'tag', message: 'x' },
        { name: 'c', kind: 'max_count', groupBy: ['therapeut'], message: 'x' },
        {
          name: 'd',
          kind: 'max_count',
          groupBy: ['notiz'],
          max: { via: 'notiz', field: 'n' },
          message: 'x',
        },
        { name: 'e', kind: 'unique', groupBy: ['therapeut'], max: 2, message: 'x' },
      ])
    ).toEqual([
      'group_rule_shape', // unique without a group
      'group_rule_duplicate_name',
      'group_rule_unknown_field', // raum
      'group_rule_shape', // without an end
      'group_rule_shape', // timestamp with a date
      'group_rule_shape', // without max
      'group_rule_shape', // via is not a reference
      'group_rule_shape', // max on unique
    ]);
  });
});
