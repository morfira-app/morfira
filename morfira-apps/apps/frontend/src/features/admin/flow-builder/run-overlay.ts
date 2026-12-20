/**
 * Test run overlay of the flow editor (ADR 0055) — pure mapping: step results of a run
 * (monitoring drilldown `GET /api/admin/monitoring/runs/:kind/:id`) → state per graph node.
 * Old runs without `nodeId` (before migration 086) simply drop out of the overlay.
 */

export interface RunOverlayEntry {
  status: string;
  durationMs: number | null;
  error: string | null;
}

export type RunOverlay = Record<string, RunOverlayEntry>;

export interface RunDetailStep {
  nodeId: string | null;
  status: string;
  durationMs: number | null;
  error: string | null;
}

export function buildRunOverlay(steps: RunDetailStep[]): RunOverlay {
  const overlay: RunOverlay = {};
  for (const step of steps) {
    if (step.nodeId === null) continue;
    // With repetitions of the same node (loops over sub-graphs) the last entry counts.
    overlay[step.nodeId] = {
      status: step.status,
      durationMs: step.durationMs,
      error: step.error,
    };
  }
  return overlay;
}

/** Compact duration for the node badge: 850 ms · 2.3 s · 1.5 min. */
export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  return `${(ms / 60_000).toFixed(1).replace('.', ',')} min`;
}
