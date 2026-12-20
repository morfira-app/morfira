/**
 * Pure conversions between the server graph config (`{ nodes, edges }`, see `@morfira/zod-schemas`
 * `actionConfigSchema`) and the editor's `FlowValue`. Generic over the editor-local step type `E`
 * (`EditableStep`/`EditableWorkflowStep`); the caller injects its `editableFromStep`/`stepToPayload`
 * mappers so this module stays free of action/workflow specifics. Unit-tested.
 */
// `true`/`false`/`out` for the built-in handles, or an arbitrary `switch` case handle (R3).
export type EdgeHandle = string;

export interface FlowNode<E> {
  id: string;
  kind: 'start' | 'step';
  position: { x: number; y: number };
  /** `null` for the start node; the editable step otherwise. */
  editable: E | null;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle: EdgeHandle;
}

export interface FlowValue<E> {
  nodes: FlowNode<E>[];
  edges: FlowEdge[];
}

function isPosition(v: unknown): v is { x: number; y: number } {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as { x?: unknown }).x === 'number' &&
    typeof (v as { y?: unknown }).y === 'number'
  );
}

/** Server config → editor value. Seeds a lone `start` node when the config is empty. */
export function configToFlow<E>(
  config: unknown,
  toEditable: (raw: Record<string, unknown>) => E
): FlowValue<E> {
  const obj = config && typeof config === 'object' ? (config as Record<string, unknown>) : {};
  const rawNodes = Array.isArray(obj['nodes']) ? (obj['nodes'] as Record<string, unknown>[]) : [];
  const rawEdges = Array.isArray(obj['edges']) ? (obj['edges'] as Record<string, unknown>[]) : [];

  if (rawNodes.length === 0) {
    return {
      nodes: [{ id: 'start', kind: 'start', position: { x: 250, y: 0 }, editable: null }],
      edges: [],
    };
  }

  const nodes: FlowNode<E>[] = rawNodes.map((n) => {
    const id = String(n['id']);
    const position = isPosition(n['position']) ? n['position'] : { x: 0, y: 0 };
    if (n['type'] === 'start') return { id, kind: 'start', position, editable: null };
    return { id, kind: 'step', position, editable: toEditable(n) };
  });

  const edges: FlowEdge[] = rawEdges.map((e) => ({
    id: String(e['id']),
    source: String(e['source']),
    target: String(e['target']),
    sourceHandle: (e['sourceHandle'] as EdgeHandle) ?? 'out',
  }));

  return { nodes, edges };
}

/** Editor value → server config (`{ nodes, edges }`). */
export function flowToConfig<E extends { type: string }>(
  value: FlowValue<E>,
  toPayload: (editable: E) => Record<string, unknown>
): { nodes: Array<Record<string, unknown>>; edges: FlowEdge[] } {
  const nodes = value.nodes.map((n) => {
    if (n.kind === 'start' || n.editable === null) {
      return { type: 'start', id: n.id, position: n.position };
    }
    return { ...toPayload(n.editable), id: n.id, position: n.position };
  });
  return { nodes, edges: value.edges };
}
