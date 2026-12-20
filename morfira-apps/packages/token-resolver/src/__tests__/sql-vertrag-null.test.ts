import { describe, it, expect } from 'vitest';
import type { ContextTree } from '@morfira/types';
import { resolveSqlTokens } from '../index.js';

/**
 * ADR 0565: A parameter that an action declares in its contract but the caller omits is bound as
 * `NULL` — not left in place as `${params.x}` (spike V8: syntax errors in two of nine actions).
 * Without the declaration everything stays as in ADR 0498.
 */
const ctx = {
  params: { auftrag: 'A-1' },
  app: {},
  user: {},
  page: {},
  flow: {},
  sys: {},
} as unknown as ContextTree;
const deklariert = (p: string) => ['params.auftrag', 'params.kolonne'].includes(p);

describe('resolveSqlTokens — fehlende Vertragsparameter (ADR 0565)', () => {
  it('bindet einen fehlenden deklarierten Parameter als NULL', () => {
    const r = resolveSqlTokens('SELECT ${params.auftrag}, ${params.kolonne}::text', ctx, false, {
      nullBinden: deklariert,
    });
    expect(r).toEqual({ text: 'SELECT $1, $2::text', values: ['A-1', null] });
  });

  it('verbraucht auch hier umschließende Anführungszeichen', () => {
    const r = resolveSqlTokens("SELECT '${params.kolonne}'", ctx, false, {
      nullBinden: deklariert,
    });
    expect(r).toEqual({ text: 'SELECT $1', values: [null] });
  });

  it('ein nicht deklarierter Token bleibt stehen und wird als offen gemeldet', () => {
    const r = resolveSqlTokens('SELECT ${params.fremd}', ctx, false, { nullBinden: deklariert });
    expect(r.text).toBe('SELECT ${params.fremd}');
    expect(r.offen).toEqual(['params.fremd']);
  });

  it('ohne Angabe gilt das Bisherige (ADR 0498)', () => {
    const r = resolveSqlTokens('SELECT ${params.kolonne}', ctx);
    expect(r.text).toBe('SELECT ${params.kolonne}');
  });

  it('ein Ersatzwert hat Vorrang vor NULL', () => {
    const r = resolveSqlTokens('SELECT ${params.kolonne|Kolonne 1}', ctx, false, {
      nullBinden: deklariert,
    });
    expect(r.values).toEqual(['Kolonne 1']);
  });
});
