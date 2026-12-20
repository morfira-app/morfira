import type { SolverEngine } from '@morfira/zod-schemas';

import type { SolverInstance } from './compile.js';

/**
 * The engine registry (seam, ADR 0148) — analogous to the element, action step and
 * workflow step registries.
 *
 * **A new engine is a registry entry, not an intervention in the core.** The run (`run.ts`)
 * dispatches exclusively through here and knows no engine name; the union in
 * `@morfira/zod-schemas` is the single truth about the set of methods (like
 * `recordFieldTypes` for the field types, rule 15j).
 *
 * The reason is not symmetry but foreseeability: the engines of the second stage (`milp`,
 * `cp_sat`) run as a job in a service of their own and will behave completely differently
 * from the four here. A `switch` in the core would at the latest then have two worlds in one function.
 */

/** What an engine is told about its run. */
export interface SolverRunOptions {
  /** Hard time limit; the engine checks it itself and returns the best known solution. */
  timeBudgetMs: number;
  /** Fixed start value for everything random — without it "repeatable" would not be true. */
  seed: number;
  /**
   * Assignment from which to search (`warmstart`, ADR 0154). Methods that have no use for it
   * — the exact ones — may ignore it; they find the optimum anyway.
   */
  start?: number[] | undefined;
}

/**
 * Result of an engine — deliberately raw: assignment plus score. The translation into rows,
 * metrics and explanation is done by `run.ts` **once** for all engines, so that the output does not
 * look different per method.
 */
export interface SolverEngineResult {
  /** Assignment per variable, in the order of `instance.vars`. */
  assignment: number[];
  /**
   * `optimal` = provably best possible · `feasible` = feasible, without proof · `infeasible` = there
   * is no feasible assignment · `timeout` = budget exhausted, `assignment` is the best
   * that was found.
   */
  status: 'optimal' | 'feasible' | 'infeasible' | 'timeout';
  /** Why an engine was not applicable — for the speaking error instead of "does not work". */
  note?: string;
  /** Groups that had to stay violated (only with `infeasible`). */
  violated?: Array<{ constraint: string; group: string }>;
}

export interface SolverEngineHandler {
  /**
   * Checks whether the engine is **applicable** to this instance. `assignment` and `min_cost_flow`
   * are exact, but only for their pattern; they say no here instead of delivering a wrong
   * result. The text explains to the builder what is missing.
   */
  applicable(instance: SolverInstance): { ok: true } | { ok: false; reason: string };
  /**
   * May be asynchronous — and **must** be if the method computes up to a time budget
   * (ADR 0176): it runs in the main process and releases the event loop in between, otherwise the
   * server would stand still for all users for the duration of the budget.
   */
  solve(
    instance: SolverInstance,
    options: SolverRunOptions
  ): SolverEngineResult | Promise<SolverEngineResult>;
}

const engines = new Map<SolverEngine, SolverEngineHandler>();

export function registerSolverEngine(engine: SolverEngine, handler: SolverEngineHandler): void {
  engines.set(engine, handler);
}

export function getSolverEngine(engine: SolverEngine): SolverEngineHandler | undefined {
  return engines.get(engine);
}

/** For guards and diagnosis: which engines are actually registered. */
export function registeredSolverEngines(): SolverEngine[] {
  return [...engines.keys()];
}
