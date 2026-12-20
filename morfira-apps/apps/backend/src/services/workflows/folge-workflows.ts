import { pool } from '../../db/pool.js';
import { matchesEventPattern } from './event-bus.js';

/**
 * Which actions of an app trigger a workflow on completion (`action:completed` — or
 * `action:failed`: a caller can cause the failure itself with an unsuitable value)?
 *
 * A workflow runs as the system with admin rights, may send mail and HTTP, and writes into any
 * app — none of that is in the action's steps, from which `deriveActionRisk` reads the level
 * (review MCP S-25). For the level, a follow-up workflow therefore means "after consent", for
 * every AI actor (ADR 0252–0254).
 *
 * Read cautiously: subscriptions apply instance-wide; a filter on fields other than `appId`,
 * `actionId` or `status` (such as `runId`) cannot be decided in advance and counts as a hit.
 */
export async function folgeWorkflowPruefer(
  appId: number,
  /**
   * `webhook`: the action runs via its webhook — then `webhook:received` also fires before the run
   * (with `appId`/`actionId`, without status). For the boundary of an agent's automations (ADR 0448).
   */
  opts: { webhook?: boolean } = {}
): Promise<(actionId: number) => boolean> {
  const finde = await folgeWorkflowsFinder(appId, opts);
  return (actionId) => finde(actionId).length > 0;
}

/** A switched-on workflow that listens to the events of an action. */
export interface FolgeWorkflow {
  id: number;
  name: string;
  config: unknown;
}

/**
 * The same check as `folgeWorkflowPruefer` — one rule —, but with the workflows themselves: the
 * message is to name them and say what they do (ADR 0448, follow-up acceptance round 3).
 */
export async function folgeWorkflowsFinder(
  appId: number,
  opts: { webhook?: boolean } = {}
): Promise<(actionId: number) => FolgeWorkflow[]> {
  const { rows } = await pool.query<{
    workflow_id: number;
    name: string;
    config: unknown;
    event_pattern: string;
    filter_config: Record<string, unknown> | null;
  }>(
    `SELECT s.workflow_id, w.name, w.config, s.event_pattern, s.filter_config
       FROM app.workflow_subscription s
       JOIN app.workflow w ON w.id = s.workflow_id
      WHERE s.is_active = true AND w.is_active = true`
  );
  // Per event, the status values it can carry (engine.ts).
  const EREIGNISSE: Array<[string, Array<string | null>]> = [
    ['action:completed', ['success']],
    ['action:failed', ['error', 'aborted']],
    ...(opts.webhook
      ? ([['webhook:received', [null]]] as Array<[string, Array<string | null>]>)
      : []),
  ];
  const faelle = EREIGNISSE.flatMap(([name, status]) =>
    (rows ?? [])
      .filter((r) => matchesEventPattern(r.event_pattern, name))
      .map((r) => ({ r, filter: r.filter_config ?? {}, status }))
  );
  if (faelle.length === 0) return () => [];
  return (actionId) => {
    const treffer = new Map<number, FolgeWorkflow>();
    for (const { r, filter, status } of faelle) {
      const passt = status.some((st) => {
        const ereignis: Record<string, unknown> = {
          appId,
          actionId,
          ...(st !== null ? { status: st } : {}),
        };
        return Object.entries(filter).every(([k, v]) => !(k in ereignis) || ereignis[k] === v);
      });
      if (passt) treffer.set(r.workflow_id, { id: r.workflow_id, name: r.name, config: r.config });
    }
    return [...treffer.values()].sort((a, b) => a.id - b.id);
  };
}
