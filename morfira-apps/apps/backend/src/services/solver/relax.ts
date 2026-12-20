import type { CompiledGroup, SolverInstance } from './compile.js';

/**
 * Elastic constraints (ADR 0153): "there is no solution" becomes "the plan only works out
 * if M2 gets six hours more".
 *
 * **The idea is a transformation, not a new method.** Every group gets a slack variable
 * that absorbs the violation; the original objective is dropped, and the **smallest**
 * total violation is sought. The transformed task is thus always solvable — and which slack variables
 * are positive at the end names exactly the conditions that stand in the way, including the amount.
 *
 * The great advantage of this route: it is **engine-independent**. Any method that can solve the
 * instance can also solve the transformed one — including those in the solver service. The service stays dumb
 * (ADR 0151); it does not even notice that it is computing an explanation right now.
 *
 * **Why the original objective is dropped:** netting it against the violation would mean adding apples and
 * oranges — a contribution margin in euros against missing hours. The result would be a
 * number that nobody can interpret. The question here is not "what is the best?" but "what
 * is missing the least?".
 */

/** What is to be reported in the end: which group, by how much. */
export interface RelaxationHint {
  constraint: string;
  group: string;
  /** Amount by which the limit would have to be shifted. */
  needed: number;
  /** `over` = the limit would have to be **higher**, `under` = the demand would have to be **smaller**. */
  direction: 'over' | 'under';
}

/** The origin of a slack variable — for the translation back after the run. */
interface SlackOrigin {
  constraint: string;
  group: string;
  direction: 'over' | 'under';
}

export interface RelaxedInstance {
  instance: SolverInstance;
  /** Variable index → which group this slack variable relieves. */
  origins: Map<number, SlackOrigin>;
}

/**
 * Builds the elastic version of an instance.
 *
 * An `le` group gets slack on the right-hand side (the limit could be higher), a
 * `ge` group on the left (the demand could be smaller), `eq` both — it can pinch in both
 * directions.
 */
export function relaxInstance(instance: SolverInstance): RelaxedInstance {
  const vars = instance.vars.map((v) => ({ ...v, cost: 0 }));
  const origins = new Map<number, SlackOrigin>();

  const constraints = instance.constraints.map((c) => ({
    ...c,
    groups: c.groups.map((g): CompiledGroup => {
      const entries = [...g.entries];

      const schlupf = (richtung: 'over' | 'under'): number => {
        const index = vars.length;
        vars.push({
          family: '__slack',
          index: [],
          kind: 'continuous',
          min: 0,
          max: Number.MAX_SAFE_INTEGER,
          // Cost 1 per unit: the question is "how much is missing", not "what does it cost".
          cost: 1,
        });
        origins.set(index, { constraint: c.name, group: g.label, direction: richtung });
        return index;
      };

      if (g.op === 'le' || g.op === 'eq') {
        // Violation upward: the sum may exceed the limit by `s`.
        entries.push({ v: schlupf('over'), w: -1 });
      }
      if (g.op === 'ge' || g.op === 'eq') {
        // Violation downward: the sum may fall below the limit by `s`.
        entries.push({ v: schlupf('under'), w: 1 });
      }
      return { ...g, entries };
    }),
  }));

  return {
    instance: {
      ...instance,
      vars,
      constraints,
      // What is sought is the smallest total violation — not the original objective.
      direction: 'min',
    },
    origins,
  };
}

/**
 * Translates the assignment of the transformed instance back into hints.
 *
 * Only positive slack values count; a group that gets by without violation does not appear.
 * Sorted by amount, so that the biggest bottleneck is on top — it is usually the one where something
 * has to change.
 */
export function hintsFromRelaxed(
  relaxed: RelaxedInstance,
  assignment: number[],
  epsilon = 1e-6
): RelaxationHint[] {
  const hinweise: RelaxationHint[] = [];
  for (const [index, herkunft] of relaxed.origins) {
    const wert = assignment[index] ?? 0;
    if (wert > epsilon) {
      hinweise.push({ ...herkunft, needed: Math.round(wert * 1e6) / 1e6 });
    }
  }
  return hinweise.sort((a, b) => b.needed - a.needed);
}
