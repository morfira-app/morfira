import { useEffect, useMemo, useState } from 'react';
import { layoutGraph, type GraphEdge, type GraphNode, type PositionedNode } from './graph.js';

/**
 * From this node count a web worker computes (ADR 0531). Below that the layout takes under 0.1 s
 * (spike V1) — a worker would bring only a flicker “Ordne an …” (arranging …) there.
 */
export const WORKER_AB = 300;

/**
 * Positions for a network — small synchronous, large in the worker. `positioned` is `null` as long as the
 * worker computes. Without a worker (tests, very old browsers) it always computes synchronously.
 */
export function useGraphLayout(
  nodes: GraphNode[],
  edges: GraphEdge[],
  size: { width: number; height: number }
): { positioned: PositionedNode[] | null; pending: boolean } {
  const gross = nodes.length >= WORKER_AB && typeof Worker !== 'undefined';
  const sofort = useMemo(
    () => (gross ? null : layoutGraph(nodes, edges, size)),
    // `size` is a constant of the caller; the fields suffice as dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [gross, nodes, edges, size.width, size.height]
  );
  const [ergebnis, setErgebnis] = useState<{ fuer: GraphNode[]; pos: PositionedNode[] } | null>(
    null
  );

  useEffect(() => {
    if (!gross) return;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./graph-layout.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      // No worker allowed (an operator's CSP, older environment): then in the main thread after all.
      setErgebnis({ fuer: nodes, pos: layoutGraph(nodes, edges, size) });
      return;
    }
    worker.onmessage = (e: MessageEvent<{ positioned: PositionedNode[] }>) => {
      setErgebnis({ fuer: nodes, pos: e.data.positioned });
      worker.terminate();
    };
    worker.onerror = () => {
      worker.terminate();
      setErgebnis({ fuer: nodes, pos: layoutGraph(nodes, edges, size) });
    };
    worker.postMessage({ id: 1, nodes, edges, width: size.width, height: size.height });
    // New data before the result: The old job is discarded, not waited for.
    return () => worker.terminate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gross, nodes, edges, size.width, size.height]);

  if (!gross) return { positioned: sofort, pending: false };
  // A result applies only to the nodes for which it was computed.
  const aktuell = ergebnis && ergebnis.fuer === nodes ? ergebnis.pos : null;
  return { positioned: aktuell, pending: aktuell === null };
}
