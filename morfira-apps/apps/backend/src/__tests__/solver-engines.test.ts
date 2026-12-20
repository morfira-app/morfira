import { describe, it, expect } from 'vitest';
import { solverModelStructureSchema, type SolverModelStructure } from '@morfira/zod-schemas';

import { runSolver } from '../services/solver/run.js';
import { compileModel } from '../services/solver/compile.js';
import { objectiveValue, isFeasible } from '../services/solver/engines/shared.js';

/**
 * Guard of the engines (ADR 0148).
 *
 * A solver that computes wrongly is more dangerous than none: its result looks plausible,
 * and nobody recalculates. That is why what is checked here is not “runs through”, but **against
 * known optima** — and for the exact assignment against an exhaustive search that is right by
 * construction.
 */

function struktur(raw: unknown): SolverModelStructure {
  return solverModelStructureSchema.parse(raw);
}

/** Selection under a constraint: 3 items, budget 10. Optimum by hand: b+c = 9 benefit 13. */
const RUCKSACK = struktur({
  parameters: [
    { key: 'items', kind: 'rows', fields: { id: 'text', cost: 'number', benefit: 'number' } },
    { key: 'budget', kind: 'number' },
  ],
  variables: [{ key: 'take', kind: 'binary', over: ['items'] }],
  constraints: [
    {
      name: 'within_budget',
      form: 'sum_at_most',
      terms: [{ variable: 'take', weight: 'cost' }],
      groupBy: [],
      limit: 'budget',
    },
  ],
  objective: { direction: 'max', terms: [{ variable: 'take', weight: 'benefit' }] },
});

const RUCKSACK_WERTE = {
  budget: 10,
  items: [
    { id: 'a', cost: 6, benefit: 7 },
    { id: 'b', cost: 4, benefit: 6 },
    { id: 'c', cost: 5, benefit: 7 },
  ],
};

/** Pure 1:1 assignment without capacity — the pattern for which Hungarian is exact. */
function zuordnung(): SolverModelStructure {
  return struktur({
    parameters: [
      { key: 'orders', kind: 'rows', fields: { id: 'text', value: 'number' } },
      { key: 'machines', kind: 'rows', fields: { id: 'text', factor: 'number' } },
    ],
    variables: [{ key: 'assign', kind: 'binary', over: ['orders', 'machines'] }],
    constraints: [
      { name: 'one_per_order', form: 'exactly_one', variable: 'assign', groupBy: ['orders'] },
      { name: 'one_per_machine', form: 'at_most_one', variable: 'assign', groupBy: ['machines'] },
    ],
    objective: { direction: 'max', terms: [{ variable: 'assign', weight: 'value' }] },
  });
}

describe('greedy', () => {
  it('finds a feasible selection and never claims optimality', async () => {
    const r = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 1000,
      modelHash: 'x',
    });
    // Does greedy take c (7/5) before b (6/4) here? No — sorting is by benefit, not by density.
    // All that matters is: zulaessig (feasible), and honestly labeled.
    expect(r.metrics.status).toBe('feasible');
    expect(r.metrics.status).not.toBe('optimal');

    const kosten = r.rows.reduce((s, row) => s + Number(row['cost']), 0);
    expect(kosten).toBeLessThanOrEqual(10);
  });

  it('returns rows carrying the source columns, not an opaque solver object', async () => {
    const r = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 1000,
      modelHash: 'x',
    });
    expect(r.rows.length).toBeGreaterThan(0);
    expect(Object.keys(r.rows[0]!)).toEqual(
      expect.arrayContaining(['id', 'cost', 'benefit', 'variable', 'value'])
    );
  });

  it('reports the binding limit as a bottleneck', async () => {
    const r = await runSolver({
      structure: RUCKSACK,
      values: { ...RUCKSACK_WERTE, budget: 4 },
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 1000,
      modelHash: 'x',
    });
    expect(r.explanation.bottlenecks.map((b) => b.constraint)).toContain('within_budget');
  });
});

describe('assignment (hungarian)', () => {
  /** Exhaustive search over all assignments — it is right by construction. */
  function bruteForce(structure: SolverModelStructure, values: Record<string, unknown>): number {
    const instance = compileModel(structure, values);
    const n = instance.vars.length;
    let best = Number.NEGATIVE_INFINITY;
    for (let mask = 0; mask < 1 << n; mask++) {
      const a = Array.from({ length: n }, (_, i) => ((mask >> i) & 1 ? 1 : 0));
      if (!isFeasible(instance, a)) continue;
      best = Math.max(best, objectiveValue(instance, a));
    }
    return best;
  }

  it('matches an exhaustive search on random instances', async () => {
    // A fixed series of numbers instead of chance: a guard that checks different cases on every run
    // is not reproducible on a failure.
    const werte = [
      [
        [5, 9, 3],
        [8, 2, 7],
        [4, 6, 1],
      ],
      [
        [1, 1, 1],
        [1, 1, 1],
        [9, 1, 1],
      ],
      [
        [10, 1],
        [1, 10],
        [5, 5],
      ],
    ];

    for (const matrix of werte) {
      const orders = matrix.map((_, i) => ({ id: `o${i}` }));
      const machines = matrix[0]!.map((_, j) => ({ id: `m${j}` }));

      // The benefit depends on the pair — expressible in this language by having the rows of
      // one set carry the value. That is enough for the comparison: both methods see
      // the same instance.
      const struct = struktur({
        parameters: [
          { key: 'orders', kind: 'rows', fields: { id: 'text', value: 'number' } },
          { key: 'machines', kind: 'rows', fields: { id: 'text' } },
        ],
        variables: [{ key: 'assign', kind: 'binary', over: ['orders', 'machines'] }],
        constraints: [
          { name: 'one_per_order', form: 'exactly_one', variable: 'assign', groupBy: ['orders'] },
          {
            name: 'one_per_machine',
            form: 'at_most_one',
            variable: 'assign',
            groupBy: ['machines'],
          },
        ],
        objective: { direction: 'max', terms: [{ variable: 'assign', weight: 'value' }] },
      });
      const values = {
        orders: orders.map((o, i) => ({ ...o, value: matrix[i]![0]! })),
        machines,
      };

      const r = await runSolver({
        structure: struct,
        values,
        engine: 'assignment',
        seed: 1,
        timeBudgetMs: 1000,
        modelHash: 'x',
      });
      const optimum = bruteForce(struct, values);

      if (optimum === Number.NEGATIVE_INFINITY) {
        // More jobs than machines: `exactly_one` is not satisfiable. Hungarian still returns
        // a pretty partial assignment — reporting it as `optimal` was the first and most
        // dangerous error of this engine.
        expect(r.metrics.status).toBe('infeasible');
        expect(r.rows).toEqual([]);
        continue;
      }
      expect(r.metrics.status).toBe('optimal');
      expect(r.metrics.objective).toBeCloseTo(optimum, 6);
    }
  });

  it('assigns every order exactly once', async () => {
    const struct = zuordnung();
    const values = {
      orders: [
        { id: 'o1', value: 5 },
        { id: 'o2', value: 8 },
      ],
      machines: [
        { id: 'm1', factor: 1 },
        { id: 'm2', factor: 1 },
        { id: 'm3', factor: 1 },
      ],
    };
    const r = await runSolver({
      structure: struct,
      values,
      engine: 'assignment',
      seed: 1,
      timeBudgetMs: 1000,
      modelHash: 'x',
    });
    expect(r.metrics.status).toBe('optimal');
    expect(r.rows).toHaveLength(2);
    expect(new Set(r.rows.map((x) => x['machines_id'] ?? x['id'])).size).toBe(2);
  });

  it('refuses a generalized assignment instead of solving the wrong problem', async () => {
    // As soon as a capacity is added, Hungarian is no longer exact. The engine must say
    // so — a plausible wrong result would be the most expensive outcome here.
    const struct = struktur({
      parameters: [
        {
          key: 'orders',
          kind: 'rows',
          fields: { id: 'text', duration: 'number', value: 'number' },
        },
        { key: 'machines', kind: 'rows', fields: { id: 'text', capacity: 'number' } },
      ],
      variables: [{ key: 'assign', kind: 'binary', over: ['orders', 'machines'] }],
      constraints: [
        { name: 'one_per_order', form: 'exactly_one', variable: 'assign', groupBy: ['orders'] },
        {
          name: 'capacity',
          form: 'sum_at_most',
          terms: [{ variable: 'assign', weight: 'duration' }],
          groupBy: ['machines'],
          limit: 'capacity',
        },
      ],
      objective: { direction: 'max', terms: [{ variable: 'assign', weight: 'value' }] },
    });
    await expect(
      runSolver({
        structure: struct,
        values: {
          orders: [{ id: 'o1', duration: 2, value: 5 }],
          machines: [{ id: 'm1', capacity: 8 }],
        },
        engine: 'assignment',
        seed: 1,
        timeBudgetMs: 1000,
        modelHash: 'x',
      })
    ).rejects.toThrow(/generalized assignment/);
  });
});

describe('local_search', () => {
  it('is reproducible for the same seed and never worse than greedy', async () => {
    const lauf = (seed: number) =>
      runSolver({
        structure: RUCKSACK,
        values: RUCKSACK_WERTE,
        engine: 'local_search',
        seed,
        timeBudgetMs: 200,
        modelHash: 'x',
      });

    const a = await lauf(42);
    const b = await lauf(42);
    expect(a.metrics.objective).toBe(b.metrics.objective);
    expect(a.rows).toEqual(b.rows);

    const greedy = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'greedy',
      seed: 42,
      timeBudgetMs: 200,
      modelHash: 'x',
    });
    expect(a.metrics.objective).toBeGreaterThanOrEqual(greedy.metrics.objective);
  });

  it('reaches the known optimum on the small knapsack', async () => {
    // b + c = cost 9 <= 10, benefit 13. It cannot get better.
    const r = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'local_search',
      seed: 7,
      timeBudgetMs: 500,
      modelHash: 'x',
    });
    expect(r.metrics.objective).toBe(13);
  });
});

describe('Lauf-Vertrag', () => {
  it('names the available engines when a planned one is chosen', async () => {
    await expect(
      runSolver({
        structure: RUCKSACK,
        values: RUCKSACK_WERTE,
        engine: 'milp',
        seed: 1,
        timeBudgetMs: 100,
        modelHash: 'x',
      })
    ).rejects.toThrow(/solver service|not available/);
  });

  it('rejects values that do not match the declared parameters, with a path', async () => {
    try {
      await runSolver({
        structure: RUCKSACK,
        values: { budget: 10, items: [{ id: 'a', cost: 'viel', benefit: 7 }] },
        engine: 'greedy',
        seed: 1,
        timeBudgetMs: 100,
        modelHash: 'x',
      });
      expect.unreachable('should have thrown');
    } catch (err) {
      const details = (err as { details?: { issues?: Array<{ path: string }> } }).details;
      expect(details?.issues?.[0]?.path).toBe('items[0].cost');
    }
  });

  it('reports invalid values instead of throwing when asked to — the correction loop', async () => {
    // The normal case tips the step over. For the loop “AI delivers values -> step says what is
    // missing -> second attempt corrects”, however, a flow needs the finding as a **result**,
    // not as an exception: only so can it branch on it.
    const r = await runSolver({
      structure: RUCKSACK,
      values: { budget: 10, items: [{ id: 'a', cost: 'viel', benefit: 7 }] },
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 100,
      modelHash: 'x',
      failOnInvalidValues: false,
    });
    expect(r.metrics.status).toBe('invalid_values');
    expect(r.rows).toEqual([]);
    expect(r.issues?.[0]?.path).toBe('items[0].cost');
    // The finding must carry the field name — otherwise a model cannot aim.
    expect(r.issues?.[0]?.subject).toBe('cost');
  });

  it('collects every value problem at once, not just the first', async () => {
    const r = await runSolver({
      structure: RUCKSACK,
      values: { items: [{ id: 'a' }, { id: 'b', cost: 1, benefit: 'x' }] },
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 100,
      modelHash: 'x',
      failOnInvalidValues: false,
    });
    expect(r.metrics.status).toBe('invalid_values');
    // fehlendes budget + zwei fehlende Felder in Zeile 0 + falscher Typ in Zeile 1
    expect((r.issues ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('reports infeasibility with the violated group instead of an empty answer', async () => {
    const struct = struktur({
      parameters: [{ key: 'items', kind: 'rows', fields: { id: 'text', cost: 'number' } }],
      variables: [{ key: 'take', kind: 'binary', over: ['items'] }],
      constraints: [
        // Contradiction: choose at least 2, but at most 1 is allowed.
        {
          name: 'at_least_two',
          form: 'sum_at_least',
          terms: [{ variable: 'take' }],
          groupBy: [],
          limit: 2,
        },
        { name: 'only_one', form: 'at_most_one', variable: 'take', groupBy: [] },
      ],
      objective: { direction: 'max', terms: [{ variable: 'take', weight: 'cost' }] },
    });
    const r = await runSolver({
      structure: struct,
      values: {
        items: [
          { id: 'a', cost: 1 },
          { id: 'b', cost: 1 },
        ],
      },
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 100,
      modelHash: 'x',
    });
    expect(r.metrics.status).toBe('infeasible');
    expect(r.rows).toEqual([]);
    expect(r.explanation.violated.length).toBeGreaterThan(0);
  });
});

/**
 * Elastic constraints (ADR 0153) — “there is no solution” becomes “what is missing”.
 *
 * Its value stands and falls with the hint naming the **right** condition and the
 * amount being correct. A hint at the wrong place is worse than none: the user then changes
 * something that achieves nothing.
 */
describe('Erklärung bei Unlösbarkeit', () => {
  /** Two jobs of 6 hours each, one machine with 8 — 4 hours are missing. */
  const ZU_ENG = struktur({
    parameters: [
      { key: 'jobs', kind: 'rows', fields: { id: 'text', dauer: 'number' } },
      { key: 'kapazitaet', kind: 'number' },
    ],
    variables: [{ key: 'mach', kind: 'binary', over: ['jobs'] }],
    constraints: [
      {
        name: 'alle_machen',
        form: 'sum_at_least',
        terms: [{ variable: 'mach' }],
        groupBy: [],
        limit: 2,
      },
      {
        name: 'kapazitaet_reicht',
        form: 'sum_at_most',
        terms: [{ variable: 'mach', weight: 'dauer' }],
        groupBy: [],
        limit: 'kapazitaet',
      },
    ],
    objective: { direction: 'max', terms: [{ variable: 'mach' }] },
  });
  const WERTE = {
    kapazitaet: 8,
    jobs: [
      { id: 'a', dauer: 6 },
      { id: 'b', dauer: 6 },
    ],
  };

  it('stays silent unless asked — the second pass costs time', async () => {
    const r = await runSolver({
      structure: ZU_ENG,
      values: WERTE,
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 1000,
      modelHash: 'x',
    });
    expect(r.metrics.status).toBe('infeasible');
    expect(r.explanation.relaxation).toBeUndefined();
  });

  it('names the binding constraint and how much it lacks', async () => {
    const r = await runSolver({
      structure: ZU_ENG,
      values: WERTE,
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 1000,
      modelHash: 'x',
      explainInfeasible: true,
    });
    expect(r.metrics.status).toBe('infeasible');

    const hinweise = r.explanation.relaxation ?? [];
    expect(hinweise.length).toBeGreaterThan(0);

    // Either the capacity would have to be higher (4 hours) or a job could be dropped.
    // Both are true statements; which one the method chooses depends on the scales. What is required
    // is that one of the two real bottlenecks is named — and not a third.
    const namen = hinweise.map((h) => h.constraint);
    expect(namen.every((n) => n === 'kapazitaet_reicht' || n === 'alle_machen')).toBe(true);
    expect(hinweise.every((h) => h.needed > 0)).toBe(true);
  });

  it('says nothing when the model is solvable', async () => {
    const r = await runSolver({
      structure: ZU_ENG,
      values: { ...WERTE, kapazitaet: 12 },
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 1000,
      modelHash: 'x',
      explainInfeasible: true,
    });
    expect(r.metrics.status).not.toBe('infeasible');
    expect(r.explanation.relaxation).toBeUndefined();
  });
});

/**
 * Chains with inherited conditions (ADR 0154).
 *
 * The chain is the place where a silent error would be most expensive: a second stage that
 * unnoticed computes without the first delivers a plausible result for the wrong task.
 */
describe('Ketten', () => {
  it('carries the raw assignment so a next stage can build on it', async () => {
    const r = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 500,
      modelHash: 'x',
    });
    expect(r.assignment).toHaveLength(3);
    expect(r.assignment!.every((v) => v === 0 || v === 1)).toBe(true);
  });

  it('warmstart never returns a worse objective than the stage it inherits from', async () => {
    const stufe1 = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'greedy',
      seed: 1,
      timeBudgetMs: 500,
      modelHash: 'x',
    });
    const stufe2 = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'local_search',
      seed: 1,
      timeBudgetMs: 500,
      modelHash: 'x',
      inherit: {
        prior: {
          assignment: stufe1.assignment!,
          objective: stufe1.metrics.objective,
          costs: stufe1.objectiveCosts!,
          direction: stufe1.objectiveDirection!,
        },
        mode: 'warmstart',
      },
    });
    expect(stufe2.metrics.objective).toBeGreaterThanOrEqual(stufe1.metrics.objective);
    expect(stufe2.inherited?.mode).toBe('warmstart');
  });

  it('lexicographic keeps the previous objective as a floor', async () => {
    // Stage 1 maximizes the benefit (13). Stage 2 MINIMIZES it — without a constraint 0 would come out.
    // With the inherited constraint it must not fall below 13.
    const stufe1 = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'local_search',
      seed: 3,
      timeBudgetMs: 500,
      modelHash: 'x',
    });
    expect(stufe1.metrics.objective).toBe(13);

    const gegenrichtung = solverModelStructureSchema.parse({
      ...RUCKSACK,
      objective: { direction: 'min', terms: [{ variable: 'take', weight: 'benefit' }] },
    });

    const ohne = await runSolver({
      structure: gegenrichtung,
      values: RUCKSACK_WERTE,
      engine: 'greedy',
      seed: 3,
      timeBudgetMs: 500,
      modelHash: 'x',
    });
    expect(ohne.metrics.objective).toBe(0);

    const mit = await runSolver({
      structure: gegenrichtung,
      values: RUCKSACK_WERTE,
      engine: 'local_search',
      seed: 3,
      timeBudgetMs: 500,
      modelHash: 'x',
      inherit: {
        prior: {
          assignment: stufe1.assignment!,
          objective: 13,
          costs: stufe1.objectiveCosts!,
          direction: stufe1.objectiveDirection!,
        },
        mode: 'lexicographic',
      },
    });
    expect(mit.inherited?.mode).toBe('lexicographic');
    expect(mit.metrics.objective).toBeGreaterThanOrEqual(13);
  });

  it('fix nails the previous solution down', async () => {
    const stufe1 = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'local_search',
      seed: 5,
      timeBudgetMs: 500,
      modelHash: 'x',
    });
    const stufe2 = await runSolver({
      structure: RUCKSACK,
      values: RUCKSACK_WERTE,
      engine: 'greedy',
      seed: 5,
      timeBudgetMs: 500,
      modelHash: 'x',
      inherit: {
        prior: {
          assignment: stufe1.assignment!,
          objective: stufe1.metrics.objective,
          costs: stufe1.objectiveCosts!,
          direction: stufe1.objectiveDirection!,
        },
        mode: 'fix',
      },
    });
    expect(stufe2.assignment).toEqual(stufe1.assignment);
    expect(stufe2.inherited?.fixed).toBe(3);
  });

  it('refuses to inherit from a different model instead of mixing them up', async () => {
    // Laying an assignment from another model onto these variables would yield numbers without
    // meaning — and a result that nobody recognizes as wrong.
    await expect(
      runSolver({
        structure: RUCKSACK,
        values: RUCKSACK_WERTE,
        engine: 'greedy',
        seed: 1,
        timeBudgetMs: 500,
        modelHash: 'x',
        inherit: {
          prior: { assignment: [1, 0], objective: 5, costs: [1, 0], direction: 'max' },
          mode: 'fix',
        },
      })
    ).rejects.toThrow(/not the same model/);
  });
});
