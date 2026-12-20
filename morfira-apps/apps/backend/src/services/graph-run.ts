import type { GraphEdge } from '@morfira/zod-schemas';

/**
 * Pure graph-traversal helpers shared by the Action- and Workflow-Engine (node-based flow model).
 * Execution is a deterministic depth-first walk from the `start` node, run-once per node (a
 * `visited` set makes merges idempotent and breaks cycles). A **branching** node (`condition` /
 * `ai_condition`) follows the edge of the handle matching its boolean result (`true`/`false`); every
 * other node follows its `out` edges. v1 is **sequential** — multiple outgoing edges fan out one
 * after another, never concurrently (keeps the action's single-transaction atomicity intact).
 */
export interface WalkNode {
  id: string;
  type: string;
}

/**
 * Node types that branch via named source handles instead of plain `out` edges:
 * `condition`/`ai_condition` use `true`/`false`; `switch` uses an arbitrary case handle;
 * `approval` (R12) resumes onto an `approved`/`rejected` handle after a human decision;
 * `user_interaction` resumes onto a `released`/`rejected` handle after a human edits/releases the data;
 * `council` (Core-ADR-020) follows `consensus`/`dissent` depending on how united its council was;
 * `agent` (ADR 0510) follows `done`/`pending` — `pending` when the Core agent asked for an approval;
 * `try` follows `success`/`error` depending on whether its sub-action raised.
 */
export const BRANCHING_TYPES: ReadonlySet<string> = new Set([
  'condition',
  'ai_condition',
  'council',
  'agent',
  'switch',
  'approval',
  'user_interaction',
  'try',
]);

export function buildAdjacency(edges: GraphEdge[]): Map<string, GraphEdge[]> {
  const map = new Map<string, GraphEdge[]>();
  for (const edge of edges) {
    const list = map.get(edge.source);
    if (list) list.push(edge);
    else map.set(edge.source, [edge]);
  }
  return map;
}

export function startNodeId(nodes: WalkNode[]): string | undefined {
  return nodes.find((n) => n.type === 'start')?.id;
}

/** The node ids reachable from `nodeId`: branching node → edges of the chosen handle; else `out` edges. */
export function targetsFor(
  nodeId: string,
  nodeType: string,
  outgoing: Map<string, GraphEdge[]>,
  branch: string | undefined
): string[] {
  const edges = outgoing.get(nodeId) ?? [];
  if (BRANCHING_TYPES.has(nodeType)) {
    // `switch` always returns a concrete handle; `condition`/`ai_condition`/`council` set theirs
    // in every case — `true` stays the fallback for existing data without a reported branch.
    const handle = branch ?? 'true';
    return edges.filter((e) => e.sourceHandle === handle).map((e) => e.target);
  }
  return edges.filter((e) => e.sourceHandle === 'out').map((e) => e.target);
}

/**
 * Serializable traversal checkpoint (R12). Persisted when a node pauses (e.g. `approval`) so the
 * run can be resumed later: the remaining DFS `stack`, the `visited` set, the next `index`, and the
 * id of the node that paused (its outgoing edges are deferred until the resume decision is known).
 */
export interface WalkState {
  stack: string[];
  visited: string[];
  index: number;
  pausedNodeId: string;
}

export interface WalkResult {
  paused: boolean;
  state?: WalkState;
}

/**
 * Walks the graph from `start` (or from a persisted `resume` checkpoint), invoking `run(node, index)`
 * for each executed node in DFS order. `run` returns the branch a branching node took, or `pause`
 * to suspend the walk (the paused node has already executed; its outgoing edges are resolved at
 * resume time once the decision handle is known). Throwing aborts the whole run. Nodes run at most
 * once. Returns `{ paused, state }` — `state` is set only when paused, for the caller to persist.
 */
export async function walkGraph<N extends WalkNode>(
  config: { nodes: N[]; edges: GraphEdge[] },
  run: (node: N, index: number) => Promise<{ branch?: string; pause?: boolean }>,
  resume?: WalkState
): Promise<WalkResult> {
  const outgoing = buildAdjacency(config.edges);
  const byId = new Map(config.nodes.map((n) => [n.id, n]));

  let stack: string[];
  let visited: Set<string>;
  let index: number;

  if (resume) {
    stack = [...resume.stack];
    visited = new Set(resume.visited);
    index = resume.index;
  } else {
    const start = startNodeId(config.nodes);
    if (start === undefined) return { paused: false };
    // Seed with the start node's targets; reverse so the first edge is popped (DFS) first.
    stack = targetsFor(start, 'start', outgoing, undefined).reverse();
    visited = new Set();
    index = 0;
  }

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = byId.get(id);
    if (!node || node.type === 'start') continue;

    const { branch, pause } = await run(node, index++);
    if (pause) {
      // Defer this node's outgoing edges to resume time; persist the rest of the traversal.
      return {
        paused: true,
        state: { stack: [...stack], visited: [...visited], index, pausedNodeId: id },
      };
    }
    const targets = targetsFor(id, node.type, outgoing, branch);
    for (let k = targets.length - 1; k >= 0; k--) stack.push(targets[k]!);
  }
  return { paused: false };
}

/**
 * Resume a paused walk after a decision: push the paused node's chosen-handle targets onto the
 * persisted stack, then continue. Pure seeding around `walkGraph` so callers don't re-derive it.
 */
export async function resumeGraph<N extends WalkNode>(
  config: { nodes: N[]; edges: GraphEdge[] },
  state: WalkState,
  decisionHandle: string,
  pausedNodeType: string,
  run: (node: N, index: number) => Promise<{ branch?: string; pause?: boolean }>
): Promise<WalkResult> {
  const outgoing = buildAdjacency(config.edges);
  const targets = targetsFor(state.pausedNodeId, pausedNodeType, outgoing, decisionHandle);
  const seeded: WalkState = { ...state, stack: [...state.stack] };
  for (let k = targets.length - 1; k >= 0; k--) seeded.stack.push(targets[k]!);
  return walkGraph(config, run, seeded);
}
