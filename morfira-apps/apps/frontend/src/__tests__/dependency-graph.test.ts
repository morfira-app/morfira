// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildDependencyGraph, getAffectedRefNames } from '../features/page-viewer/dependency-graph.js';
import type { PageElement } from '@morfira/types';

function el(id: number, refName: string, query?: string): PageElement {
  return {
    id,
    app_id: 1,
    page_id: 1,
    element_type: query ? 'table' : 'datepicker',
    ref_name: refName,
    config: {},
    data_source: query ? { type: 'sql', query } : null,
    sort_order: id,
    is_active: true,
  };
}

describe('buildDependencyGraph', () => {
  it('links a data element to an input it depends on', () => {
    const graph = buildDependencyGraph([
      el(1, 'picker'),
      el(2, 'table1', 'SELECT * FROM d WHERE dt = ${page.elements.picker.value}'),
    ]);
    expect(graph.dependents.get('picker')).toEqual(new Set(['table1']));
  });

  it('returns empty dependents for an element with no downstream dependents', () => {
    const graph = buildDependencyGraph([
      el(1, 'table1', 'SELECT * FROM data'),
    ]);
    expect(getAffectedRefNames(graph, 'table1')).toHaveLength(0);
  });

  it('ignores elements without data_source', () => {
    const graph = buildDependencyGraph([
      el(1, 'picker'),
      el(2, 'kpi1'),
    ]);
    expect(graph.dependents.size).toBe(0);
  });

  it('tracks tokens in data_source fields other than query', () => {
    const elements: PageElement[] = [
      el(1, 'picker'),
      {
        id: 2,
        app_id: 1,
        page_id: 1,
        element_type: 'table',
        ref_name: 'table1',
        config: {},
        data_source: {
          type: 'api',
          body: { filter: '${page.elements.picker.value}' },
        } as unknown as PageElement['data_source'],
        sort_order: 2,
        is_active: true,
      },
    ];
    const graph = buildDependencyGraph(elements);
    expect(graph.dependents.get('picker')).toEqual(new Set(['table1']));
  });

  it('supports multiple dependents on the same input', () => {
    const graph = buildDependencyGraph([
      el(1, 'picker'),
      el(2, 'table1', 'SELECT * FROM d WHERE dt = ${page.elements.picker.value}'),
      el(3, 'chart1', 'SELECT * FROM c WHERE dt = ${page.elements.picker.value}'),
    ]);
    const deps = graph.dependents.get('picker');
    expect(deps).toContain('table1');
    expect(deps).toContain('chart1');
    expect(deps?.size).toBe(2);
  });
});

describe('getAffectedRefNames', () => {
  it('returns direct dependents', () => {
    const graph = buildDependencyGraph([
      el(1, 'picker'),
      el(2, 'table1', 'SELECT * FROM d WHERE dt = ${page.elements.picker.value}'),
    ]);
    const affected = getAffectedRefNames(graph, 'picker');
    expect(affected).toContain('table1');
    expect(affected).toHaveLength(1);
  });

  it('returns transitive dependents', () => {
    const graph = buildDependencyGraph([
      el(1, 'picker'),
      el(2, 'kpi1', 'SELECT COUNT(*) FROM d WHERE dt = ${page.elements.picker.value}'),
      el(3, 'table1', 'SELECT * FROM d WHERE kpi = ${page.elements.kpi1.value}'),
    ]);
    const affected = getAffectedRefNames(graph, 'picker');
    expect(affected).toContain('kpi1');
    expect(affected).toContain('table1');
    expect(affected).toHaveLength(2);
  });

  it('does not loop on circular dependencies', () => {
    const elements = [
      el(1, 'a', 'SELECT * FROM t WHERE x = ${page.elements.b.value}'),
      el(2, 'b', 'SELECT * FROM t WHERE x = ${page.elements.a.value}'),
    ];
    const graph = buildDependencyGraph(elements);
    // Should terminate without infinite loop
    const affected = getAffectedRefNames(graph, 'a');
    expect(affected).toContain('b');
  });

  it('returns empty array when no dependents', () => {
    const graph = buildDependencyGraph([el(1, 'picker')]);
    expect(getAffectedRefNames(graph, 'picker')).toHaveLength(0);
  });
});
