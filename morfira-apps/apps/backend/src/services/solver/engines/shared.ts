import type { CompiledConstraint, CompiledGroup, SolverInstance } from '../compile.js';

/**
 * Common toolkit of the engines (ADR 0148): evaluate, score, check.
 *
 * All engines work on the **same** feasibility definition. If each had its own, two
 * results on the same task would not be comparable — and the comparison is exactly the
 * reason to offer several methods.
 */

/** Tolerance for floating-point comparisons. Without it 0.30000000000000004 <= 0.3 counts as violated. */
export const EPS = 1e-9;

export function groupSum(group: CompiledGroup, assignment: number[]): number {
  let sum = 0;
  for (const e of group.entries) sum += e.w * (assignment[e.v] ?? 0);
  return sum;
}

export function groupSatisfied(group: CompiledGroup, assignment: number[]): boolean {
  const sum = groupSum(group, assignment);
  if (group.op === 'le') return sum <= group.rhs + EPS;
  if (group.op === 'ge') return sum >= group.rhs - EPS;
  return Math.abs(sum - group.rhs) <= EPS;
}

/** All violated groups — the basis for "infeasible, and precisely here". */
export function violations(
  instance: SolverInstance,
  assignment: number[]
): Array<{ constraint: string; group: string }> {
  const out: Array<{ constraint: string; group: string }> = [];
  for (const c of instance.constraints) {
    for (const g of c.groups) {
      if (!groupSatisfied(g, assignment)) out.push({ constraint: c.name, group: g.label });
    }
  }
  return out;
}

export function isFeasible(instance: SolverInstance, assignment: number[]): boolean {
  return violations(instance, assignment).length === 0;
}

export function objectiveValue(instance: SolverInstance, assignment: number[]): number {
  let sum = 0;
  for (const [i, v] of instance.vars.entries()) sum += v.cost * (assignment[i] ?? 0);
  return sum;
}

/** Better in the sense of the objective direction — the one place where `max` and `min` diverge. */
export function isBetter(instance: SolverInstance, a: number, b: number): boolean {
  return instance.direction === 'max' ? a > b + EPS : a < b - EPS;
}

/**
 * How far may `v` rise without breaking an `le` or `eq` group?
 *
 * Only upper bounds count: `ge` can never be violated by increasing, and `eq` acts here like
 * an upper bound (the lower bound is satisfied by the repair phase).
 */
export function headroom(instance: SolverInstance, assignment: number[], v: number): number {
  const variable = instance.vars[v];
  if (!variable) return 0;
  let room = variable.max - (assignment[v] ?? 0);

  for (const c of instance.constraints) {
    for (const g of c.groups) {
      if (g.op === 'ge') continue;
      const entry = g.entries.find((e) => e.v === v);
      if (!entry || entry.w <= 0) continue;
      const rest = g.rhs - groupSum(g, assignment);
      room = Math.min(room, rest / entry.w);
    }
  }
  return Math.max(0, room);
}

/** Round to integer where the variable demands it — otherwise 0.5 would remain in a binary cell. */
export function snap(instance: SolverInstance, v: number, value: number): number {
  const variable = instance.vars[v];
  if (!variable) return 0;
  const clipped = Math.min(variable.max, Math.max(variable.min, value));
  return variable.kind === 'continuous' ? clipped : Math.floor(clipped + EPS);
}

/**
 * Small, **seed-driven** random generator (mulberry32).
 *
 * `Math.random` would be the convenient way here and exactly the wrong one: a run must be repeatable,
 * and the platform's JS sandbox stubs `Math.random` for the same reason (ADR 0068). The seed
 * is in the model and travels into the result.
 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Groups of a constraint family — for the pattern check of the exact engines. */
export function constraintsOfForm(
  instance: SolverInstance,
  forms: ReadonlyArray<CompiledConstraint['form']>
): CompiledConstraint[] {
  return instance.constraints.filter((c) => forms.includes(c.form));
}
