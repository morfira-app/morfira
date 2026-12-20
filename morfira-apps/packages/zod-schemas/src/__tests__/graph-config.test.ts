import { describe, it, expect } from 'vitest';
import { normalizeActionConfig, legacyStepsToGraph } from '../action.js';
import { normalizeWorkflowConfig } from '../workflow.js';

describe('normalizeActionConfig', () => {
  it('passes a graph config through (validated)', () => {
    const graph = {
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        {
          type: 'set_variable',
          id: 'n0',
          position: { x: 0, y: 120 },
          key: 'k',
          value: 'v',
          onError: 'abort',
        },
      ],
      edges: [{ id: 'start->n0', source: 'start', target: 'n0', sourceHandle: 'out' }],
    };
    const result = normalizeActionConfig(graph);
    expect(result.nodes).toHaveLength(2);
    expect(result.edges[0]!.target).toBe('n0');
  });

  it('lifts a legacy { steps } config into a start-anchored chain', () => {
    const result = normalizeActionConfig({
      steps: [
        { type: 'set_variable', key: 'a', value: '1' },
        { type: 'set_variable', key: 'b', value: '2' },
      ],
    });
    expect(result.nodes.map((n) => n.type)).toEqual(['start', 'set_variable', 'set_variable']);
    // start → n0 → n1
    expect(result.edges).toEqual([
      { id: 'start->n0', source: 'start', target: 'n0', sourceHandle: 'out' },
      { id: 'n0->n1', source: 'n0', target: 'n1', sourceHandle: 'out' },
    ]);
  });

  it('maps a legacy condition onFalse:stop to a single true edge (no false edge)', () => {
    const { edges } = legacyStepsToGraph([
      { type: 'condition', left: '${vars.x}', operator: '==', right: '1', onFalse: 'stop' },
      { type: 'set_variable', key: 'a', value: '1' },
    ]);
    const fromCondition = edges.filter((e) => e['source'] === 'n0');
    expect(fromCondition).toEqual([
      { id: 'n0->n1:true', source: 'n0', target: 'n1', sourceHandle: 'true' },
    ]);
  });

  it('maps a legacy condition onFalse:continue to both true and false edges', () => {
    const { edges } = legacyStepsToGraph([
      { type: 'condition', left: '${vars.x}', operator: '==', right: '1', onFalse: 'continue' },
      { type: 'set_variable', key: 'a', value: '1' },
    ]);
    const handles = edges.filter((e) => e['source'] === 'n0').map((e) => e['sourceHandle']);
    expect(handles.sort()).toEqual(['false', 'true']);
  });
});

describe('normalizeWorkflowConfig', () => {
  it('lifts a legacy workflow { steps } config into a graph', () => {
    const result = normalizeWorkflowConfig({
      steps: [{ type: 'invoke_action', targetAppId: 1, actionId: 2 }],
    });
    expect(result.nodes.map((n) => n.type)).toEqual(['start', 'invoke_action']);
    expect(result.edges[0]).toMatchObject({ source: 'start', target: 'n0', sourceHandle: 'out' });
  });
});
