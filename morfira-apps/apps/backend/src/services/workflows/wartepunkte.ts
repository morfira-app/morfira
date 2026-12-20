import { normalizeWorkflowConfig, type GraphEdge } from '@morfira/zod-schemas';
import type pg from 'pg';
import { AppError } from '../../middleware/error-handler.js';

/**
 * Waiting runs and the **current** version of their workflow (ADR 0309).
 *
 * A waiting run resumes with the version that applies when resuming, not the one at start
 * (ADR 0019). That is intended, as long as the step it is waiting for still exists. If it is missing, has
 * a different type or lost the exit of a decision, `resumeGraph` found no targets, and
 * the run silently ended as `success` (spike V3). An approved vacation request
 * would never have been entered, and nobody would have found out.
 *
 * Two places catch this: **saving** checks the waiting runs and asks first before it
 * hits them; **resuming** checks once more, because a run can also pause at an old
 * node after saving. Both use the one pure check `wartepunktBruch`.
 */

type Graph = { nodes: Array<{ id: string; type: string }>; edges: GraphEdge[] };

/** What of the wait point is in the stored `resume_state`. */
export interface Wartepunkt {
  pausedNodeId: string;
  /** Missing in runs that paused before ADR 0165. */
  pausedNodeType?: string;
  /** Exits with a target at the time of pausing (ADR 0309) — missing in older runs. */
  pausedExits?: string[];
}

export type WartepunktBruch =
  | { grund: 'entfernt' }
  | { grund: 'typ_geaendert'; vorher: string; jetzt: string }
  | { grund: 'ausgang_entfernt'; ausgang: string };

/** The exits (`sourceHandle`) of a node that have at least one target — sorted, without duplicates. */
export function ausgaengeVon(config: Graph, nodeId: string): string[] {
  const handles = new Set<string>();
  for (const e of config.edges) {
    if (e.source === nodeId) handles.add(e.sourceHandle);
  }
  return [...handles].sort();
}

/**
 * Does the version `jetzt` still carry the wait point? `ausgaenge` are the exits it had (from
 * the run or the old version); `nurAusgang` narrows the check to the decision that was made
 * — when resuming only the one path counts, when saving every one someone could still choose.
 */
export function wartepunktBruch(
  wp: Wartepunkt,
  jetzt: Graph,
  ausgaenge: string[] | undefined,
  nurAusgang?: string
): WartepunktBruch | null {
  const node = jetzt.nodes.find((n) => n.id === wp.pausedNodeId);
  if (!node) return { grund: 'entfernt' };
  if (wp.pausedNodeType && node.type !== wp.pausedNodeType) {
    return { grund: 'typ_geaendert', vorher: wp.pausedNodeType, jetzt: node.type };
  }
  if (!ausgaenge) return null;
  const vorhanden = new Set(ausgaengeVon(jetzt, wp.pausedNodeId));
  for (const ausgang of nurAusgang === undefined ? ausgaenge : [nurAusgang]) {
    if (ausgaenge.includes(ausgang) && !vorhanden.has(ausgang)) {
      return { grund: 'ausgang_entfernt', ausgang };
    }
  }
  return null;
}

/** A sentence for humans: in the run log, in monitoring and in the rejection to the approver. */
export function bruchMeldung(nodeId: string, bruch: WartepunktBruch): string {
  switch (bruch.grund) {
    case 'entfernt':
      return `Der Schritt „${nodeId}“, auf den dieser Lauf wartete, wurde aus dem Workflow entfernt.`;
    case 'typ_geaendert':
      return `Der Schritt „${nodeId}“, auf den dieser Lauf wartete, ist jetzt ein anderer Schritt (${bruch.vorher} → ${bruch.jetzt}).`;
    case 'ausgang_entfernt':
      return `Der Ausgang „${bruch.ausgang}“ des Schritts „${nodeId}“, auf den dieser Lauf wartete, wurde entfernt.`;
  }
}

export interface BetroffenerLauf {
  runId: number;
  nodeId: string;
  /** Type of the step at which the run waits — the UI shows it instead of the identifier. */
  nodeType?: string;
  bruch: WartepunktBruch;
  meldung: string;
}

/**
 * Ends waiting runs together with their waiting step. Only runs that **at this moment** are still
 * waiting — the same condition as the takeover when resuming (ADR 0165), so that a simultaneous
 * decision either wins or gets a rejection, never both.
 */
export async function wartendeLaeufeBeenden(
  db: Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>,
  laeufe: Array<{ runId: number; meldung: string }>,
  status: 'error' | 'aborted'
): Promise<number[]> {
  const beendet: number[] = [];
  for (const { runId, meldung } of laeufe) {
    const res = await db.query(
      `UPDATE app.workflow_run SET status = $2, error = $3, resume_state = NULL, finished_at = NOW()
        WHERE id = $1 AND status = 'waiting'`,
      [runId, status, meldung]
    );
    if ((res.rowCount ?? 0) === 0) continue;
    // A run from the poll trigger keeps its item until the end (ADR 0445) — here it is.
    await db.query('DELETE FROM app.workflow_run_start WHERE run_id = $1', [runId]);
    await db.query(
      `UPDATE app.workflow_run_step SET status = 'error', error = $2, finished_at = NOW()
        WHERE run_id = $1 AND status = 'waiting'`,
      [runId, meldung]
    );
    beendet.push(runId);
  }
  return beendet;
}

/**
 * The save lock (ADR 0309). Runs **in the transaction of saving**, after the caller
 * has locked the workflow row: the waiting runs are read with `FOR UPDATE`, so that no
 * decision slips through between the check and saving.
 *
 * If the new version hits waiting runs and the admin has not confirmed aborting, it throws
 * `409 WAITING_RUNS_AFFECTED` with the list (`details.runs`) — the UI then asks. With
 * `abbrechen`, exactly these runs are ended as `aborted`, and the list of their identifiers comes
 * back. Changes that do not touch the wait point remain allowed (the run resumes with the new
 * version, ADR 0019).
 */
export async function wartendeLaeufeSichern(
  client: Pick<pg.PoolClient, 'query'>,
  workflowId: number,
  vorherRoh: unknown,
  nachherRoh: unknown,
  abbrechen: boolean
): Promise<number[]> {
  // A run that holds its version (ADR 0418) resumes with it — a new one does not hit it.
  const res = await client.query<{ id: number; resume_state: Wartepunkt | null }>(
    `SELECT id, resume_state FROM app.workflow_run
      WHERE workflow_id = $1 AND status = 'waiting' AND config IS NULL ORDER BY id FOR UPDATE`,
    [workflowId]
  );
  if (res.rows.length === 0) return [];

  const vorher = normalizeWorkflowConfig(vorherRoh);
  const nachher = normalizeWorkflowConfig(nachherRoh);
  const betroffen: BetroffenerLauf[] = [];
  for (const row of res.rows) {
    const wp = row.resume_state;
    if (!wp?.pausedNodeId) continue;
    const ausgaenge = wp.pausedExits ?? ausgaengeVon(vorher, wp.pausedNodeId);
    const bruch = wartepunktBruch(wp, nachher, ausgaenge);
    if (bruch) {
      const nodeType =
        wp.pausedNodeType ?? vorher.nodes.find((n) => n.id === wp.pausedNodeId)?.type;
      betroffen.push({
        runId: row.id,
        nodeId: wp.pausedNodeId,
        ...(nodeType ? { nodeType } : {}),
        bruch,
        meldung: bruchMeldung(wp.pausedNodeId, bruch),
      });
    }
  }
  if (betroffen.length === 0) return [];

  if (!abbrechen) {
    throw new AppError(
      409,
      'WAITING_RUNS_AFFECTED',
      `${betroffen.length} waiting run(s) wait on a step that this version removes or changes. ` +
        'Saving with abortWaitingRuns: true aborts them.',
      {
        runs: betroffen.map(({ runId, nodeId, nodeType, bruch, meldung }) => ({
          runId,
          nodeId,
          ...(nodeType ? { nodeType } : {}),
          ...bruch,
          meldung,
        })),
      }
    ).withMessageKey('serverErrors.wartepunkte.waitingRunsAffected', {
      count: betroffen.length,
    });
  }
  return wartendeLaeufeBeenden(
    client,
    betroffen.map((b) => ({
      runId: b.runId,
      meldung: `Abgebrochen beim Speichern des Workflows: ${b.meldung}`,
    })),
    'aborted'
  );
}
