import { describe, it, expect } from 'vitest';

import { checkSolverModel } from '../solver-validate.js';
import { solverModelStructureSchema, type SolverModelStructure } from '../solver.js';

/**
 * Guard of the cross-reference check (ADR 0147).
 *
 * The validator is the only place where a model **should** fail before it is stored
 * — and the only one that can tell a language model in a second round what to
 * correct. A false alarm here blocks valid models, an overlooked case lets a
 * reference error run into the engine, where nobody knows anymore which line produced it.
 * That is why every code is checked individually, not just "ok/not ok".
 */

/** A structurally valid starting structure; every test bends exactly one place. */
function basis(): SolverModelStructure {
  return solverModelStructureSchema.parse({
    parameters: [
      { key: 'orders', kind: 'rows', fields: { id: 'text', duration: 'number', value: 'number' } },
      { key: 'machines', kind: 'rows', fields: { id: 'text', capacity: 'number' } },
      { key: 'budget', kind: 'number' },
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
}

/** All codes of a run — more convenient than searching the list. */
function codes(structure: SolverModelStructure): string[] {
  return checkSolverModel(structure).issues.map((i) => i.code);
}

describe('checkSolverModel', () => {
  it('accepts a consistent assignment model', () => {
    const result = checkSolverModel(basis());
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('reports an index set that is not a declared parameter', () => {
    const m = basis();
    m.variables[0]!.over = ['orders', 'people'];
    const issues = checkSolverModel(m).issues;
    expect(issues.map((i) => i.code)).toContain('unknown_index_set');
    // The location is half the value of the finding — without it the builder has to search.
    expect(issues[0]!.path).toBe('variables[0].over[1]');
    expect(issues[0]!.subject).toBe('people');
  });

  it('rejects a non-rows parameter as an index set', () => {
    const m = basis();
    m.variables[0]!.over = ['budget'];
    expect(codes(m)).toContain('not_an_index_set');
  });

  it('reports an unknown variable in a term', () => {
    const m = basis();
    m.objective.terms = [{ variable: 'ghost' }];
    const issues = checkSolverModel(m).issues;
    expect(issues.map((i) => i.code)).toContain('unknown_variable');
    // A target without a known variable is additionally pointless — both findings appear.
    expect(issues.map((i) => i.code)).toContain('objective_without_variable');
  });

  it('accepts a numeric weight and a numeric limit', () => {
    const m = basis();
    m.constraints[1] = {
      name: 'capacity',
      form: 'sum_at_most',
      terms: [{ variable: 'assign', weight: 2 }],
      groupBy: ['machines'],
      limit: 40,
    };
    expect(checkSolverModel(m).ok).toBe(true);
  });

  it('reports a weight that is neither column nor parameter', () => {
    const m = basis();
    m.objective.terms = [{ variable: 'assign', weight: 'profit' }];
    const issues = checkSolverModel(m).issues;
    expect(issues.map((i) => i.code)).toEqual(['unknown_weight']);
    expect(issues[0]!.subject).toBe('profit');
  });

  it('accepts a numeric parameter as a weight but rejects a text one', () => {
    const m = basis();
    m.objective.terms = [{ variable: 'assign', weight: 'budget' }];
    expect(checkSolverModel(m).ok).toBe(true);

    m.parameters.push({ key: 'note', kind: 'text', required: true });
    m.objective.terms = [{ variable: 'assign', weight: 'note' }];
    expect(codes(m)).toContain('weight_not_in_scope');
  });

  it('accepts a limit that is a column of the grouping index set', () => {
    // The normal case of a capacity restriction: the limit stands per group in the row
    // ("every machine has its own capacity"), not as a global constant. The validator
    // did not allow this at first and would thereby have discarded two of the three bundled templates.
    const m = basis();
    expect(checkSolverModel(m).ok).toBe(true);

    // ... but the column must belong to the **grouped** set, otherwise the group would not be
    // well-defined: `value` is a column of `orders`, grouping is over `machines`.
    const n = basis();
    const c = n.constraints[1]!;
    if ('limit' in c) c.limit = 'value';
    expect(codes(n)).toContain('unknown_limit');
  });

  it('rejects a limit that is not a numeric parameter', () => {
    const m = basis();
    const c = m.constraints[1]!;
    if ('limit' in c) c.limit = 'orders';
    expect(codes(m)).toContain('unknown_limit');
  });

  it('rejects grouping by an index set the variable does not range over', () => {
    const m = basis();
    m.constraints[0]!.groupBy = ['budget'];
    const issues = checkSolverModel(m).issues;
    expect(issues.map((i) => i.code)).toContain('group_not_in_scope');
    expect(issues[0]!.subject).toBe('budget');
  });

  it('reports duplicate keys and collisions between parameter and variable', () => {
    const m = basis();
    m.parameters.push({ key: 'orders', kind: 'number', required: true });
    expect(codes(m)).toContain('duplicate_key');

    const n = basis();
    n.variables.push({ key: 'orders', kind: 'binary', over: [] });
    expect(codes(n)).toContain('duplicate_key');
  });

  it('reports a rows parameter without fields', () => {
    const m = basis();
    m.parameters.push({ key: 'shifts', kind: 'rows', required: true });
    expect(codes(m)).toContain('empty_index_set');
  });

  it('reports an inverted range on a parameter and on a variable', () => {
    const m = basis();
    m.parameters[2] = { key: 'budget', kind: 'number', required: true, min: 10, max: 5 };
    expect(codes(m)).toContain('range_inverted');

    const n = basis();
    n.variables.push({ key: 'extra', kind: 'integer', over: [], min: 10, max: 5 });
    expect(codes(n)).toContain('range_inverted');
  });

  it('collects several issues at once instead of stopping at the first', () => {
    // A validator that stops after the first finding forces as many rounds as there are
    // errors — for a language model in the correction loop the difference between
    // a second attempt and five.
    const m = basis();
    m.variables[0]!.over = ['ghost'];
    m.objective.terms = [{ variable: 'assign', weight: 'nope' }];
    expect(checkSolverModel(m).issues.length).toBeGreaterThanOrEqual(2);
  });
});
