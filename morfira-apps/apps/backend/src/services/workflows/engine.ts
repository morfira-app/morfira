import { resolveTokens } from '@morfira/token-resolver';
import { schrittFehlerInfo, type SchrittFehlerInfo } from '../schritt-fehler.js';
import { betreiber } from '../instance-settings.js';
import { normalizeWorkflowConfig } from '@morfira/zod-schemas';
import type { WorkflowConfig, WorkflowStep } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { buildSystemContextTree } from '../context.js';
import { walkGraph, resumeGraph, type WalkState } from '../graph-run.js';
import { getWorkflowStepHandler } from './registry.js';
import './steps.js'; // registers the core workflow step handlers as a side effect
import { emitWorkflowEvent } from './event-bus.js';
import { broadcastAppEvent } from '../events/app-event-broadcast.js';
import { currentRequestId, imFadenDesLaufs, neueLaufKennung } from '../request-context.js';
import { aktuellerNachweis, runWithCostBearer } from '../ai/cost-bearer.js';
import { runInWorkflowLauf } from '../records/daten-lauf.js';
import {
  variablenAbbild,
  variablenStand,
  variablenUnterschied,
  type VariablenUnterschied,
} from './lauf-gedaechtnis.js';
import { type WorkflowInteractionDraft } from './interaction.js';
import { applyResumeOutput } from './resume-output.js';
import { dateienAuslagern, dateienEinlesen } from './lauf-dateien.js';
import { aufgabeMelden } from './aufgaben-meldung.js';
import { logger } from '../../logger.js';
import { PROZESS_KENNUNG } from '../prozess.js';
import {
  ausgaengeVon,
  bruchMeldung,
  wartendeLaeufeBeenden,
  wartepunktBruch,
} from './wartepunkte.js';
import type { WorkflowEmittedEvent, WorkflowStepContext } from './types.js';

const DEFAULT_TIMEOUT_MS = 300_000; // 5 min
const DEFAULT_RETRY_MAX = 3;

export interface StartWorkflowOptions {
  startedBy: string;
  /**
   * Who is responsible for the run (ADR 0420). Not given: the person responsible for the call tree (a
   * human who starts; the run that calls a sub-workflow). `null`: explicitly nobody — an event or
   * schedule start does not inherit the human whose action triggered the event.
   */
  verantwortlich?: string | null;
  /**
   * A start without a human (event, schedule): responsible is whoever last saved or activated the
   * workflow, otherwise the operator of the instance (ADR 0420, E8). `verantwortlich` takes
   * precedence.
   */
  verantwortlichAusWorkflow?: boolean;
  /** For an event start: who is behind the trigger — does not take responsibility for the run (E8 c). */
  ausgeloestDurch?: string | null;
  /**
   * When started by `action:completed`/`action:failed`/`webhook:received`: the action whose run
   * triggered the event (ADR 0448) — so that Oversight also shows the origin of an agent-built action
   * on the calls of the follow-up workflow.
   */
  ausloesendeAktion?: number | null;
  /** Record the run is bound to (ADR 0417). */
  subject?: { appId: number; collection: string; recordKey: string };
  initialVars?: Record<string, unknown>;
  /** Workflow ids already on the `invoke_workflow` chain — threaded through for the cycle guard. */
  callStack?: number[];
}

/**
 * Who is responsible for a workflow that starts without a human: whoever last saved or activated it
 * (`workflow.verantwortlich`), otherwise the operator of the instance (ADR 0420, E8).
 */
export async function verantwortlichDesWorkflows(workflowId: number): Promise<string | null> {
  const res = await pool.query<{ verantwortlich: string | null }>(
    'SELECT verantwortlich FROM app.workflow WHERE id = $1',
    [workflowId]
  );
  return res.rows[0]?.verantwortlich?.trim() || (await betreiber());
}

export interface WorkflowRunResult {
  runId: number;
  status: 'success' | 'error' | 'aborted' | 'waiting';
  vars: Record<string, unknown>;
  error?: string;
  /** Structured parts of the error (ADR 0440) — run routes for users leave out the remote end's message. */
  errorInfo?: SchrittFehlerInfo;
}

/** Persisted resume checkpoint (R12): the traversal state plus the run's vars and paused node type. */
interface ResumeState extends WalkState {
  pausedNodeType: string;
  vars: Record<string, unknown>;
  /** `user_interaction`: in-progress edits saved via "Zwischenspeichern" (no resume yet). */
  draft?: WorkflowInteractionDraft;
  /** Exits of the wait point with a target at the time of pausing — resuming is measured against them (ADR 0309). */
  pausedExits?: string[];
}

/**
 * Starts and runs a workflow: steps execute sequentially, each `invoke_action` in its own
 * transaction (workflows are long-running orchestrations, not atomic). Run/step bookkeeping is
 * persisted; `emit_event` outputs are flushed onto the workflow bus after a successful run
 * (explicit chaining). Step failures resolve to `status: 'error'` (no throw); only "not found" /
 * invalid config throw an `AppError`.
 */
export async function startWorkflow(
  workflowId: number,
  opts: StartWorkflowOptions
): Promise<WorkflowRunResult> {
  const wfRes = await pool.query<{ config: unknown }>(
    'SELECT config FROM app.workflow WHERE id = $1 AND is_active = true',
    [workflowId]
  );
  const wf = wfRes.rows[0];
  if (!wf) throw new AppError(404, 'WORKFLOW_NOT_FOUND', `Workflow ${workflowId} not found`);

  const config = normalizeWorkflowConfig(wf.config);
  // Recorded at start (ADR 0420) and read from the run for resuming and for steps.
  const verantwortlich =
    opts.verantwortlich !== undefined
      ? opts.verantwortlich
      : opts.verantwortlichAusWorkflow
        ? await verantwortlichDesWorkflows(workflowId)
        : aktuellerNachweis().verantwortlich;

  // The thread (ADR 0144): the identifier of the triggering request — or of the run that calls this one.
  // With neither (schedule, event outside a request) its own: every run has one (ADR 0466).
  const kennung = currentRequestId() ?? neueLaufKennung();
  // Every run records the process that executes it: if that process dies (restart, crash), the
  // recovery in the poll ticker ends the run recognizably instead of leaving it `running` forever
  // (README limitation, fixed 2026-12 — before, only poll runs carried a process).
  const runRes = await pool.query<{ id: number }>(
    `INSERT INTO app.workflow_run (workflow_id, status, started_by, request_id,
                                   subject_app_id, subject_collection, subject_key, verantwortlich,
                                   ausgeloest_durch, ausloesende_aktion, prozess)
     VALUES ($1, 'running', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [
      workflowId,
      opts.startedBy,
      kennung,
      opts.subject?.appId ?? null,
      opts.subject?.collection ?? null,
      opts.subject?.recordKey ?? null,
      verantwortlich,
      opts.ausgeloestDurch ?? null,
      opts.ausloesendeAktion ?? null,
      PROZESS_KENNUNG,
    ]
  );
  const runId = runRes.rows[0]!.id;

  const vars: Record<string, unknown> = { ...(opts.initialVars ?? {}) };
  const context = buildSystemContextTree({ appId: 0, username: opts.startedBy, isAdmin: true });
  context.vars = vars;
  const events: WorkflowEmittedEvent[] = [];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const stepCtx: WorkflowStepContext = {
    context,
    vars,
    username: opts.startedBy,
    workflowId,
    runId,
    callStack: opts.callStack ?? [],
    signal: controller.signal,
    events,
  };

  return executeWalk({
    runId,
    config,
    stepCtx,
    vars,
    events,
    controller,
    timeout,
    startedBy: opts.startedBy,
    verantwortlich,
    kennung,
  });
}

/**
 * A run that has been **created** but not yet started (ADR 0445): status `pending`, the start
 * variables (the item, uncut) in `workflow_run_start` — a table the reader role does not see. The
 * poll trigger creates the runs for new items in the **same transaction** in which it advances its
 * state (`db` is then the client of that transaction) — so no item is lost if the process dies
 * afterwards: a created run is started at the next interval (`starteAngelegtenLauf`).
 */
export async function legeLaufAn(
  db: Pick<typeof pool, 'query'>,
  workflowId: number,
  opts: {
    startedBy: string;
    verantwortlich: string | null;
    startVars: Record<string, unknown>;
  }
): Promise<number> {
  const res = await db.query<{ id: number }>(
    `INSERT INTO app.workflow_run (workflow_id, status, started_by, verantwortlich, request_id)
     VALUES ($1, 'pending', $2, $3, $4) RETURNING id`,
    // The identifier arises with the run (ADR 0466) — the poll in the interval comes from no request.
    [workflowId, opts.startedBy, opts.verantwortlich, currentRequestId() ?? neueLaufKennung()]
  );
  const id = res.rows[0]!.id;
  await db.query('INSERT INTO app.workflow_run_start (run_id, start_vars) VALUES ($1, $2)', [
    id,
    JSON.stringify(opts.startVars),
  ]);
  return id;
}

/**
 * Starts a created run (ADR 0445). It is taken over **atomically** and only while the workflow is
 * switched on (`pending` → `running`, like resuming per ADR 0165): two intervals, two processes or an
 * interval after a restart never start the same run twice. The run carries the process that executes
 * it; the start variables stay until the end of the run (`finishRun` clears them) — if the process
 * dies in the middle, the next interval creates the run anew once (M4). If the workflow is switched
 * off, the run stays created; `null` means: not taken over.
 */
export async function starteAngelegtenLauf(runId: number): Promise<WorkflowRunResult | null> {
  const claimed = await pool.query<{
    workflow_id: number;
    started_by: string;
    verantwortlich: string | null;
    start_vars: Record<string, unknown> | null;
    config: unknown;
    request_id: string | null;
  }>(
    `WITH alt AS (
       SELECT r.id, s.start_vars, w.config
         FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
         LEFT JOIN app.workflow_run_start s ON s.run_id = r.id
        WHERE r.id = $1 AND r.status = 'pending' AND w.is_active = true
        FOR UPDATE OF r)
     UPDATE app.workflow_run r
        SET status = 'running', started_at = NOW(), prozess = $2,
            request_id = COALESCE(r.request_id, $3)
       FROM alt WHERE r.id = alt.id
     RETURNING r.workflow_id, r.started_by, r.verantwortlich, alt.start_vars, alt.config,
               r.request_id`,
    // A run created before ADR 0466 gets its identifier at start.
    [runId, PROZESS_KENNUNG, neueLaufKennung()]
  );
  const row = claimed.rows[0];
  if (!row) return null;
  const config = normalizeWorkflowConfig(row.config);
  const vars: Record<string, unknown> = { ...(row.start_vars ?? {}) };
  const context = buildSystemContextTree({ appId: 0, username: row.started_by, isAdmin: true });
  context.vars = vars;
  const events: WorkflowEmittedEvent[] = [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  return executeWalk({
    runId,
    config,
    stepCtx: {
      context,
      vars,
      username: row.started_by,
      workflowId: row.workflow_id,
      runId,
      callStack: [],
      signal: controller.signal,
      events,
    },
    vars,
    events,
    controller,
    timeout,
    startedBy: row.started_by,
    verantwortlich: row.verantwortlich,
    eigentum: true,
    kennung: row.request_id,
  });
}

/**
 * Resume a `waiting` run (R12) after a decision. The trigger is a **human** (approval,
 * interaction) **or a service** (the solver reports its result back, ADR 0151) — that is why
 * `username` here is an identifier, not a proof: the caller checks the permission, for
 * a service via the one-off token of the job. Loads the persisted checkpoint, restores the
 * run's vars, and continues the walk onto the handle named by `decision` (`approval`:
 * `approved`/`rejected`; `user_interaction`: `released`/`rejected`). For a `user_interaction` step the
 * optional `output` (the collected/edited rows) is merged into the run's vars before continuing.
 */
export async function resumeWorkflowRun(
  runId: number,
  decision: string,
  username: string,
  output?: Record<string, unknown>,
  /** The human's reason (ADR 0416) — into the log, and into the variables under `commentKey`. */
  comment?: string
): Promise<WorkflowRunResult> {
  const runRes = await pool.query<{
    workflow_id: number;
    status: string;
    resume_state: ResumeState | null;
    started_by: string | null;
    verantwortlich: string | null;
  }>(
    'SELECT workflow_id, status, resume_state, started_by, verantwortlich FROM app.workflow_run WHERE id = $1',
    [runId]
  );
  const run = runRes.rows[0];
  if (!run) throw new AppError(404, 'RUN_NOT_FOUND', `Workflow run ${runId} not found`);
  if (run.status !== 'waiting' || !run.resume_state) {
    throw new AppError(409, 'NOT_WAITING', 'Run is not waiting for a decision');
  }

  const [wfRes, fassungRes] = await Promise.all([
    pool.query<{ config: unknown }>('SELECT config FROM app.workflow WHERE id = $1', [
      run.workflow_id,
    ]),
    // The version with which the run paused (ADR 0418); runs from before have none.
    pool.query<{ fassung: unknown }>(
      'SELECT r.config AS fassung FROM app.workflow_run r WHERE r.id = $1',
      [runId]
    ),
  ]);
  if (!wfRes.rows[0]) throw new AppError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found');
  const fassung = fassungRes.rows[0]?.fassung;
  const config = normalizeWorkflowConfig(fassung ?? wfRes.rows[0].config);

  const resumeState = run.resume_state;

  // Does the current version still carry the wait point (ADR 0309)? Without this check `resumeGraph`
  // found no targets at a removed step, and the run silently ended as `success`. Now it ends as
  // `error` with the reason — visible in monitoring — and whoever decided gets the rejection.
  const bruch = wartepunktBruch(resumeState, config, resumeState.pausedExits, decision);
  if (bruch) {
    const meldung = bruchMeldung(resumeState.pausedNodeId, bruch);
    const beendet = await wartendeLaeufeBeenden(pool, [{ runId, meldung }], 'error');
    if (beendet.length === 0) {
      throw new AppError(409, 'NOT_WAITING', 'Run is not waiting for a decision');
    }
    throw new AppError(409, 'WAIT_POINT_GONE', meldung, {
      runId,
      nodeId: resumeState.pausedNodeId,
      ...bruch,
    });
  }

  const vars: Record<string, unknown> = { ...resumeState.vars };
  const context = buildSystemContextTree({ appId: 0, username, isAdmin: true });
  context.vars = vars;

  // user_interaction: merge the collected/edited output rows into the run's vars before continuing.
  // Where a resumed wait point writes its result is known to `applyResumeOutput` —
  // the engine stays free of a type branch (dispatch invariant, engine-dispatch.test.ts).
  const pausedNode = config.nodes.find((n) => n.id === resumeState.pausedNodeId);
  const vorEntscheidung = variablenStand(vars);
  if (pausedNode) applyResumeOutput(vars, pausedNode, output);
  const commentKey = (pausedNode as Record<string, unknown> | undefined)?.['commentKey'];
  if (comment && typeof commentKey === 'string' && commentKey) vars[commentKey] = comment;
  // What the decision changes in the variables (the rows of an interaction, the result of a
  // service) is recorded in the log at the wait point — like for every other step (W2).
  const entscheidungsUnterschied = variablenUnterschied(vorEntscheidung, vars);
  // Files were at the wait point as a reference to the run storage (ADR 0415); the steps after it
  // read them again as an envelope — `send_email`, `save_resource` & co. stay unchanged.
  Object.assign(vars, await dateienEinlesen(runId, vars));

  const events: WorkflowEmittedEvent[] = [];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  const stepCtx: WorkflowStepContext = {
    context,
    vars,
    username,
    workflowId: run.workflow_id,
    runId,
    callStack: [],
    signal: controller.signal,
    events,
  };

  // Take over the run **atomically** (ADR 0165): before, checking ("is it waiting?") and setting lay in
  // two requests. Two simultaneous decisions — a double click, approving and rejecting from
  // two windows — both resumed the run: duplicate mails, duplicate writes. Now
  // exactly one wins; the other gets the same rejection as a run that is no longer waiting.
  const claimed = await pool.query<{ prozess: string | null; request_id: string | null }>(
    "UPDATE app.workflow_run SET status = 'running', resume_state = NULL, due_at = NULL, reminded_at = NULL, prozess = CASE WHEN prozess IS NULL THEN NULL ELSE $2 END, request_id = COALESCE(request_id, $3) WHERE id = $1 AND status = 'waiting' RETURNING prozess, request_id",
    // A run from the poll trigger now belongs to this process (otherwise recovering orphaned runs
    // would consider it dead, ADR 0445 M4); other runs carry no process. The identifier stays
    // that of the run (ADR 0466); a run from before ADR 0466 gets one here — that of the request
    // that resumes it, otherwise its own (deadline, solver).
    [runId, PROZESS_KENNUNG, currentRequestId() ?? neueLaufKennung()]
  );
  if ((claimed.rowCount ?? 0) === 0) {
    clearTimeout(timeout);
    throw new AppError(409, 'NOT_WAITING', 'Run is not waiting for a decision');
  }
  await wartepunktEntschieden(runId, decision, username, entscheidungsUnterschied, comment);
  return executeWalk({
    runId,
    config,
    stepCtx,
    vars,
    events,
    controller,
    timeout,
    resume: { state: resumeState, decision },
    // The run keeps its cost bearer across the wait pause (ADR 0180): whoever approves
    // resumes — it was started, and thus taken responsibility for, by `started_by`.
    startedBy: run.started_by ?? username,
    // Likewise the responsible person (ADR 0420): whoever approves decides the wait point — for the
    // steps after it, whoever is responsible for the run stays. Runs from before: nobody.
    verantwortlich: run.verantwortlich,
    // A run from the poll trigger now belongs to this process (ADR 0445, N2).
    eigentum: typeof claimed.rows?.[0]?.prozess === 'string',
    // The steps after the wait point carry the run's identifier, not that of the decision.
    kennung: claimed.rows?.[0]?.request_id ?? null,
  });
}

/**
 * The step at which the run waited gets its final state (ADR 0309, V3-B4): `success`, the
 * time of the decision as the end, and decision plus decider in the output. Before, it stayed
 * at `waiting` after every approval — a successful run showed a step that
 * apparently still waits, and the decision was only in the audit log. What is meant is the most
 * recent waiting step: it is the wait point of this pause. The approval list keeps reading its message
 * from `output.message` of the waiting step — if the run waits again, that is the new one.
 * Called only after taking over, so only by the decision that won.
 */
async function wartepunktEntschieden(
  runId: number,
  decision: string,
  username: string,
  unterschied: VariablenUnterschied | null,
  comment?: string
): Promise<void> {
  await pool.query(
    `UPDATE app.workflow_run_step
        SET status = 'success', finished_at = NOW(),
            output = CASE WHEN jsonb_typeof(output) = 'object' THEN output ELSE '{}'::jsonb END
                     || jsonb_build_object('decision', $2::text, 'decidedBy', $3::text)
                     || CASE WHEN $5::text IS NULL THEN '{}'::jsonb
                             ELSE jsonb_build_object('comment', $5::text) END,
            vars_diff = $4::jsonb
      WHERE id = (SELECT id FROM app.workflow_run_step
                   WHERE run_id = $1 AND status = 'waiting'
                   ORDER BY step_index DESC LIMIT 1)`,
    [
      runId,
      decision,
      username,
      unterschied === null ? null : JSON.stringify(unterschied),
      comment ?? null,
    ]
  );
}

interface WalkArgs {
  runId: number;
  config: WorkflowConfig;
  stepCtx: WorkflowStepContext;
  vars: Record<string, unknown>;
  events: WorkflowEmittedEvent[];
  controller: AbortController;
  timeout: ReturnType<typeof setTimeout>;
  resume?: { state: ResumeState; decision: string };
  /** Who started the run — its cost bearer (ADR 0180). */
  startedBy: string;
  /** Who is responsible for the run — recorded at start (ADR 0420); `null`: nobody named. */
  verantwortlich: string | null;
  /**
   * The run belongs to a process (poll trigger, ADR 0445): before every step it is checked whether it
   * still belongs to it — if it was declared orphaned (a merely halted process, a second
   * process), it aborts instead of continuing (N2).
   */
  eigentum?: boolean;
  /**
   * The identifier of the run (`workflow_run.request_id`, ADR 0466) — the thread in which its steps
   * run: every AI call, every event, every sub-run carries it, even after a wait pause.
   */
  kennung: string | null;
}

/** Does the run still belong to this process, and is it still running? (N2) */
async function laufGehoertMir(runId: number): Promise<boolean> {
  const r = await pool.query(
    "SELECT 1 FROM app.workflow_run WHERE id = $1 AND status = 'running' AND prozess = $2",
    [runId, PROZESS_KENNUNG]
  );
  return (r.rowCount ?? 0) > 0;
}

/**
 * Every AI call of a workflow step belongs to whoever started the run (`started_by`:
 * a user, `system:cron`, `system:event:<name>`, `workflow:<id>`), and to this workflow
 * (ADR 0180). Set in the one place that start and resume both go through.
 */
function executeWalk(args: WalkArgs): Promise<WorkflowRunResult> {
  // Every record change of this run carries its identifier in the history (W3) — also that of an
  // action it calls. The same one place as the cost bearer — and the thread (ADR 0466).
  return imFadenDesLaufs(args.kennung, () =>
    runInWorkflowLauf(args.runId, () =>
      runWithCostBearer(
        {
          bearer: args.startedBy,
          workflowId: args.stepCtx.workflowId,
          // Set explicitly, never inherited: when resuming, the approver would otherwise appear as the
          // person responsible for the steps after it in the proof (ADR 0420).
          verantwortlich: args.verantwortlich,
          ausfuehrend: 'workflow',
        },
        () => walk(args)
      )
    )
  );
}

/** Shared traversal + bookkeeping for both a fresh start and a resume. */
async function walk(args: WalkArgs): Promise<WorkflowRunResult> {
  const { runId, config, stepCtx, vars, events, controller, timeout, resume } = args;

  const runStep = async (node: { type: string; id?: string }, index: number) => {
    const step = node as unknown as WorkflowStep;
    if (controller.signal.aborted) throw new Error('Workflow timed out');
    if (args.eigentum && !(await laufGehoertMir(runId))) {
      throw new Error('Workflow run was taken over (declared orphaned) — stopped here');
    }
    // node.id is the stable graph-node id (used as the workflow-status matrix column key).
    const stepRunId = await beginRunStep(runId, index, step.type, node.id ?? null);
    // What this step changes in the variables is in its log line (W2) — even if it
    // fails: a step may already have written before the error.
    const vorher = variablenStand(vars);
    const unterschied = () => variablenUnterschied(vorher, vars);
    // The log line for users (ADR 0416): resolved after the step, with its result.
    const anzeige = () =>
      step.logText
        ? resolveTokens(step.logText, stepCtx.context, false, { fehlendesBlattLeer: true })
        : null;
    try {
      const result = await executeWithRetry(step, stepCtx);
      if (result.pause) {
        await finishRunStep(
          stepRunId,
          'waiting',
          result.output ?? null,
          null,
          unterschied(),
          anzeige()
        );
        return { pause: true };
      }
      await finishRunStep(
        stepRunId,
        'success',
        result.output ?? null,
        null,
        unterschied(),
        anzeige()
      );
      return result.branch ? { branch: result.branch } : {};
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Structured parts (ADR 0440): the run routes for users then leave out the remote end's
      // message — the workflow itself runs as admin and stores the full text.
      const info = schrittFehlerInfo(err);
      if (step.onError === 'skip') {
        await finishRunStep(stepRunId, 'skipped', null, message, unterschied(), null, info);
        return {};
      }
      await finishRunStep(stepRunId, 'error', null, message, unterschied(), null, info);
      throw err;
    }
  };

  try {
    const result = resume
      ? await resumeGraph(
          config,
          resume.state,
          resume.decision,
          resume.state.pausedNodeType,
          runStep
        )
      : await walkGraph(config, runStep);

    if (result.paused && result.state) {
      const pausedNode = config.nodes.find((n) => n.id === result.state!.pausedNodeId);
      // Files move to the run storage; the stored state carries only references (ADR 0415).
      const gespeichert = await dateienAuslagern(runId, vars);
      const toStore: ResumeState = {
        ...result.state,
        pausedNodeType: pausedNode?.type ?? 'approval',
        pausedExits: ausgaengeVon(config, result.state.pausedNodeId),
        vars: gespeichert,
      };
      // Deadline of the wait point (ADR 0417) — a field on the node, not a type branch.
      const dueHours = Number((pausedNode as Record<string, unknown> | undefined)?.['dueHours']);
      // The version with which the run works stays with it (ADR 0418): recorded at the first
      // pause, taken when resuming — a rebuild of the workflow no longer affects it.
      // Only while the run is still running and belongs to this process (ADR 0445, N2) — if it was
      // declared orphaned, the abort note stays.
      const pausiert = await pool.query(
        `UPDATE app.workflow_run
            SET status = 'waiting', resume_state = $1, vars = $3, reminded_at = NULL,
                due_at = CASE WHEN $4::float8 > 0 THEN now() + make_interval(secs => $4::float8 * 3600)
                              ELSE NULL END,
                config = COALESCE(config, $5::jsonb)
          WHERE id = $2 AND status = 'running' AND (prozess IS NULL OR prozess = $6)`,
        [
          JSON.stringify(toStore),
          runId,
          JSON.stringify(variablenAbbild(gespeichert)),
          Number.isFinite(dueHours) && dueHours > 0 ? dueHours : 0,
          JSON.stringify(config),
          PROZESS_KENNUNG,
        ]
      );
      // `rowCount` is always a number for UPDATE; only exactly 0 means "withdrawn".
      if (pausiert.rowCount === 0) {
        laufEntzogen(runId, 'waiting');
        return { runId, status: 'aborted', vars, error: 'Workflow run was taken over' };
      }
      // Whoever the task is assigned to gets a notification (ADR 0416). A failed
      // notification does not stop the run — it is in the log, the task in "My tasks".
      if (pausedNode) {
        void aufgabeMelden({
          runId,
          workflowId: stepCtx.workflowId,
          node: pausedNode as unknown as Record<string, unknown>,
          context: stepCtx.context,
        }).catch((err: unknown) =>
          logger.warn({ runId, err: String(err) }, 'Benachrichtigung zur Aufgabe gescheitert')
        );
      }
      return { runId, status: 'waiting', vars };
    }

    await finishRun(runId, 'success', null, vars);
    for (const e of events) {
      emitWorkflowEvent(e.name, e.payload);
      // Broadcast bridges the event to open pages (SSE, access-scoped, ADR 0057). Workflows
      // are cross-app, so the target app must be explicit — without it the bridge is skipped.
      if (e.broadcast) {
        if (e.targetAppId !== undefined) {
          await broadcastAppEvent(e.targetAppId, e.name, e.payload, 'workflow');
        } else {
          console.warn(`emit_event '${e.name}': broadcast requires targetAppId — skipped`);
        }
      }
    }
    return { runId, status: 'success', vars };
  } catch (err) {
    const aborted = controller.signal.aborted;
    const message = aborted
      ? 'Workflow timed out'
      : err instanceof Error
        ? err.message
        : String(err);
    const status = aborted ? 'aborted' : 'error';
    const info = aborted ? undefined : schrittFehlerInfo(err);
    await finishRun(runId, status, message, vars, info);
    return { runId, status, vars, error: message, ...(info ? { errorInfo: info } : {}) };
  } finally {
    clearTimeout(timeout);
  }
}

async function executeWithRetry(step: WorkflowStep, ctx: WorkflowStepContext) {
  const handler = getWorkflowStepHandler(step.type);
  if (!handler)
    throw new AppError(500, 'UNKNOWN_WF_STEP', `No handler for workflow step '${step.type}'`);

  const maxAttempts = step.onError === 'retry' ? (step.retryMax ?? DEFAULT_RETRY_MAX) : 1;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await handler(step, ctx);
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
  throw lastErr;
}

async function beginRunStep(
  runId: number,
  index: number,
  type: string,
  nodeId: string | null
): Promise<number> {
  const res = await pool.query<{ id: number }>(
    "INSERT INTO app.workflow_run_step (run_id, step_index, step_type, node_id, status, started_at) VALUES ($1, $2, $3, $4, 'pending', NOW()) RETURNING id",
    [runId, index, type, nodeId]
  );
  return res.rows[0]!.id;
}

async function finishRunStep(
  id: number,
  status: string,
  output: unknown,
  error: string | null,
  unterschied: VariablenUnterschied | null,
  anzeige: string | null = null,
  errorInfo?: SchrittFehlerInfo
): Promise<void> {
  await pool.query(
    'UPDATE app.workflow_run_step SET status = $1, output = $2, error = $3, vars_diff = $5, anzeige = $6, finished_at = NOW(), error_info = $7 WHERE id = $4',
    [
      status,
      output === null ? null : JSON.stringify(output),
      error,
      id,
      unterschied === null ? null : JSON.stringify(unterschied),
      anzeige,
      errorInfo ? JSON.stringify(errorInfo) : null,
    ]
  );
}

/**
 * Ends the run and records the final state of its variables (W1) — as a snapshot: files without
 * content, long values shortened and marked. Before, the variables were lost at the end.
 */
async function finishRun(
  id: number,
  status: string,
  error: string | null,
  vars: Record<string, unknown>,
  errorInfo?: SchrittFehlerInfo
): Promise<void> {
  // Only a run that is still running and belongs to this process (or to none — runs from other triggers)
  // is ended (ADR 0445, N2): if another process declared it orphaned, the abort note is already
  // there — it stays. The start variables (poll trigger) apply until the end of the
  // run; afterwards the final state is in `vars` and follows the retention of the runs.
  const res = await pool.query(
    "UPDATE app.workflow_run SET status = $1, error = $2, vars = $4, finished_at = NOW(), error_info = $5 WHERE id = $3 AND status = 'running' AND (prozess IS NULL OR prozess = $6)",
    [
      status,
      error,
      id,
      JSON.stringify(variablenAbbild(vars)),
      errorInfo ? JSON.stringify(errorInfo) : null,
      PROZESS_KENNUNG,
    ]
  );
  if (res.rowCount === 0) {
    laufEntzogen(id, status);
    return;
  }
  // The item is processed (or the run failed): it goes with the end of the run. If the process dies
  // right here, it stays until the run's retention — withdrawn from the reader.
  await pool.query('DELETE FROM app.workflow_run_start WHERE run_id = $1', [id]);
}

/** A run that no longer belongs to this process ends here without writing (N2) — only in the log. */
function laufEntzogen(runId: number, wollte: string): void {
  logger.warn(
    { runId, wollte, prozess: PROZESS_KENNUNG },
    'Workflow-Lauf gehört diesem Prozess nicht mehr (für verwaist erklärt) — Endstand nicht geschrieben'
  );
}
