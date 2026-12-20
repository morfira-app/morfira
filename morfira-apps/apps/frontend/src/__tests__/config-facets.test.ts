// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  FACET_ORDER,
  facetOf,
  facetRange,
  groupByFacet,
  isFieldVisible,
  rankOf,
} from '../features/page-editor/config-facets.js';
import type { ConfigSchemaField, SchemaFieldDefinition } from '@morfira/types';

/** Build a schema field — only the parts the facet logic reads. */
function field(key: string, def: Partial<SchemaFieldDefinition> = {}): ConfigSchemaField {
  return {
    id: 0,
    scope: 'element.test',
    field_key: key,
    sort_order: 0,
    definition: { label: key, type: 'text', ...def },
  } as ConfigSchemaField;
}

describe('Fächer (ADR 0082)', () => {
  it('gruppiert in die kanonische Reihenfolge, unabhängig von der Eingabereihenfolge', () => {
    const schema = [
      field('a', { group: 'Ausgabe' }),
      field('b', { group: 'Inhalt' }),
      field('c', { group: 'Verhalten' }),
      field('d', { group: 'Daten' }),
    ];
    expect(groupByFacet(schema).map((g) => g.facet)).toEqual([
      'Inhalt',
      'Daten',
      'Verhalten',
      'Ausgabe',
    ]);
  });

  it('lässt leere Fächer weg, aber verschiebt die vorhandenen nicht', () => {
    const groups = groupByFacet([
      field('a', { group: 'Darstellung' }),
      field('b', { group: 'Inhalt' }),
    ]);
    expect(groups.map((g) => g.facet)).toEqual(['Inhalt', 'Darstellung']);
  });

  it('ordnet ein Feld ohne Fach nach Inhalt statt es verschwinden zu lassen', () => {
    // An unknown facet must not make a field invisible — that is exactly what `advanced` did with
    // 23 whole groups.
    expect(facetOf(field('x'))).toBe('Inhalt');
    expect(facetOf(field('y', { group: 'Erfunden' as never }))).toBe('Inhalt');
  });

  it('behält Schubladen in der Reihenfolge ihres ersten Feldes', () => {
    const [ordnung] = groupByFacet([
      field('a', { group: 'Ordnung', drawer: 'Zeilen' }),
      field('b', { group: 'Ordnung', drawer: 'Spalten' }),
      field('c', { group: 'Ordnung', drawer: 'Zeilen' }),
      field('d', { group: 'Ordnung' }),
    ]);
    expect(ordnung?.drawers.map((d) => [d.name, d.fields.map((f) => f.field_key)])).toEqual([
      ['Zeilen', ['a', 'c']],
      ['Spalten', ['b']],
      [null, ['d']],
    ]);
  });

  it('gibt jedem Fach seinen Nummernkreis', () => {
    expect(facetRange('Inhalt')).toEqual([1000, 1999]);
    expect(facetRange('Ausgabe')).toEqual([6000, 6999]);
    expect(FACET_ORDER).toHaveLength(6);
  });

  it('nimmt „normal" an, wo kein Rang steht', () => {
    expect(rankOf(field('a'))).toBe('normal');
    expect(rankOf(field('b', { rank: 'expert' }))).toBe('expert');
  });
});

describe('Sichtbarkeit (dependsOn)', () => {
  const f = (dep: NonNullable<SchemaFieldDefinition['dependsOn']>) =>
    field('x', { dependsOn: dep });

  it('zeigt ein Feld ohne Bedingung immer', () => {
    expect(isFieldVisible(field('x'), {})).toBe(true);
  });

  it('vergleicht auf Gleichheit — auch über Typgrenzen hinweg', () => {
    // A select yields `'true'`, a checkbox `true`; the same is meant.
    expect(isFieldVisible(f({ field: 'mode', value: 'edit' }), { mode: 'edit' })).toBe(true);
    expect(isFieldVisible(f({ field: 'on', value: true }), { on: 'true' })).toBe(true);
    expect(isFieldVisible(f({ field: 'mode', value: 'edit' }), { mode: 'new' })).toBe(false);
  });

  it('wertet `in` gegen eine Liste aus', () => {
    // The case the operator is needed for: stacking applies to bars and lines.
    const stacked = f({ field: 'chartType', value: ['bar', 'line'], operator: 'in' });
    expect(isFieldVisible(stacked, { chartType: 'bar' })).toBe(true);
    expect(isFieldVisible(stacked, { chartType: 'line' })).toBe(true);
    expect(isFieldVisible(stacked, { chartType: 'pie' })).toBe(false);
  });

  it('wertet `!=` und `exists` aus', () => {
    expect(isFieldVisible(f({ field: 'm', value: 'a', operator: '!=' }), { m: 'b' })).toBe(true);
    expect(isFieldVisible(f({ field: 'm', value: 'a', operator: '!=' }), { m: 'a' })).toBe(false);
    expect(isFieldVisible(f({ field: 'm', value: null, operator: 'exists' }), { m: 'x' })).toBe(
      true
    );
    expect(isFieldVisible(f({ field: 'm', value: null, operator: 'exists' }), { m: '' })).toBe(
      false
    );
  });

  it('findet den Zielwert flach wie verschachtelt', () => {
    // The form keeps dotted keys flat, the stored config nested.
    const dep = f({ field: 'options.pagination', value: true });
    expect(isFieldVisible(dep, { 'options.pagination': true })).toBe(true);
    expect(isFieldVisible(dep, { options: { pagination: true } })).toBe(true);
    expect(isFieldVisible(dep, { options: {} })).toBe(false);
  });
});
