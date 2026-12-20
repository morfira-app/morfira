import type { SolverInstance } from '../compile.js';
import { registerSolverEngine, type SolverEngineResult } from '../registry.js';
import {
  EPS,
  groupSatisfied,
  groupSum,
  headroom,
  isFeasible,
  objectiveValue,
  snap,
  violations,
} from './shared.js';

/**
 * `greedy` — the universal method (ADR 0148).
 *
 * It is applicable to **every** instance and delivers a feasible solution where one is easy to
 * find. It does **not** deliver the best, and the status says so: `feasible`, never
 * `optimal`. A method that passes off "good enough" as "optimal" is worse than none —
 * the user makes a decision trusting a word.
 *
 * Two phases, because demand and utility are different things:
 *
 *  1. **Cover:** satisfy `ge` and `eq` groups (demand, "exactly one machine per order").
 *     Each step chooses the *cheapest* increase — with `min` the cheapest, with `max` the
 *     most profitable. Without this phase everything would stay at zero for minimization objectives: every
 *     increase worsens the objective, and a purely greedy method would not move.
 *  2. **Improve:** as long as an increase improves the objective and does not break an upper bound,
 *     it is increased — best first.
 */
function solveGreedy(instance: SolverInstance): SolverEngineResult {
  const assignment = instance.vars.map((v) => (v.min > 0 ? v.min : 0));

  // Phase 1 — coverage. The loop stops when a pass moves nothing any more; otherwise
  // it would run forever on an unsatisfiable group.
  for (const constraint of instance.constraints) {
    for (const group of constraint.groups) {
      if (group.op === 'le') continue;

      let sicherung = group.entries.length + 1;
      while (!groupSatisfied(group, assignment) && sicherung-- > 0) {
        const fehlend = group.rhs - groupSum(group, assignment);
        if (fehlend <= EPS) break;

        let bester = -1;
        let besterWert = Number.POSITIVE_INFINITY;
        let besterSchritt = 0;

        for (const entry of group.entries) {
          if (entry.w <= 0) continue;
          const room = headroom(instance, assignment, entry.v);
          if (room <= EPS) continue;

          const schritt = snap(
            instance,
            entry.v,
            (assignment[entry.v] ?? 0) + Math.min(room, fehlend / entry.w)
          );
          if (schritt <= (assignment[entry.v] ?? 0) + EPS) continue;

          // Cost per covered unit — the honest comparison measure between unequal cells.
          const delta = schritt - (assignment[entry.v] ?? 0);
          const kosten = instance.vars[entry.v]!.cost * delta;
          const wert =
            (instance.direction === 'min' ? kosten : -kosten) / Math.max(EPS, delta * entry.w);

          if (wert < besterWert) {
            besterWert = wert;
            bester = entry.v;
            besterSchritt = schritt;
          }
        }

        if (bester === -1) break; // nothing can be increased any more — the group stays violated
        assignment[bester] = besterSchritt;
      }
    }
  }

  // Phase 2 — improvement. Only increases that really improve the objective.
  const kandidaten = instance.vars
    .map((v, i) => ({ i, cost: v.cost }))
    .filter((c) => (instance.direction === 'max' ? c.cost > 0 : c.cost < 0))
    .sort((a, b) => (instance.direction === 'max' ? b.cost - a.cost : a.cost - b.cost));

  for (const { i } of kandidaten) {
    const room = headroom(instance, assignment, i);
    if (room <= EPS) continue;
    const ziel = snap(instance, i, (assignment[i] ?? 0) + room);
    if (ziel > (assignment[i] ?? 0) + EPS) assignment[i] = ziel;
  }

  const offen = violations(instance, assignment);
  return offen.length === 0
    ? { assignment, status: 'feasible' }
    : {
        assignment,
        status: 'infeasible',
        violated: offen,
        note: 'greedy found no feasible assignment; the listed groups remain violated',
      };
}

registerSolverEngine('greedy', {
  applicable: () => ({ ok: true }),
  solve: (instance) => solveGreedy(instance),
});

/** Also used by `local_search`: the starting point that it improves. */
export function greedyStart(instance: SolverInstance): number[] {
  return solveGreedy(instance).assignment;
}

export { isFeasible, objectiveValue };
