import {
  engineNeedsJob,
  IN_PROCESS_SOLVER_MAX_BUDGET_MS,
  type SolverEngine,
} from '@morfira/zod-schemas';

import { AppError } from '../../middleware/error-handler.js';
import type { Queryable } from '../pluggable-steps.js';
import {
  compileModel,
  SolverValueError,
  type SolverInstance,
  type SolverValueIssue,
} from './compile.js';
import './engines/index.js';
import { getSolverEngine, registeredSolverEngines } from './registry.js';
import { hintsFromRelaxed, relaxInstance, type RelaxationHint } from './relax.js';
import { applyInheritance, type InheritMode, type PriorResult } from './chain.js';
import { createSolverJob, finishSolverJob, markSolverJobRunning } from './jobs.js';
import {
  dispatchToSolverService,
  solverCallbackBase,
  type SolverWireInstance,
} from './service-client.js';
import { EPS, groupSum, objectiveValue, violations } from './engines/shared.js';

/**
 * The run (ADR 0148): from the stored model to the result.
 *
 * This file is the **only** place where an engine assignment becomes an answer.
 * Four methods with four output shapes would be four ways of saying the same thing — and an
 * engine change would break every downstream transformation. Hence: rows, metrics, explanation,
 * the same for all.
 *
 * **The result is rows, not a solver object.** The whole suite computes with rows; only this way
 * do `transform`, `aggregate`, `upsert_record` and the table element connect without an
 * intermediate step.
 */

export interface SolverResultRow {
  [field: string]: unknown;
}

export interface SolverMetrics {
  /**
   * `invalid_values` is not a computation result but the outcome "the values do not fit the
   * model" — it exists so that a flow can **handle** it instead of breaking on the error.
   * That is exactly what the correction loop needs: a language model delivers values, the step says what
   * is missing, a second attempt corrects it.
   */
  status: 'optimal' | 'feasible' | 'infeasible' | 'timeout' | 'invalid_values';
  objective: number;
  engine: SolverEngine;
  seed: number;
  durationMs: number;
  modelHash: string;
  /** Number of spanned variables — the honest size indication of the run. */
  variables: number;
}

export interface SolverExplanation {
  /**
   * Only if infeasible **and** an explanation was requested: which condition would have to give
   * by how much for it to work out. "There is no solution" thereby becomes "M2 would need six hours
   * more" (ADR 0153).
   */
  relaxation?: RelaxationHint[];
  /** Fully used upper bounds: "here is the bottleneck". */
  bottlenecks: Array<{ constraint: string; group: string; used: number; limit: number }>;
  /** Violated groups (only if infeasible) — "here it pinches". */
  violated: Array<{ constraint: string; group: string }>;
}

export interface SolverResult {
  rows: SolverResultRow[];
  metrics: SolverMetrics;
  explanation: SolverExplanation;
  /**
   * Only with `status: 'invalid_values'`: what is wrong with the values, with location. The text
   * is deliberately so short that it fits as a whole into a follow-up prompt.
   */
  issues?: SolverValueIssue[];
  /**
   * The raw assignment per variable — **not** for display, but for chains (ADR 0154):
   * a following stage can warm-start from it, fix it, or set the objective value as a bound. From
   * the `rows` it could only be laboriously and error-pronely recomputed.
   */
  assignment?: number[];
  /** Objective coefficients of this run — a following stage needs them for `lexicographic`. */
  objectiveCosts?: number[];
  /** Objective direction of this run. */
  objectiveDirection?: 'max' | 'min';
  /** What was taken over from a previous stage — so that the log shows what this builds on. */
  inherited?: { mode: string; bound?: number; fixed?: number };
}

export interface SolverRunInput {
  structure: Parameters<typeof compileModel>[0];
  values: Record<string, unknown>;
  engine: SolverEngine;
  seed: number;
  timeBudgetMs: number;
  modelHash: string;
  /**
   * `false`: a value error is **reported** as a result with `status: 'invalid_values'` instead of
   * being thrown — the basis of the correction loop.
   */
  failOnInvalidValues?: boolean;
  /** `true`: on infeasibility it is additionally computed what would have to give (ADR 0153). */
  explainInfeasible?: boolean;
  /** What is to be taken over from a previous stage (ADR 0154). */
  inherit?: { prior: PriorResult; mode: InheritMode; tolerance?: number } | undefined;
}

/**
 * Builds the result rows: one row per assigned variable with the fields of **all** its
 * index rows plus the value.
 *
 * Column names of the index sets are prefixed with their set name (`orders_id`) when
 * they collide — two sets with a column `id` are the normal case, and a silently
 * overwritten column would be a data error that nobody notices.
 */
function buildRows(instance: SolverInstance, assignment: number[]): SolverResultRow[] {
  const rows: SolverResultRow[] = [];

  for (const [i, variable] of instance.vars.entries()) {
    const value = assignment[i] ?? 0;
    if (Math.abs(value) <= EPS) continue;

    const over = instance.families[variable.family]?.over ?? [];
    const row: SolverResultRow = {};

    // Determine colliding column names first, so that the naming is stable.
    const gesehen = new Map<string, number>();
    for (const [pos, setKey] of over.entries()) {
      const quelle = instance.sets[setKey]?.[variable.index[pos] ?? 0] ?? {};
      for (const field of Object.keys(quelle)) {
        gesehen.set(field, (gesehen.get(field) ?? 0) + 1);
      }
    }

    for (const [pos, setKey] of over.entries()) {
      const quelle = instance.sets[setKey]?.[variable.index[pos] ?? 0] ?? {};
      for (const [field, cell] of Object.entries(quelle)) {
        row[(gesehen.get(field) ?? 0) > 1 ? `${setKey}_${field}` : field] = cell;
      }
    }

    row['variable'] = variable.family;
    row['value'] = value;
    rows.push(row);
  }

  return rows;
}

/** Fully used upper bounds — for LP-like models half the answer to "why not more?". */
function buildExplanation(instance: SolverInstance, assignment: number[]): SolverExplanation {
  const bottlenecks: SolverExplanation['bottlenecks'] = [];
  for (const c of instance.constraints) {
    for (const g of c.groups) {
      if (g.op !== 'le' || g.rhs <= EPS) continue;
      const used = groupSum(g, assignment);
      if (used >= g.rhs - EPS) {
        bottlenecks.push({ constraint: c.name, group: g.label, used, limit: g.rhs });
      }
    }
  }
  return { bottlenecks, violated: violations(instance, assignment) };
}

/**
 * Executes a run.
 *
 * Throws `AppError` with a speaking reason if the engine is unavailable or not applicable
 * — both are build errors, not data errors, and both should lead the builder to the right choice
 * instead of saying "does not work".
 *
 * **Asynchronous, because the run computes in the main process** (ADR 0176): a method with a time budget
 * (`local_search`) releases the event loop in between, and its budget is capped at
 * `IN_PROCESS_SOLVER_MAX_BUDGET_MS`. Before, it ran synchronously up to the budget — up to an
 * hour during which the server stood still for **all** users.
 */
export async function runSolver(input: SolverRunInput): Promise<SolverResult> {
  const start = Date.now();
  const budget = inProcessBudget(input.timeBudgetMs);

  let instance: SolverInstance;
  try {
    instance = compileModel(input.structure, input.values);
  } catch (err) {
    if (err instanceof SolverValueError) {
      if (input.failOnInvalidValues === false) {
        return {
          rows: [],
          metrics: {
            status: 'invalid_values',
            objective: 0,
            engine: input.engine,
            seed: input.seed,
            durationMs: Date.now() - start,
            modelHash: input.modelHash,
            variables: 0,
          },
          explanation: { bottlenecks: [], violated: [] },
          issues: err.issues,
        };
      }
      throw new AppError(400, 'VALIDATION_ERROR', 'solver values are invalid', {
        issues: err.issues,
      });
    }
    throw err;
  }

  const handler = getSolverEngine(input.engine);
  if (!handler) {
    // The union names the plan, the registry the state. Whoever chooses a planned engine gets
    // told the difference — including what is available today.
    const verfuegbar = registeredSolverEngines().join(', ');
    const grund = engineNeedsJob(input.engine)
      ? `engine '${input.engine}' runs as a job in the solver service, which is not available yet`
      : `engine '${input.engine}' is not available yet`;
    throw new AppError(400, 'VALIDATION_ERROR', `${grund}; available engines: ${verfuegbar}`);
  }

  const anwendbar = handler.applicable(instance);
  if (!anwendbar.ok) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `engine '${input.engine}' does not fit this model: ${anwendbar.reason}`
    );
  }

  // Inheritance **before** the run: it changes the instance (bound, pinned variables)
  // or passes a starting point along. After that the engine computes as always — it needs to know
  // nothing about chains.
  let laufInstanz = instance;
  let startpunkt: number[] | undefined;
  let inherited: SolverResult['inherited'];
  if (input.inherit) {
    const ergebnis = applyInheritance(
      instance,
      input.inherit.prior,
      input.inherit.mode,
      input.inherit.tolerance
    );
    laufInstanz = ergebnis.instance;
    startpunkt = ergebnis.start;
    inherited = ergebnis.applied;
  }

  const result = await handler.solve(laufInstanz, {
    timeBudgetMs: budget,
    seed: input.seed,
    ...(startpunkt !== undefined ? { start: startpunkt } : {}),
  });

  const explanation = buildExplanation(laufInstanz, result.assignment);

  /**
   * The explanation runs **always in the process**, even if the main run was in the service — and always
   * with `local_search`, not with the chosen engine.
   *
   * Both on purpose: a second job including a second wait point would be disproportionate for the question "what
   * is missing roughly?", and the exact methods are not applicable at all on the transformed instance
   * (`assignment` fails on the slack variables). The result is thus an
   * **approximation** — it names the pinching condition reliably, the amount is a good
   * estimate, not a proven lower bound.
   */
  let relaxation: RelaxationHint[] | undefined;
  if (result.status === 'infeasible' && input.explainInfeasible) {
    const relaxed = relaxInstance(laufInstanz);
    const erklaerer = getSolverEngine('local_search');
    if (erklaerer) {
      const zweiter = await erklaerer.solve(relaxed.instance, {
        timeBudgetMs: Math.min(budget, 5_000),
        seed: input.seed,
      });
      const hinweise = hintsFromRelaxed(relaxed, zweiter.assignment);
      if (hinweise.length > 0) relaxation = hinweise;
    }
  }

  return {
    rows: result.status === 'infeasible' ? [] : buildRows(laufInstanz, result.assignment),
    // The assignment travels along — only this way can a following stage build on it (ADR 0154).
    assignment: result.assignment.slice(0, instance.vars.length),
    objectiveCosts: instance.vars.map((v) => v.cost),
    objectiveDirection: instance.direction,
    ...(inherited !== undefined ? { inherited } : {}),
    metrics: {
      status: result.status,
      // The objective value counts against the **original** objective, not against an inherited bound.
      objective: objectiveValue(instance, result.assignment),
      engine: input.engine,
      seed: input.seed,
      durationMs: Date.now() - start,
      modelHash: input.modelHash,
      variables: instance.vars.length,
    },
    explanation: {
      bottlenecks: explanation.bottlenecks,
      // The engine knows its own violations more precisely (it knows why it gave up);
      // otherwise the independent recomputation applies.
      violated: result.violated ?? explanation.violated,
      ...(relaxation !== undefined ? { relaxation } : {}),
    },
  };
}

/**
 * The budget that is computed with in the process (ADR 0176): the requested one, but at most
 * `IN_PROCESS_SOLVER_MAX_BUDGET_MS`. Capped instead of rejected — a model with a large budget is built correctly for
 * the solver service and should still run in the process, just not arbitrarily long.
 * `local_search` then honestly reports `timeout` with the best known solution.
 */
export function inProcessBudget(requestedMs: number): number {
  return Math.min(requestedMs, IN_PROCESS_SOLVER_MAX_BUDGET_MS);
}

/** For the step: load the model and let it run. Separate, so that `runSolver` stays pure. */
export async function runStoredSolverModel(
  client: Queryable,
  appId: number,
  modelName: string,
  values: Record<string, unknown>,
  overrides: {
    engine?: SolverEngine;
    seed?: number;
    timeBudgetMs?: number;
    failOnInvalidValues?: boolean;
    explainInfeasible?: boolean;
    inherit?: SolverRunInput['inherit'];
  }
): Promise<SolverResult> {
  const plan = await planSolverRun(client, appId, modelName, overrides);
  return runSolver({
    structure: plan.model.structure,
    values,
    engine: plan.engine,
    seed: plan.seed,
    timeBudgetMs: plan.timeBudgetMs,
    modelHash: plan.model.structure_hash,
    ...(overrides.failOnInvalidValues !== undefined
      ? { failOnInvalidValues: overrides.failOnInvalidValues }
      : {}),
    ...(overrides.explainInfeasible !== undefined
      ? { explainInfeasible: overrides.explainInfeasible }
      : {}),
    ...(overrides.inherit !== undefined ? { inherit: overrides.inherit } : {}),
  });
}

/**
 * Places a job with the solver service and lets the run wait (ADR 0151).
 *
 * Order with care: first create the job (the token is created), then trigger. If
 * triggering fails, the job is closed as `failed` and the error thrown — the step
 * must **not** then go into the waiting state. A run that waits for an answer that never
 * comes is worse than an error.
 */
export async function startSolverJob(opts: {
  appId: number;
  modelName: string;
  values: Record<string, unknown>;
  runId: number;
  resultKey: string;
  plan: SolverPlan;
}): Promise<{ jobId: number }> {
  const { model, engine, seed, timeBudgetMs } = opts.plan;

  // Compiled **here**, not in the service: the model language has exactly one interpretation
  // (`compile.ts`). Incidentally a value error is noticed immediately, instead of after half an
  // hour of computing time on a model whose capacity column is missing.
  const instance = compileModel(model.structure, opts.values);
  const wire = toWireInstance(instance);

  const { job, token } = await createSolverJob({
    appId: opts.appId,
    modelName: opts.modelName,
    structureHash: model.structure_hash,
    engine,
    seed,
    timeBudgetMs,
    runId: opts.runId,
    resultKey: opts.resultKey,
    values: opts.values,
  });

  try {
    await dispatchToSolverService({
      jobId: job.id,
      token,
      callbackUrl: `${await solverCallbackBase()}/api/solver/jobs/${job.id}/result`,
      instance: wire,
      engine,
      seed,
      timeBudgetMs,
    });
  } catch (err) {
    await finishSolverJob(job.id, 'failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  await markSolverJobRunning(job.id);
  return { jobId: job.id };
}

/** What a run needs once the model has been loaded. */
export interface SolverPlan {
  model: {
    structure: SolverRunInput['structure'];
    structure_hash: string;
  };
  engine: SolverEngine;
  seed: number;
  timeBudgetMs: number;
  /** `true` if this run needs the solver service and the flow has to wait. */
  needsJob: boolean;
}

/**
 * Loads the model **once** and decides where the run goes.
 *
 * Before, loading and deciding were in two places: `runStoredSolverModel` for the process,
 * `startSolverJob` for the service. Both read the same model, and the caller had to know the
 * engine **before** having loaded it — an order that cannot be resolved
 * without reading twice. Now there is one load and one decision.
 */
export async function planSolverRun(
  client: Queryable,
  appId: number,
  modelName: string,
  overrides: { engine?: SolverEngine; seed?: number; timeBudgetMs?: number }
): Promise<SolverPlan> {
  const res = await client.query<{
    structure: SolverRunInput['structure'];
    structure_hash: string;
    engine_default: SolverEngine;
    time_budget_ms: number;
    seed: number;
    is_active: boolean;
  }>(
    `SELECT structure, structure_hash, engine_default, time_budget_ms, seed, is_active
       FROM app.application_solver_model
      WHERE app_id = $1 AND name = $2`,
    [appId, modelName]
  );
  const model = res.rows[0];
  if (!model) {
    throw new AppError(404, 'NOT_FOUND', `solver model '${modelName}' not found in this app`);
  }
  if (!model.is_active) {
    throw new AppError(400, 'VALIDATION_ERROR', `solver model '${modelName}' is inactive`);
  }

  const engine = overrides.engine ?? model.engine_default;
  return {
    model: { structure: model.structure, structure_hash: model.structure_hash },
    engine,
    seed: overrides.seed ?? model.seed,
    timeBudgetMs: overrides.timeBudgetMs ?? model.time_budget_ms,
    needsJob: engineNeedsJob(engine),
  };
}

/** Computes in the process — for the engines that can do that. */
export async function runFromPlan(
  plan: SolverPlan,
  values: Record<string, unknown>,
  opts: {
    failOnInvalidValues?: boolean;
    explainInfeasible?: boolean;
    inherit?: SolverRunInput['inherit'];
  } = {}
): Promise<SolverResult> {
  return runSolver({
    structure: plan.model.structure,
    values,
    engine: plan.engine,
    seed: plan.seed,
    timeBudgetMs: plan.timeBudgetMs,
    modelHash: plan.model.structure_hash,
    ...(opts.failOnInvalidValues !== undefined
      ? { failOnInvalidValues: opts.failOnInvalidValues }
      : {}),
    ...(opts.explainInfeasible !== undefined ? { explainInfeasible: opts.explainInfeasible } : {}),
  });
}

/**
 * The instance for the wire: only numbers.
 *
 * The index sets (`sets`) and the families stay **here** — the service does not need them, and
 * they are the largest part of the data. It gets variables, groups and costs; the translation back
 * into rows is done by `buildRows` with the same instance that was compiled here.
 */
export function toWireInstance(instance: SolverInstance): SolverWireInstance {
  return {
    direction: instance.direction,
    vars: instance.vars.map((v) => ({ kind: v.kind, min: v.min, max: v.max, cost: v.cost })),
    constraints: instance.constraints.map((c) => ({
      name: c.name,
      groups: c.groups.map((g) => ({ entries: g.entries, op: g.op, rhs: g.rhs })),
    })),
  };
}

/**
 * Builds a complete result again from the service's assignment (ADR 0151).
 *
 * The service knows only numbers. Rows, metrics and explanation are created **here** — with the same
 * compilation and the same functions as in the synchronous run. Thus a result from the
 * service looks exactly like one from the process; an engine change breaks no downstream
 * transformation.
 *
 * If the model hash has meanwhile changed, it is computed anyway — but the **stored** hash
 * travels into the result: it proves which version produced the run, not which one currently applies.
 */
export async function resultFromAssignment(
  client: Queryable,
  job: {
    app_id: number;
    model_name: string;
    structure_hash?: string | undefined;
    values?: Record<string, unknown> | null | undefined;
    engine: string;
    seed: number;
  },
  assignment: number[],
  status: SolverMetrics['status'],
  durationMs: number
): Promise<SolverResult> {
  const res = await client.query<{ structure: SolverRunInput['structure'] }>(
    'SELECT structure FROM app.application_solver_model WHERE app_id = $1 AND name = $2',
    [job.app_id, job.model_name]
  );
  const structure = res.rows[0]?.structure;
  if (!structure) {
    throw new AppError(404, 'NOT_FOUND', `solver model '${job.model_name}' not found`);
  }

  const instance = compileModel(structure, job.values ?? {});
  const explanation = buildExplanation(instance, assignment);

  /**
   * **The best known solution is taken over — if there is one** (E7).
   *
   * A solver that runs out of time reports `timeout` and hands over what it has. That can be a
   * good, feasible allocation — then it is a result, and discarding it would be
   * a waste. But it can also be an assignment that does not yet satisfy a single condition:
   * then "best known solution" is a misleading word for "none".
   *
   * Hence it is recomputed — with the same feasibility definition as everywhere. If the
   * assignment is infeasible, the result is `infeasible`, and the violated groups are listed with it.
   * The service must not have the last word on its own status.
   */
  const echterStatus: SolverMetrics['status'] =
    status !== 'infeasible' && explanation.violated.length > 0 ? 'infeasible' : status;

  return {
    rows: echterStatus === 'infeasible' ? [] : buildRows(instance, assignment),
    metrics: {
      status: echterStatus,
      objective: objectiveValue(instance, assignment),
      engine: job.engine as SolverEngine,
      seed: job.seed,
      durationMs,
      modelHash: job.structure_hash ?? '',
      variables: instance.vars.length,
    },
    explanation,
  };
}
