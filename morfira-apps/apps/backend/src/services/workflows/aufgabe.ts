import {
  collectFileRefs,
  hasTaskContract,
  markInteractionRows,
  sanitizeTaskReturn,
  taskFieldValue,
  taskFieldsOf,
  taskOutputValues,
  taskRowsColumns,
  taskRowsInput,
  type TaskField,
  type TaskNode,
} from '@morfira/builder-shared';
import type { WorkflowAssignTo } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { canActOnStep, type ActingUser } from './assignment.js';
import { laufDateienBekannt } from './lauf-dateien.js';

/**
 * A task is a waiting `user_interaction` node, seen through its contract. This service is the
 * **one** place where run data goes to a page: the task's route, the
 * `workflow-task` data source and the file retrieval read here. Only the contract's fields are
 * delivered — never the whole run (ADR 0175/0185).
 */

/** The part of the node that the task reads. */
export interface TaskNodeConfig extends TaskNode {
  type: string;
  id?: string;
  message?: string;
  assignTo?: WorkflowAssignTo;
  outputKey?: string;
  requireComment?: 'never' | 'reject' | 'always';
  notStarter?: boolean;
  dueHours?: number;
}

/** Who has taken over a group task (ADR 0417) — held in the waiting state. */
export interface TaskClaim {
  by: string;
  at: string;
}

interface Draft {
  values?: Record<string, unknown>;
  rows?: Array<Record<string, unknown>>;
  savedBy?: string;
  savedAt?: string;
}

export interface WaitingTask {
  runId: number;
  workflowId: number;
  workflowName: string;
  nodeId: string | null;
  node: TaskNodeConfig;
  vars: Record<string, unknown>;
  draft: Draft | null;
  startedBy: string | null;
  claim: TaskClaim | null;
  dueAt: string | null;
  /** The message as the step resolved it when pausing (`${vars.…}` substituted). */
  message?: string | null;
}

/** Loads the waiting task node of a run; `null` if the run does not exist. */
export async function loadWaitingTask(runId: number): Promise<
  | (Omit<WaitingTask, 'node' | 'vars' | 'draft' | 'claim'> & {
      claim: TaskClaim | null;
      status: string;
      node: TaskNodeConfig | null;
      vars: Record<string, unknown> | null;
      draft: Draft | null;
    })
  | null
> {
  const { rows } = await pool.query(
    `SELECT r.status, r.workflow_id, r.resume_state, r.started_by, r.due_at,
            w.name AS workflow_name, COALESCE(r.config, w.config) AS config,
            s.output->>'message' AS waiting_message
       FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
       LEFT JOIN LATERAL (
         SELECT output FROM app.workflow_run_step
          WHERE run_id = r.id AND status = 'waiting'
          ORDER BY step_index DESC LIMIT 1
       ) s ON true
      WHERE r.id = $1`,
    [runId]
  );
  const row = rows[0];
  if (!row) return null;
  const state = (row['resume_state'] ?? null) as {
    pausedNodeId?: string;
    vars?: Record<string, unknown>;
    draft?: Draft;
    claim?: TaskClaim;
  } | null;
  const config = (row['config'] ?? {}) as { nodes?: Array<Record<string, unknown>> };
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const nodeId = state?.pausedNodeId ?? null;
  const raw = nodeId ? nodes.find((n) => String(n['id']) === nodeId) : undefined;
  return {
    runId,
    status: row['status'] as string,
    workflowId: row['workflow_id'] as number,
    workflowName: row['workflow_name'] as string,
    startedBy: (row['started_by'] as string | null) ?? null,
    nodeId,
    node: raw ? (raw as unknown as TaskNodeConfig) : null,
    vars: state?.vars ?? null,
    draft: state?.draft ?? null,
    claim: state?.claim ?? null,
    dueAt: row['due_at'] ? new Date(row['due_at'] as Date).toISOString() : null,
    message: (row['waiting_message'] as string | null | undefined) ?? null,
  };
}

/** Throws 409 if the run is not waiting at a task; otherwise returns the task. */
export function requireWaitingTask(
  loaded: Awaited<ReturnType<typeof loadWaitingTask>>
): WaitingTask {
  if (!loaded) throw new AppError(404, 'RUN_NOT_FOUND', 'Workflow run not found');
  if (loaded.status !== 'waiting' || !loaded.vars || !loaded.node) {
    throw new AppError(409, 'NOT_WAITING', 'Run is not awaiting a task');
  }
  if (loaded.node.type !== 'user_interaction') {
    throw new AppError(409, 'NOT_WAITING', 'The paused step is not a task');
  }
  return { ...loaded, node: loaded.node, vars: loaded.vars };
}

/**
 * May `user` work on this task? Assignment (with roles), four-eyes rule and — for a group task that
 * has been taken over — only whoever took it over (ADR 0417). An admin may still work on a taken-over
 * task; the four-eyes rule applies to them too.
 */
export function canWorkOnTask(task: WaitingTask, user: ActingUser): boolean {
  if (
    !canActOnStep(task.node.assignTo, user, {
      notStarter: task.node.notStarter,
      startedBy: task.startedBy,
    })
  ) {
    return false;
  }
  return !task.claim || task.claim.by === user.username || user.isAdmin;
}

/** The draft's values — new shape `values`, old shape `rows` (grid without a contract). */
function draftValues(task: WaitingTask): Record<string, unknown> | null {
  const d = task.draft;
  if (!d) return null;
  if (d.values && typeof d.values === 'object') return d.values;
  if (Array.isArray(d.rows)) return { rows: d.rows };
  return null;
}

/** A field as the page receives it: description, resolved columns and current value. */
export interface TaskFieldView extends TaskField {
  value: unknown;
  resolvedColumns?: ReturnType<typeof taskRowsColumns>;
}

/** The page's view of the task: contract fields only, values from draft or run. */
export function taskView(task: WaitingTask, user: ActingUser) {
  const fields = taskFieldsOf(task.node);
  const draft = draftValues(task);
  const views: TaskFieldView[] = fields.map((f) => {
    const fromDraft =
      f.mode !== 'show' && draft && Object.prototype.hasOwnProperty.call(draft, f.key);
    let value = fromDraft ? draft![f.key] : taskFieldValue(f, task.vars);
    const view: TaskFieldView = { ...f, value };
    if (f.type === 'rows') {
      const input = taskRowsInput(f, task.vars);
      if (!fromDraft) value = markInteractionRows(input);
      view.value = value;
      view.resolvedColumns = taskRowsColumns(input, f.columns);
    }
    return view;
  });
  return {
    runId: task.runId,
    workflowName: task.workflowName,
    nodeId: task.nodeId,
    // Resolved as in "My tasks"; the raw node text only for runs without a step row.
    message: task.message ?? task.node.message ?? null,
    contract: hasTaskContract(task.node),
    fields: views,
    hasDraft: !!draft,
    canAct: canWorkOnTask(task, user),
    /** Taken over by (ADR 0417); `null` = free. */
    claimedBy: task.claim?.by ?? null,
    /** May take over: responsible, but not yet taken over by anyone. */
    canClaim:
      !task.claim &&
      canActOnStep(task.node.assignTo, user, {
        notStarter: task.node.notStarter,
        startedBy: task.startedBy,
      }),
    dueAt: task.dueAt,
    /** Reason: never, when returning, or always required (ADR 0416). */
    requireComment: task.node.requireComment ?? 'never',
  };
}

/** All file references the task shows right now (run values and draft). */
export function taskVisibleFiles(task: WaitingTask): Set<string> {
  const view = taskFieldsOf(task.node).map((f) => taskFieldValue(f, task.vars));
  const refs = collectFileRefs(view);
  const draft = draftValues(task);
  if (draft) collectFileRefs(draft, refs);
  return refs;
}

/**
 * Checks the return against the contract. Returns the cleaned values (grid with mark, for the draft)
 * and — when resuming — the output as follow-up steps read it.
 */
export async function checkTaskReturn(
  task: WaitingTask,
  submitted: unknown,
  checkCells: boolean,
  /** `false` when returning: required fields apply only to approval (demo finding EA4). */
  pflichtfelder = true
): Promise<{ values: Record<string, unknown>; output: Record<string, unknown> }> {
  const fields = taskFieldsOf(task.node);
  const angegeben = collectFileRefs(submitted);
  const bekannt = await laufDateienBekannt(task.runId, [...angegeben]);
  const result = sanitizeTaskReturn(fields, task.vars, submitted, {
    checkCells,
    knownFile: (ref) => bekannt.has(ref),
    pflichtfelder,
  });
  if (result.issues.length > 0) {
    throw new AppError(400, 'INTERACTION_INVALID', 'The returned values do not match the task', {
      issues: result.issues,
    });
  }
  return { values: result.values, output: taskOutputValues(fields, result.values) };
}
