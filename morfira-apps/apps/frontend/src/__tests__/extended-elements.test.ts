// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildPivot } from '../features/elements/pivot-table/pivot-data.js';
import { buildTree } from '../features/elements/tree/build-tree.js';
import { buildMonthGrid, bucketByDay } from '../features/elements/calendar/calendar-grid.js';
import { buildSankey } from '../features/elements/sankey/sankey-data.js';
import { getElement } from '../features/elements/registry.js';

describe('buildPivot', () => {
  const rows = [
    { region: 'N', month: 'Jan', amount: 10 },
    { region: 'N', month: 'Feb', amount: 5 },
    { region: 'S', month: 'Jan', amount: 7 },
    { region: 'N', month: 'Jan', amount: 3 },
  ];

  it('cross-tabs row × column with sum aggregation', () => {
    const result = buildPivot({ rows, rowField: 'region', colField: 'month', valueField: 'amount' });
    expect(result.columns).toEqual(['Jan', 'Feb']);
    const north = result.data.find(d => d.row === 'N');
    expect(north?.cells['Jan']).toBe(13); // 10 + 3
    expect(north?.cells['Feb']).toBe(5);
    expect(north?.total).toBe(18);
    const south = result.data.find(d => d.row === 'S');
    expect(south?.cells['Jan']).toBe(7);
    expect(south?.cells['Feb']).toBe(0); // missing combination → 0
  });

  it('counts rows when agg=count', () => {
    const result = buildPivot({ rows, rowField: 'region', colField: 'month', agg: 'count' });
    expect(result.data.find(d => d.row === 'N')?.cells['Jan']).toBe(2);
  });

  it('averages when agg=avg', () => {
    const result = buildPivot({
      rows,
      rowField: 'region',
      colField: 'month',
      valueField: 'amount',
      agg: 'avg',
    });
    expect(result.data.find(d => d.row === 'N')?.cells['Jan']).toBe(6.5); // (10+3)/2
  });
});

describe('buildTree', () => {
  it('nests children under their parent and keeps roots', () => {
    const rows = [
      { id: '1', parent_id: '', name: 'Root' },
      { id: '2', parent_id: '1', name: 'Child A' },
      { id: '3', parent_id: '1', name: 'Child B' },
      { id: '4', parent_id: '2', name: 'Grandchild' },
    ];
    const roots = buildTree({ rows, idField: 'id', parentField: 'parent_id', labelField: 'name' });
    expect(roots).toHaveLength(1);
    expect(roots[0]?.label).toBe('Root');
    expect(roots[0]?.children.map(c => c.id)).toEqual(['2', '3']);
    expect(roots[0]?.children[0]?.children[0]?.label).toBe('Grandchild');
  });

  it('treats unknown parents as roots', () => {
    const rows = [{ id: '5', parent_id: '999', name: 'Orphan' }];
    const roots = buildTree({ rows, idField: 'id', parentField: 'parent_id', labelField: 'name' });
    expect(roots).toHaveLength(1);
    expect(roots[0]?.id).toBe('5');
  });

  it('does not lose nodes that form a cycle', () => {
    const rows = [
      { id: 'a', parent_id: 'b', name: 'A' },
      { id: 'b', parent_id: 'a', name: 'B' },
    ];
    const roots = buildTree({ rows, idField: 'id', parentField: 'parent_id', labelField: 'name' });
    const ids = roots.map(r => r.id).sort();
    expect(ids).toContain('a');
    expect(ids).toContain('b');
  });
});

describe('buildMonthGrid', () => {
  it('returns 42 cells starting on a Monday', () => {
    const grid = buildMonthGrid(2026, 5); // June 2026
    expect(grid).toHaveLength(42);
    // June 1 2026 is a Monday → first cell is June 1, in-month.
    expect(grid[0]?.date).toBe('2026-06-01');
    expect(grid[0]?.inMonth).toBe(true);
  });

  it('pads with leading days from the previous month', () => {
    const grid = buildMonthGrid(2026, 0); // Jan 2026; Jan 1 is a Thursday
    expect(grid[0]?.inMonth).toBe(false); // leading Monday belongs to Dec
    const jan1 = grid.find(c => c.date === '2026-01-01');
    expect(jan1?.inMonth).toBe(true);
  });
});

describe('bucketByDay', () => {
  it('groups rows by normalised day', () => {
    const rows = [
      { date: '2026-06-01T08:00:00Z', t: 'a' },
      { date: '2026-06-01', t: 'b' },
      { date: '2026-06-02', t: 'c' },
      { date: '', t: 'skip' },
    ];
    const map = bucketByDay(rows, 'date');
    expect(map.get('2026-06-01')).toHaveLength(2);
    expect(map.get('2026-06-02')).toHaveLength(1);
    expect(map.has('')).toBe(false);
  });
});

describe('buildSankey', () => {
  it('maps source/target to node indices and carries value', () => {
    const rows = [
      { from: 'A', to: 'B', v: 5 },
      { from: 'B', to: 'C', v: 2 },
      { from: 'A', to: 'C', v: 1 },
    ];
    const { nodes, links } = buildSankey({
      rows,
      sourceField: 'from',
      targetField: 'to',
      valueField: 'v',
    });
    expect(nodes.map(n => n.name)).toEqual(['A', 'B', 'C']);
    expect(links[0]).toEqual({ source: 0, target: 1, value: 5 });
    expect(links[1]).toEqual({ source: 1, target: 2, value: 2 });
    expect(links[2]).toEqual({ source: 0, target: 2, value: 1 });
  });

  it('skips self-links and empty endpoints; defaults value to 1', () => {
    const rows = [
      { from: 'A', to: 'A' },
      { from: 'A', to: '' },
      { from: 'A', to: 'B' },
    ];
    const { links } = buildSankey({ rows, sourceField: 'from', targetField: 'to' });
    expect(links).toHaveLength(1);
    expect(links[0]?.value).toBe(1);
  });
});

describe('extended element registrations', () => {
  const types = [
    'markdown',
    'image',
    'json',
    'tabs',
    'detail-card',
    'date-range',
    'file-upload',
    'transfer-list',
    'sparkline',
    'metric-group',
    'comparison',
    'pivot-table',
    'timeline',
    'tree',
    'kanban',
    'calendar',
    'swimlane',
    'sankey',
  ];

  it('registers every extended element type with a matching config scope', () => {
    for (const type of types) {
      const reg = getElement(type);
      expect(reg, `${type} registered`).toBeDefined();
      expect(reg?.configScope).toBe(`element.${type}`);
    }
  });
});
