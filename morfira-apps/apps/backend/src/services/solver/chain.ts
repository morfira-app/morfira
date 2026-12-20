import type { SolverInstance } from './compile.js';
import { EPS } from './engines/shared.js';

/**
 * Chains with inherited conditions (ADR 0154).
 *
 * **What is inherited is named — not freely wired.** "Inherited conditions" can mean a lot;
 * as a freely pluggable chain it would be a small programming language inside the step. Three
 * named kinds cover the practical cases, and each says in one sentence what it does:
 *
 *  - **`warmstart`** — the solution of the previous stage is the *starting point*, nothing is fixed. The
 *    cheapest gain: a method that does not start from zero finds better results faster.
 *  - **`lexicographic`** — the objective value of the previous stage becomes the *bound*: "maximize the
 *    contribution margin, then minimize the routes — at no less than 98 % of the contribution margin."
 *    By experience the most common wish, and without this form it can only be rebuilt via a
 *    hand-maintained intermediate result.
 *  - **`fix`** — the solution of the previous stage becomes the *hard condition*. For staged plans: stage 1
 *    lays out the shifts, stage 2 distributes the tasks within them.
 *
 * **The flow stays that of the workflow.** Two `solve` steps in a row, the second with
 * `inherit` — no chain control flow of its own. `for_each`, `switch` and `try` already exist;
 * rebuilding them here would mean introducing a second concept of flow.
 */

export type InheritMode = 'warmstart' | 'lexicographic' | 'fix';

/**
 * What can be taken over from a previous stage.
 *
 * **The objective coefficients are part of it** — and that is the point where the first draft was
 * wrong: "lexicographic" means the objective of the **previous stage** is preserved while the following stage
 * optimizes a *different* one. Whoever builds the bound from the coefficients of the current instance
 * writes it over the wrong objective — and it only takes effect where both stages want the same thing,
 * which is exactly where it is not needed.
 */
export interface PriorResult {
  assignment: number[];
  objective: number;
  /** Objective coefficients of the previous stage, per variable. */
  costs: number[];
  /** Direction of the previous stage — it decides whether the bound lies below or above. */
  direction: 'max' | 'min';
}

export interface InheritOutcome {
  instance: SolverInstance;
  /** Starting point for methods that can use one (`warmstart`). */
  start?: number[];
  /** What was actually inherited — for the log in the result. */
  applied: { mode: InheritMode; bound?: number; fixed?: number };
}

/**
 * Applies a kind of inheritance to the instance of the following stage.
 *
 * **The assignments must fit each other.** If the length does not match, the previous result comes from
 * a different model — then nothing is inherited, instead of putting numbers on variables they
 * do not belong to. A plan silently continued wrongly would be the most expensive outcome.
 */
export function applyInheritance(
  instance: SolverInstance,
  prior: PriorResult,
  mode: InheritMode,
  tolerance = 1
): InheritOutcome {
  if (prior.assignment.length !== instance.vars.length) {
    throw new Error(
      `solve: the previous result has ${prior.assignment.length} variables, this model has ` +
        `${instance.vars.length} — they are not the same model, so nothing can be inherited`
    );
  }

  if (mode === 'warmstart') {
    return { instance, start: [...prior.assignment], applied: { mode } };
  }

  if (mode === 'fix') {
    // Pinning means: lower bound = upper bound = the value from back then. The variable stays in
    // the instance so that all indices match — it just has nothing left to decide.
    const vars = instance.vars.map((v, i) => {
      const wert = prior.assignment[i] ?? 0;
      return { ...v, min: wert, max: wert };
    });
    return {
      instance: { ...instance, vars },
      start: [...prior.assignment],
      applied: { mode, fixed: vars.length },
    };
  }

  // lexicographic: the OBJECTIVE OF THE PREVIOUS STAGE becomes the bound — via its coefficients, not
  // via those of the current instance. For a maximizing previous stage a lower bound
  // ("at least 98 % of the contribution margin"), for a minimizing one an upper bound.
  const anteil = Math.min(1, Math.max(0, tolerance));
  const schranke =
    prior.direction === 'max'
      ? prior.objective * anteil
      : anteil <= EPS
        ? prior.objective
        : prior.objective / anteil;

  const entries = prior.costs.map((w, i) => ({ v: i, w })).filter((e) => Math.abs(e.w) > EPS);

  const gruppe = {
    label: 'vorstufe',
    entries,
    op: prior.direction === 'max' ? ('ge' as const) : ('le' as const),
    rhs: schranke,
  };

  return {
    instance: {
      ...instance,
      constraints: [
        ...instance.constraints,
        { name: '__inherited_objective', form: 'sum_at_least', groupBy: [], groups: [gruppe] },
      ],
    },
    start: [...prior.assignment],
    applied: { mode, bound: schranke },
  };
}

/**
 * Reads a previous result from what a `solve` step left behind.
 *
 * Returns `null` if there is no usable result — for example because the previous stage was infeasible.
 * The caller decides whether that is an error; nothing is guessed here.
 */
export function readPriorResult(value: unknown): PriorResult | null {
  if (value === null || typeof value !== 'object') return null;
  const v = value as {
    assignment?: unknown;
    objectiveCosts?: unknown;
    objectiveDirection?: unknown;
    metrics?: { objective?: unknown; status?: unknown };
  };
  if (!Array.isArray(v.assignment)) return null;
  if (v.metrics?.status === 'infeasible' || v.metrics?.status === 'invalid_values') return null;

  const zahl = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
  return {
    assignment: v.assignment.map(zahl),
    objective: zahl(v.metrics?.objective),
    costs: Array.isArray(v.objectiveCosts) ? v.objectiveCosts.map(zahl) : [],
    direction: v.objectiveDirection === 'min' ? 'min' : 'max',
  };
}
