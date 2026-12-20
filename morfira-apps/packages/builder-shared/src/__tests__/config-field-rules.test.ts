import { describe, it, expect } from 'vitest';
import type { ConfigSchemaField, SchemaFieldDefinition } from '@morfira/types';
import {
  collectConfigFieldIssues,
  ergaenzeVoraussetzungen,
  isFieldSet,
  issuesForField,
} from '../config-field-rules.js';

/**
 * The promise of S2: what the renderer decides silently is in the schema and gets reported.
 *
 * The touchstone is not the detection itself (that is trivial) but avoiding false alarms: an explicit
 * `false` and the default values must report nothing — a warning that sits on every table is read by
 * nobody after the third time.
 */

let id = 0;
function field(key: string, def: Partial<SchemaFieldDefinition>): ConfigSchemaField {
  return {
    id: ++id,
    scope: 'element.table',
    field_key: key,
    definition: { label: key, type: 'boolean', ...def } as SchemaFieldDefinition,
    sort_order: id,
  };
}

const schema = [
  field('options.pagination', { conflictsWith: ['options.virtualized', 'options.groupBy'] }),
  field('options.virtualized', { conflictsWith: ['options.pagination'] }),
  field('options.detailFields', { conflictsWith: ['options.responsive'] }),
  field('options.pageSize', { requires: ['options.pagination'] }),
];

describe('collectConfigFieldIssues', () => {
  it('meldet einen Konflikt, wenn beide Felder gesetzt sind', () => {
    const issues = collectConfigFieldIssues(
      { options: { pagination: true, virtualized: true } },
      schema
    );
    expect(issues).toEqual([
      { kind: 'conflict', fieldKey: 'options.pagination', otherKey: 'options.virtualized' },
    ]);
  });

  it('meldet ein Paar nur einmal, obwohl beide Seiten es deklarieren', () => {
    const issues = collectConfigFieldIssues(
      { options: { pagination: true, virtualized: true } },
      schema
    );
    expect(issues.filter((i) => i.kind === 'conflict')).toHaveLength(1);
  });

  it('schweigt bei ausdrücklichem false — sonst meldete jede Tabelle einen Konflikt', () => {
    expect(
      collectConfigFieldIssues({ options: { pagination: true, virtualized: false } }, schema)
    ).toEqual([]);
  });

  it('schweigt, solange nur eines gesetzt ist', () => {
    expect(collectConfigFieldIssues({ options: { virtualized: true } }, schema)).toEqual([]);
  });

  it('meldet eine fehlende Voraussetzung als eigene Art', () => {
    const issues = collectConfigFieldIssues(
      { options: { pageSize: 50, pagination: false } },
      schema
    );
    expect(issues).toEqual([
      { kind: 'missingRequirement', fieldKey: 'options.pageSize', otherKey: 'options.pagination' },
    ]);
  });

  it('nimmt eine leere Liste nicht als gesetzt', () => {
    expect(
      collectConfigFieldIssues({ options: { detailFields: [], responsive: true } }, schema)
    ).toEqual([]);
    expect(
      collectConfigFieldIssues({ options: { detailFields: ['a'], responsive: true } }, schema)
    ).toHaveLength(1);
  });
});

describe('isFieldSet', () => {
  it('trennt „nicht gesetzt" von „auf 0/leer gesetzt"', () => {
    expect(isFieldSet(0)).toBe(true);
    expect(isFieldSet('text')).toBe(true);
    expect(isFieldSet(false)).toBe(false);
    expect(isFieldSet('')).toBe(false);
    expect(isFieldSet(undefined)).toBe(false);
    expect(isFieldSet([])).toBe(false);
  });
});

describe('issuesForField', () => {
  it('zeigt den Hinweis an beiden beteiligten Feldern', () => {
    const issues = collectConfigFieldIssues(
      { options: { pagination: true, virtualized: true } },
      schema
    );
    expect(issuesForField(issues, 'options.pagination')).toHaveLength(1);
    expect(issuesForField(issues, 'options.virtualized')).toHaveLength(1);
    expect(issuesForField(issues, 'options.striped')).toHaveLength(0);
  });
});

describe('ergaenzeVoraussetzungen (ADR 0500, Nachlauf G1)', () => {
  // As in the shipped schema: `pagination` on by default, `layoutPersist` off by default.
  const tabelle = [
    field('options.pagination', {
      defaultValue: true,
      conflictsWith: ['options.virtualized', 'options.groupBy'],
    }),
    field('options.virtualized', { conflictsWith: ['options.pagination'] }),
    field('options.groupBy', {
      type: 'text',
      conflictsWith: ['options.pagination', 'options.virtualized'],
    }),
    field('options.pageSize', { type: 'number', requires: ['options.pagination'] }),
    field('options.pagerAlways', { requires: ['options.pagination'] }),
    field('options.layoutPersist', { defaultValue: false }),
    field('options.resizableColumns', { requires: ['options.layoutPersist'] }),
  ];

  it('schreibt pagination aus, wenn pageSize ohne sie kommt (S1: 6 von 7 Läufen)', () => {
    const r = ergaenzeVoraussetzungen({ options: { pageSize: 10, emptyText: 'x' } }, tabelle);
    expect(r.config).toEqual({ options: { pageSize: 10, emptyText: 'x', pagination: true } });
    expect(r.ergaenzt).toEqual([{ fieldKey: 'options.pageSize', otherKey: 'options.pagination' }]);
    expect(collectConfigFieldIssues(r.config, tabelle)).toEqual([]);
  });

  it('nennt beide Felder, setzt das Gegenfeld aber nur einmal', () => {
    const r = ergaenzeVoraussetzungen({ options: { pageSize: 10, pagerAlways: true } }, tabelle);
    expect(r.config).toEqual({ options: { pageSize: 10, pagerAlways: true, pagination: true } });
    expect(r.ergaenzt.map((e) => e.fieldKey)).toEqual(['options.pageSize', 'options.pagerAlways']);
  });

  it('lässt ein ausdrückliches false stehen — dann war es gewollt aus', () => {
    const ein = { options: { pageSize: 10, pagination: false } };
    expect(ergaenzeVoraussetzungen(ein, tabelle)).toEqual({ config: ein, ergaenzt: [] });
  });

  it('ergänzt nichts, was einen Konflikt erzeugte (groupBy, virtualized)', () => {
    for (const ein of [
      { options: { pageSize: 10, groupBy: 'status' } },
      { options: { pageSize: 10, virtualized: true } },
    ]) {
      expect(ergaenzeVoraussetzungen(ein, tabelle)).toEqual({ config: ein, ergaenzt: [] });
    }
  });

  it('schaltet keine Fähigkeit ein, deren Vorgabe aus ist (layoutPersist bleibt beim Menschen)', () => {
    const ein = { options: { resizableColumns: true } };
    expect(ergaenzeVoraussetzungen(ein, tabelle)).toEqual({ config: ein, ergaenzt: [] });
  });

  it('fasst mit `nur` nur Felder an, die der Aufruf selbst setzt', () => {
    const ein = { options: { pageSize: 10 } };
    expect(ergaenzeVoraussetzungen(ein, tabelle, (k) => k !== 'options.pageSize').ergaenzt).toEqual(
      []
    );
  });

  it('ändert das Original nicht', () => {
    const ein = { options: { pageSize: 10 } };
    ergaenzeVoraussetzungen(ein, tabelle);
    expect(ein).toEqual({ options: { pageSize: 10 } });
  });
});
