import { describe, it, expect } from 'vitest';
import type { RecordFilter } from '@morfira/zod-schemas';
import { buildRecordWhere } from '../services/records/record-query.js';

/** Helper: build clauses for a single operator filter starting from [appId, collection]. */
function one(filter: RecordFilter): { clauses: string[]; values: unknown[] } {
  const values: unknown[] = [7, 'contacts'];
  const clauses = buildRecordWhere(undefined, [filter], values);
  return { clauses, values: values.slice(2) }; // drop the fixed app/collection params
}

describe('buildRecordWhere', () => {
  it('keeps the legacy equality filters map (backward compat)', () => {
    const values: unknown[] = [7, 'contacts'];
    const clauses = buildRecordWhere({ city: 'Berlin' }, undefined, values);
    expect(clauses).toEqual(['data->>$3 = $4']);
    expect(values).toEqual([7, 'contacts', 'city', 'Berlin']);
  });

  it('binds field names and values as parameters (no concatenation)', () => {
    const { clauses, values } = one({ field: 'name', op: 'eq', value: 'Ada' });
    expect(clauses[0]).toBe('data->>$3 = $4');
    expect(values).toEqual(['name', 'Ada']);
  });

  it('maps ne to IS DISTINCT FROM and null to IS NULL', () => {
    expect(one({ field: 'a', op: 'ne', value: 'x' }).clauses[0]).toContain('IS DISTINCT FROM');
    expect(one({ field: 'a', op: 'eq', value: null }).clauses[0]).toContain('IS NULL');
    expect(one({ field: 'a', op: 'is_null' }).clauses[0]).toBe('data->>$3 IS NULL');
    expect(one({ field: 'a', op: 'not_null' }).clauses[0]).toBe('data->>$3 IS NOT NULL');
  });

  it('casts numeric comparisons but keeps text comparisons literal', () => {
    const num = one({ field: 'age', op: 'gt', value: 18 });
    expect(num.clauses[0]).toContain('::numeric');
    expect(num.values).toEqual(['age', 18]);
    const txt = one({ field: 'created', op: 'gte', value: '2026-01-01' });
    expect(txt.clauses[0]).toBe('data->>$3 >= $4');
    expect(txt.values).toEqual(['created', '2026-01-01']);
  });

  it('uses ANY(...) for in and NOT(...) for nin', () => {
    const inF = one({ field: 'status', op: 'in', value: ['a', 'b'] });
    expect(inF.clauses[0]).toBe('data->>$3 = ANY($4::text[])');
    expect(inF.values).toEqual(['status', ['a', 'b']]);
    const ninF = one({ field: 'status', op: 'nin', value: ['a'] });
    expect(ninF.clauses[0]).toBe('NOT (data->>$3 = ANY($4::text[]))');
  });

  it('builds like/ilike and between', () => {
    expect(one({ field: 'name', op: 'ilike', value: '%ad%' }).clauses[0]).toBe(
      'data->>$3 ILIKE $4'
    );
    const between = one({ field: 'age', op: 'between', value: [18, 65] });
    expect(between.clauses[0]).toContain('BETWEEN');
    expect(between.clauses[0]).toContain('::numeric');
    expect(between.values).toEqual(['age', 18, 65]);
  });

  it('appends operator clauses after the equality map with continuous parameter indexes', () => {
    const values: unknown[] = [7, 'contacts'];
    const clauses = buildRecordWhere({ city: 'Berlin' }, [{ field: 'age', op: 'gt', value: 18 }], values);
    expect(clauses[0]).toBe('data->>$3 = $4');
    // field for the operator filter is $5, its bound numeric value $6
    expect(clauses[1]).toContain('$5');
    expect(clauses[1]).toContain('$6');
    expect(values).toEqual([7, 'contacts', 'city', 'Berlin', 'age', 18]);
  });
});
