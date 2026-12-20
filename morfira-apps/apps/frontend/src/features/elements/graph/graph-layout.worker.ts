// The layout of the network outside the main thread (ADR 0531): With a few thousand nodes it takes
// seconds even with Barnes-Hut — in the main thread the whole page would stand still for that long.
import { layoutGraph, type GraphEdge, type GraphNode } from './graph.js';

interface Auftrag {
  id: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
}

const ort = self as unknown as {
  onmessage: ((e: MessageEvent<Auftrag>) => void) | null;
  postMessage: (m: unknown) => void;
};

ort.onmessage = (e) => {
  const { id, nodes, edges, width, height } = e.data;
  ort.postMessage({ id, positioned: layoutGraph(nodes, edges, { width, height }) });
};
