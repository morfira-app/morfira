import type { SolverInstance } from '../compile.js';
import { registerSolverEngine, type SolverEngineResult } from '../registry.js';
import { violations } from './shared.js';

/**
 * `assignment` — the **exact** assignment (Kuhn-Munkres/Hungarian, ADR 0148).
 *
 * For the 1:1 pattern ("every order to exactly one machine, every machine at most one
 * order") this method delivers the provable optimum in O(n³) — where a MILP solver
 * would build a search tree. That is exactly why the counting form sits in the model language **next to**
 * the sum form (ADR 0147): disguised as "sum ≤ 1" the pattern would be invisible here.
 *
 * **The engine says no instead of computing wrongly.** As soon as a sum constraint is involved —
 * say a capacity per machine — it is no longer an assignment problem but a
 * *generalized assignment problem*: NP-hard, and Hungarian would solve a different problem than the one
 * posed. The rejected case gets a sentence that says what stands in the way.
 */

const COUNT_FORMS = ['exactly_one', 'at_most_one', 'at_least_one'] as const;

interface Pattern {
  family: string;
  /** Index set over which assignment happens (every row gets at most/exactly one column). */
  rowSet: string;
  colSet: string;
  rowExact: boolean;
  colExact: boolean;
}

function detect(instance: SolverInstance): Pattern | { reason: string } {
  const familien = Object.entries(instance.families);
  if (familien.length !== 1) {
    return { reason: 'assignment needs exactly one variable family' };
  }
  const [family, info] = familien[0]!;
  if (info.over.length !== 2) {
    return { reason: `variable '${family}' must range over exactly two index sets` };
  }
  if (instance.vars.some((v) => v.kind !== 'binary')) {
    return { reason: `variable '${family}' must be binary` };
  }

  const sum = instance.constraints.find(
    (c) => !(COUNT_FORMS as readonly string[]).includes(c.form)
  );
  if (sum) {
    return {
      reason:
        `constraint '${sum.name}' is a sum constraint; with it this is a generalized assignment ` +
        'problem, which the hungarian method cannot solve exactly — use greedy or milp',
    };
  }

  const zaehl = instance.constraints;
  if (zaehl.length === 0) return { reason: 'no assignment constraint found' };
  if (zaehl.some((c) => c.form === 'at_least_one')) {
    return { reason: "'at_least_one' is not a 1:1 assignment pattern" };
  }
  // Every counting condition must group over **exactly one** of the two index sets — otherwise
  // it is not an assignment but a condition over pairs.
  for (const c of zaehl) {
    if (c.groupBy.length !== 1 || !info.over.includes(c.groupBy[0]!)) {
      return { reason: `constraint '${c.name}' does not group by exactly one of the index sets` };
    }
  }

  const [setA, setB] = info.over as [string, string];
  const aufA = zaehl.filter((c) => c.groupBy[0] === setA);
  const aufB = zaehl.filter((c) => c.groupBy[0] === setB);
  if (aufA.length > 1 || aufB.length > 1) {
    return { reason: 'more than one count constraint on the same index set' };
  }

  // The row side is the one with the sharper condition (`exactly_one`); if there is only one
  // condition, its set is the row side.
  const rowSet =
    aufA.length > 0 && (aufA[0]!.form === 'exactly_one' || aufB.length === 0) ? setA : setB;
  const colSet = rowSet === setA ? setB : setA;
  const rowC = rowSet === setA ? aufA[0] : aufB[0];
  const colC = colSet === setA ? aufA[0] : aufB[0];

  return {
    family,
    rowSet,
    colSet,
    rowExact: rowC?.form === 'exactly_one',
    colExact: colC?.form === 'exactly_one',
  };
}

/**
 * Hungarian for rectangular matrices (rows ≤ columns), minimizing.
 * Returns the assigned column per row (`-1` = none).
 */
function hungarian(cost: number[][], rows: number, cols: number): number[] {
  const INF = Number.POSITIVE_INFINITY;
  const u = new Array<number>(rows + 1).fill(0);
  const v = new Array<number>(cols + 1).fill(0);
  const p = new Array<number>(cols + 1).fill(0); // p[j] = row that holds column j
  const way = new Array<number>(cols + 1).fill(0);

  for (let i = 1; i <= rows; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(cols + 1).fill(INF);
    const used = new Array<boolean>(cols + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = INF;
      let j1 = 0;

      for (let j = 1; j <= cols; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= cols; j++) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }

  const rowToCol = new Array<number>(rows).fill(-1);
  for (let j = 1; j <= cols; j++) {
    if (p[j]! > 0) rowToCol[p[j]! - 1] = j - 1;
  }
  return rowToCol;
}

registerSolverEngine('assignment', {
  applicable: (instance) => {
    const p = detect(instance);
    return 'reason' in p ? { ok: false, reason: p.reason } : { ok: true };
  },
  solve: (instance): SolverEngineResult => {
    const pattern = detect(instance);
    if ('reason' in pattern) {
      return { assignment: instance.vars.map(() => 0), status: 'infeasible', note: pattern.reason };
    }

    const info = instance.families[pattern.family]!;
    const rowPos = info.over.indexOf(pattern.rowSet);
    const colPos = info.over.indexOf(pattern.colSet);
    const rowCount = instance.sets[pattern.rowSet]?.length ?? 0;
    const colCount = instance.sets[pattern.colSet]?.length ?? 0;

    if (rowCount === 0 || colCount === 0) {
      return { assignment: instance.vars.map(() => 0), status: 'optimal' };
    }

    // Utility → cost. Hungarian minimizes; with `max` it is negated.
    const sign = instance.direction === 'max' ? -1 : 1;
    const nutzen: number[][] = Array.from({ length: rowCount }, () =>
      new Array<number>(colCount).fill(0)
    );
    const varAt: number[][] = Array.from({ length: rowCount }, () =>
      new Array<number>(colCount).fill(-1)
    );
    for (let k = 0; k < info.count; k++) {
      const cv = instance.vars[info.offset + k]!;
      const r = cv.index[rowPos] ?? 0;
      const c = cv.index[colPos] ?? 0;
      nutzen[r]![c] = sign * cv.cost;
      varAt[r]![c] = info.offset + k;
    }

    // If a row may stay empty (`at_most_one`), it gets a dummy column with cost 0:
    // Hungarian otherwise assigns every row — even where that worsens the objective value.
    const dummy = pattern.rowExact ? 0 : rowCount;
    const cols = colCount + dummy;
    const matrix: number[][] = nutzen.map((row) => [...row, ...new Array<number>(dummy).fill(0)]);

    // Hungarian requires rows ≤ columns. Otherwise transpose and turn back afterwards.
    const transponiert = rowCount > cols;
    const m = transponiert
      ? Array.from({ length: cols }, (_, j) =>
          Array.from({ length: rowCount }, (_, i) => matrix[i]![j]!)
        )
      : matrix;
    const nRows = transponiert ? cols : rowCount;
    const nCols = transponiert ? rowCount : cols;

    const zuordnung = hungarian(m, nRows, nCols);

    const assignment = instance.vars.map(() => 0);
    for (let i = 0; i < nRows; i++) {
      const j = zuordnung[i];
      if (j === undefined || j < 0) continue;
      const r = transponiert ? j : i;
      const c = transponiert ? i : j;
      if (c >= colCount) continue; // dummy column: deliberately not assigned
      const v = varAt[r]?.[c];
      if (v !== undefined && v >= 0) assignment[v] = 1;
    }

    // Hungarian assigns as well as it can — but it does **not** say whether every condition
    // was met in the process. With more orders than machines an `exactly_one` stays unmet, and
    // the method would still deliver a pretty partial solution. Reporting it as `optimal` would be
    // the most expensive conceivable outcome: a plausible result for a task that has no
    // solution. Hence the counter-check against the same feasibility definition that all engines
    // share — not against a special case someone makes up.
    const offen = violations(instance, assignment);
    if (offen.length > 0) {
      return {
        assignment,
        status: 'infeasible',
        violated: offen,
        note: 'no assignment can satisfy every count constraint (too few candidates on one side)',
      };
    }
    return { assignment, status: 'optimal' };
  },
});
