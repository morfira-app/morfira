import { describe, it, expect } from 'vitest';
import type { GraphEdge } from '@morfira/zod-schemas';
import { buildAdjacency, startNodeId, targetsFor, walkGraph, resumeGraph } from '../services/graph-run.js';

function edge(
  source: string,
  target: string,
  sourceHandle: GraphEdge['sourceHandle'] = 'out'
): GraphEdge {
  return { id: `${source}->${target}:${sourceHandle}`, source, target, sourceHandle };
}

describe('graph-run helpers', () => {
  it('startNodeId finds the start node', () => {
    expect(
      startNodeId([
        { id: 'a', type: 'query' },
        { id: 's', type: 'start' },
      ])
    ).toBe('s');
    expect(startNodeId([{ id: 'a', type: 'query' }])).toBeUndefined();
  });

  it('targetsFor: condition follows the matching handle, others follow out', () => {
    const out = buildAdjacency([
      edge('c', 't', 'true'),
      edge('c', 'f', 'false'),
      edge('q', 'n', 'out'),
    ]);
    expect(targetsFor('c', 'condition', out, 'true')).toEqual(['t']);
    expect(targetsFor('c', 'condition', out, 'false')).toEqual(['f']);
    expect(targetsFor('c', 'condition', out, undefined)).toEqual(['t']); // defaults to true
    expect(targetsFor('q', 'query', out, undefined)).toEqual(['n']);
  });

  it('targetsFor: switch follows the case handle (R3, N named outputs)', () => {
    const out = buildAdjacency([
      edge('s', 'a', 'caseA'),
      edge('s', 'b', 'caseB'),
      edge('s', 'd', 'default'),
    ]);
    expect(targetsFor('s', 'switch', out, 'caseA')).toEqual(['a']);
    expect(targetsFor('s', 'switch', out, 'caseB')).toEqual(['b']);
    expect(targetsFor('s', 'switch', out, 'default')).toEqual(['d']);
    expect(targetsFor('s', 'switch', out, 'nope')).toEqual([]); // unknown handle ends the branch
  });
});

describe('walkGraph', () => {
  it('walks a linear chain in order', async () => {
    const config = {
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'a', type: 'query' },
        { id: 'b', type: 'query' },
      ],
      edges: [edge('start', 'a'), edge('a', 'b')],
    };
    const visited: string[] = [];
    await walkGraph(config, async (node) => {
      visited.push(node.id);
      return {};
    });
    expect(visited).toEqual(['a', 'b']);
  });

  it('follows the condition branch (false path) and skips the true path', async () => {
    const config = {
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'c', type: 'condition' },
        { id: 'yes', type: 'query' },
        { id: 'no', type: 'query' },
      ],
      edges: [edge('start', 'c'), edge('c', 'yes', 'true'), edge('c', 'no', 'false')],
    };
    const visited: string[] = [];
    await walkGraph(config, async (node) => {
      visited.push(node.id);
      return node.type === 'condition' ? { branch: 'false' } : {};
    });
    expect(visited).toEqual(['c', 'no']);
  });

  it('runs a merge node only once and terminates on cycles', async () => {
    const config = {
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'a', type: 'query' },
        { id: 'b', type: 'query' },
        { id: 'merge', type: 'query' },
      ],
      // a → merge, b → merge (diamond-ish), plus a cycle merge → a
      edges: [
        edge('start', 'a'),
        edge('a', 'b'),
        edge('a', 'merge'),
        edge('b', 'merge'),
        edge('merge', 'a'),
      ],
    };
    const visited: string[] = [];
    await walkGraph(config, async (node) => {
      visited.push(node.id);
      return {};
    });
    // Each node executes exactly once despite the merge and the cycle back to `a`.
    expect(visited.sort()).toEqual(['a', 'b', 'merge']);
    expect(visited.length).toBe(3);
  });
});

describe('walkGraph pause/resume (R12)', () => {
  // start → a → approval(ap) →(approved) ok / (rejected) no
  const config = {
    nodes: [
      { id: 'start', type: 'start' },
      { id: 'a', type: 'set_variable' },
      { id: 'ap', type: 'approval' },
      { id: 'ok', type: 'notify' },
      { id: 'no', type: 'notify' },
    ],
    edges: [
      edge('start', 'a', 'out'),
      edge('a', 'ap', 'out'),
      edge('ap', 'ok', 'approved'),
      edge('ap', 'no', 'rejected'),
    ],
  };

  it('pauses at the approval node and resumes onto the approved branch', async () => {
    const ran: string[] = [];
    const first = await walkGraph(config, async (node) => {
      ran.push(node.id);
      return node.type === 'approval' ? { pause: true } : {};
    });
    expect(first.paused).toBe(true);
    expect(ran).toEqual(['a', 'ap']); // stopped at approval, branch deferred
    expect(first.state!.pausedNodeId).toBe('ap');

    const ranAfter: string[] = [];
    const second = await resumeGraph(config, first.state!, 'approved', 'approval', async (node) => {
      ranAfter.push(node.id);
      return {};
    });
    expect(second.paused).toBe(false);
    expect(ranAfter).toEqual(['ok']); // only the approved branch; prior nodes not re-run
  });

  it('resumes onto the rejected branch', async () => {
    const first = await walkGraph(config, async (node) => (node.type === 'approval' ? { pause: true } : {}));
    const ranAfter: string[] = [];
    await resumeGraph(config, first.state!, 'rejected', 'approval', async (node) => {
      ranAfter.push(node.id);
      return {};
    });
    expect(ranAfter).toEqual(['no']);
  });
});
