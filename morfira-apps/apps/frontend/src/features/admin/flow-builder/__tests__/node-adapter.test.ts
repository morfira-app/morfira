// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { configToFlow, flowToConfig, type FlowValue } from '../node-adapter.js';

interface Editable {
  type: string;
  name: string;
  value: string;
}

const toEditable = (raw: Record<string, unknown>): Editable => ({
  type: String(raw['type']),
  name: String(raw['name'] ?? ''),
  value: String(raw['value'] ?? ''),
});
const toPayload = (e: Editable): Record<string, unknown> => ({
  type: e.type,
  name: e.name,
  value: e.value,
});

describe('configToFlow', () => {
  it('seeds a lone start node for an empty config', () => {
    const flow = configToFlow<Editable>(null, toEditable);
    expect(flow.nodes).toHaveLength(1);
    expect(flow.nodes[0]).toMatchObject({ kind: 'start', editable: null });
    expect(flow.edges).toEqual([]);
  });

  it('maps server nodes/edges into flow nodes (start vs step) and edges', () => {
    const flow = configToFlow<Editable>(
      {
        nodes: [
          { type: 'start', id: 'start', position: { x: 1, y: 2 } },
          { type: 'set_variable', id: 'n0', position: { x: 3, y: 4 }, name: 'A', value: 'v' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'n0', sourceHandle: 'out' }],
      },
      toEditable
    );
    expect(flow.nodes[0]).toMatchObject({ id: 'start', kind: 'start', editable: null });
    expect(flow.nodes[1]).toMatchObject({ id: 'n0', kind: 'step', position: { x: 3, y: 4 } });
    expect(flow.nodes[1]!.editable).toEqual({ type: 'set_variable', name: 'A', value: 'v' });
    expect(flow.edges[0]).toEqual({ id: 'e1', source: 'start', target: 'n0', sourceHandle: 'out' });
  });
});

describe('flowToConfig', () => {
  it('serializes flow nodes back to server config, injecting id/position', () => {
    const value: FlowValue<Editable> = {
      nodes: [
        { id: 'start', kind: 'start', position: { x: 0, y: 0 }, editable: null },
        {
          id: 'n0',
          kind: 'step',
          position: { x: 5, y: 6 },
          editable: { type: 'set_variable', name: 'A', value: 'v' },
        },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'n0', sourceHandle: 'out' }],
    };
    const config = flowToConfig(value, toPayload);
    expect(config.nodes[0]).toEqual({ type: 'start', id: 'start', position: { x: 0, y: 0 } });
    expect(config.nodes[1]).toEqual({
      type: 'set_variable',
      name: 'A',
      value: 'v',
      id: 'n0',
      position: { x: 5, y: 6 },
    });
    expect(config.edges).toBe(value.edges);
  });

  it('round-trips graph config (configToFlow → flowToConfig)', () => {
    const original = {
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        { type: 'set_variable', id: 'n0', position: { x: 3, y: 4 }, name: 'A', value: 'v' },
      ],
      edges: [{ id: 'e1', source: 'start', target: 'n0', sourceHandle: 'out' as const }],
    };
    const back = flowToConfig(configToFlow<Editable>(original, toEditable), toPayload);
    expect(back.nodes).toHaveLength(2);
    expect(back.nodes[1]).toMatchObject({ id: 'n0', type: 'set_variable', name: 'A', value: 'v' });
  });
});
