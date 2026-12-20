import { describe, it, expect, vi } from 'vitest';
import type { PoolClient } from 'pg';

/**
 * ADR 0565 (spike V8, gap P6): if the caller omits an optional parameter of the contract,
 * authored SQL binds it as `NULL`. Before, `${params.kolonne}` stayed raw in the SQL, and
 * “Tagesbericht buchen” (post daily report) failed with `syntax error at or near "$"` — the test run reported success.
 */
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;

function ctxMit(vertrag: string[] | undefined) {
  const aufrufe: Array<{ text: string; values: unknown[] }> = [];
  const client = {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      aufrufe.push({ text, values: values ?? [] });
      return { rows: [], rowCount: 1 };
    }),
  } as unknown as PoolClient;
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.params = { auftrag: 'A-1' };
  const ctx: StepContext = {
    context,
    vars: {},
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
    ...(vertrag ? { vertragsParameter: new Set(vertrag) } : {}),
  };
  return { ctx, aufrufe };
}

const SQL =
  'INSERT INTO berichte (auftrag, kolonne) VALUES (${params.auftrag}, ${params.kolonne}::text)';

describe('Fehlende Vertragsparameter sind NULL (ADR 0565)', () => {
  it('write bindet den weggelassenen optionalen Parameter als NULL', async () => {
    const { ctx, aufrufe } = ctxMit(['auftrag', 'kolonne']);
    await getStepHandler('write')!({ type: 'write', query: SQL } as never, ctx);
    const insert = aufrufe.find((a) => a.text.startsWith('INSERT'))!;
    expect(insert.text).toBe('INSERT INTO berichte (auftrag, kolonne) VALUES ($1, $2::text)');
    expect(insert.values).toEqual(['A-1', null]);
  });

  it('ohne Vertrag bleibt der Token stehen wie bisher', async () => {
    const { ctx, aufrufe } = ctxMit(undefined);
    await getStepHandler('write')!({ type: 'write', query: SQL } as never, ctx);
    expect(aufrufe.find((a) => a.text.startsWith('INSERT'))!.text).toContain('${params.kolonne}');
  });

  it('query im Probelauf ebenso — damit der Probelauf sieht, was der echte Lauf tut', async () => {
    const { ctx, aufrufe } = ctxMit(['kolonne']);
    ctx.dryRun = true;
    await getStepHandler('query')!(
      { type: 'query', query: 'SELECT ${params.kolonne}::text AS k' } as never,
      ctx
    );
    const select = aufrufe.find((a) => a.text.startsWith('SELECT $1'))!;
    expect(select.values).toEqual([null]);
  });
});
