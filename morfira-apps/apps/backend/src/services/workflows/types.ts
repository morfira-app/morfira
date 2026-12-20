import type { ContextTree } from '@morfira/types';
import type { WorkflowStep, WorkflowStepType } from '@morfira/zod-schemas';

/** An event a workflow `emit_event` step asks to emit onto the server workflow bus after the run.
 *  With `broadcast`, it is additionally delivered via SSE to connected users with access to
 *  `targetAppId` (required for broadcast — workflows are cross-app; ADR 0057). */
export interface WorkflowEmittedEvent {
  name: string;
  payload: Record<string, unknown>;
  broadcast?: boolean;
  targetAppId?: number;
}

/** Everything a workflow step handler may read/use. Unlike action steps there is no shared DB tx. */
export interface WorkflowStepContext {
  /** Token tree; `context.vars` is the same object as `vars`. */
  context: ContextTree;
  /** Run-local variables (`${vars.KEY}`), seeded from the trigger and prior steps. */
  vars: Record<string, unknown>;
  /** Who/what started the run (username or `system:<trigger>`). */
  username: string;
  /** The currently running workflow's id (used by `invoke_workflow` for the cycle guard). */
  workflowId: number;
  /**
   * The id of **this run**. A step that sets a wait point must be able to record
   * which run is waiting for the answer — the solver job hangs on it (ADR 0151).
   */
  runId: number;
  /** Workflow ids already on the `invoke_workflow` chain — re-entering one aborts (cycle guard). */
  callStack: number[];
  /** Aborts on workflow timeout — `delay`/`invoke_action` honour it between/around work. */
  signal: AbortSignal;
  /** Collector for `emit_event` steps, flushed onto the workflow bus after the run. */
  events: WorkflowEmittedEvent[];
}

export interface WorkflowStepResult {
  output?: unknown;
  /** Which outgoing edge handle to follow (`true`/`false` for condition/ai_condition). */
  branch?: string;
  /** `approval` (R12): suspend the run here until a human decision resumes it. */
  pause?: boolean;
}

export type WorkflowStepHandler<S extends WorkflowStep = WorkflowStep> = (
  step: S,
  ctx: WorkflowStepContext
) => Promise<WorkflowStepResult>;

export type { WorkflowStepType };
