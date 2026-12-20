import { describe, it, expect } from 'vitest';
import type { ValidateRule } from '@morfira/zod-schemas';
import { validateRows } from '../services/actions/validate-ops.js';

describe('validateRows (pure, declarative — R3)', () => {
  const rows = [
    { id: 1, email: 'a@b.c', name: 'Ann', amount: 10, status: 'open' },
    { id: 2, email: 'bad', name: '', amount: -5, status: 'x' },
    { id: 3, email: 'a@b.c', name: 'Cy', amount: 3, status: 'open' },
  ];

  const run = (rule: ValidateRule) => validateRows(rows, [rule]);

  it('required flags empty/missing', () => {
    expect(run({ field: 'name', check: 'required', message: 'req' })).toEqual([
      { field: 'name', message: 'req', value: '' },
    ]);
  });

  it('min/max compare numerically', () => {
    expect(run({ field: 'amount', check: 'min', value: 0 }).map((e) => e.value)).toEqual([-5]);
    expect(run({ field: 'amount', check: 'max', value: 5 }).map((e) => e.value)).toEqual([10]);
  });

  it('regex matches and tolerates a bad pattern', () => {
    expect(run({ field: 'email', check: 'regex', pattern: '^[^@]+@[^@]+$' }).map((e) => e.value)).toEqual(['bad']);
    expect(run({ field: 'email', check: 'regex', pattern: '(' })).toHaveLength(rows.length); // invalid → all fail
  });

  it('in_list flags values outside the allowed set', () => {
    expect(run({ field: 'status', check: 'in_list', list: ['open', 'closed'] }).map((e) => e.value)).toEqual(['x']);
  });

  it('min_length / max_length count string length', () => {
    expect(run({ field: 'name', check: 'min_length', value: 3 }).map((e) => e.value)).toEqual(['', 'Cy']);
  });

  it('unique flags duplicate values across the row set', () => {
    const errs = run({ field: 'email', check: 'unique' });
    expect(errs.map((e) => e.value)).toEqual(['a@b.c', 'a@b.c']);
  });

  it('passing rows produce no errors', () => {
    expect(validateRows([{ a: 1 }], [{ field: 'a', check: 'required' }])).toEqual([]);
  });
});
