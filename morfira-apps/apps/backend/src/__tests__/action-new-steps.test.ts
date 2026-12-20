import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PoolClient } from 'pg';
import {
  actionInvokeStepSchema,
  forEachStepSchema,
  importFileStepSchema,
  logStepSchema,
  saveResourceStepSchema,
  tryStepSchema,
} from '@morfira/zod-schemas';

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const createChatMessage = vi.fn();
vi.mock('../services/ai/llm-client.js', () => ({ createChatMessage }));

// Register the core + new handlers (side-effect imports).
await import('../services/actions/steps.js');
await import('../services/actions/steps-ai.js');
await import('../services/actions/steps-orchestration.js');
await import('../services/actions/steps-files.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
type StepContext = import('../services/actions/types.js').StepContext;

function makeCtx(vars: Record<string, unknown> = {}, clientQuery = vi.fn()): StepContext {
  const context = buildSystemContextTree({ appId: 1, username: 'tester' });
  context.vars = vars;
  return {
    context,
    vars,
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client: { query: clientQuery } as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

/** Helper: a legacy `{ steps }` config row for `loadSubAction` (normalized to a graph). */
function subActionRow(steps: Array<Record<string, unknown>>) {
  return { rows: [{ config: { steps } }] };
}

beforeEach(() => {
  poolQuery.mockReset();
  createChatMessage.mockReset();
});

describe('log step', () => {
  it('resolves the message and returns it', async () => {
    const ctx = makeCtx({ n: 5 });
    const step = logStepSchema.parse({ type: 'log', level: 'warn', message: 'count=${vars.n}' });
    const out = await getStepHandler('log')!(step, ctx);
    expect(out.output).toEqual({ message: 'count=5', level: 'warn' });
  });
});

describe('ai_generate step', () => {
  it('calls the chat client and returns the trimmed reply as output', async () => {
    createChatMessage.mockResolvedValue({ text: '  Hallo Welt  ' });
    const ctx = makeCtx({ name: 'Welt' });
    const step = { type: 'ai_generate', prompt: 'Gruß an ${vars.name}', resultKey: 'answer' };
    const out = await getStepHandler('ai_generate')!(step as never, ctx);
    expect(createChatMessage).toHaveBeenCalledOnce();
    // The generated text IS the step output — the engine then stores result.output under resultKey,
    // so a later step can consume "${vars.answer}". (A {length} object would clobber the text.)
    expect(out.output).toBe('Hallo Welt');
  });

  it('does not call the LLM in dry-run', async () => {
    const ctx = makeCtx();
    ctx.dryRun = true;
    const step = { type: 'ai_generate', prompt: 'x', resultKey: 'a' };
    await getStepHandler('ai_generate')!(step as never, ctx);
    expect(createChatMessage).not.toHaveBeenCalled();
  });
});

describe('invoke_action step', () => {
  it('rejects a cycle (target already on the call stack)', async () => {
    const ctx = makeCtx();
    ctx.invokeStack = [1, 5];
    const step = actionInvokeStepSchema.parse({ type: 'invoke_action', actionId: 5 });
    await expect(getStepHandler('invoke_action')!(step, ctx)).rejects.toThrow(/cycle/);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('runs the sub-action inline on the shared vars', async () => {
    poolQuery.mockResolvedValueOnce(
      subActionRow([{ type: 'set_variable', key: 'fromSub', value: 'ok' }])
    );
    const ctx = makeCtx();
    const step = actionInvokeStepSchema.parse({ type: 'invoke_action', actionId: 9 });
    const out = await getStepHandler('invoke_action')!(step, ctx);
    expect(ctx.vars['fromSub']).toBe('ok');
    expect(out.output).toEqual({ invoked: 9 });
    expect(ctx.invokeStack).toEqual([1]); // popped again
  });
});

describe('for_each step', () => {
  it('runs the sub-action once per row (shared scope, single load)', async () => {
    poolQuery.mockResolvedValueOnce(
      subActionRow([{ type: 'set_variable', key: 'seen', value: '${vars.item}' }])
    );
    const ctx = makeCtx({ rows: ['a', 'b', 'c'] });
    const step = forEachStepSchema.parse({
      type: 'for_each',
      sourceKey: 'rows',
      actionId: 9,
      itemVar: 'item',
    });
    const out = await getStepHandler('for_each')!(step, ctx);
    expect(out.output).toEqual({ iterations: 3 });
    expect(ctx.vars['seen']).toBe('c'); // last iteration won the shared var
    expect(poolQuery).toHaveBeenCalledOnce(); // loaded once, not per row
  });

  it('sammelt gescheiterte Zeilen, statt den ganzen Lauf zu kippen', async () => {
    // Two rows, the second fails: a `transform` on a missing variable throws.
    // The sub-action reads `item.zeilen` (dot path): the first row brings it along, the second does not.
    poolQuery.mockResolvedValue(
      subActionRow([
        { type: 'transform', sourceKey: 'item.zeilen', resultKey: 'x', operations: [] },
      ])
    );
    const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
    const ctx = makeCtx({ rows: [{ zeilen: [{ a: 1 }] }, { nix: true }] }, clientQuery);
    const step = forEachStepSchema.parse({
      type: 'for_each',
      sourceKey: 'rows',
      actionId: 9,
      onItemError: 'collect',
      errorKey: 'failed',
    });

    const out = await getStepHandler('for_each')!(step, ctx);
    expect(out.output).toEqual({ iterations: 2, failed: 1 });
    const failed = ctx.vars['failed'] as Array<{ item: unknown; error: string }>;
    expect(failed).toHaveLength(1);
    expect(failed[0]?.item).toEqual({ nix: true });

    // What matters: one SAVEPOINT per row, and the failed one is rolled back. Without that the
    // transaction would be abort-only and the COMMIT would discard the successful row as well.
    const sql = clientQuery.mock.calls.map((c) => String(c[0]));
    expect(sql.filter((q) => q.startsWith('SAVEPOINT'))).toHaveLength(2);
    expect(sql.some((q) => q.startsWith('ROLLBACK TO SAVEPOINT'))).toBe(true);
    expect(sql.some((q) => q.startsWith('RELEASE SAVEPOINT'))).toBe(true);
  });

  it('throws when the source var is not an array', async () => {
    const ctx = makeCtx({ rows: 'nope' });
    const step = forEachStepSchema.parse({ type: 'for_each', sourceKey: 'rows', actionId: 9 });
    await expect(getStepHandler('for_each')!(step, ctx)).rejects.toThrow(/not an array/);
  });
});

describe('try step', () => {
  it('takes the success branch and releases the savepoint', async () => {
    poolQuery.mockResolvedValueOnce(
      subActionRow([{ type: 'set_variable', key: 'ok', value: '1' }])
    );
    const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
    const ctx = makeCtx({}, clientQuery);
    const step = tryStepSchema.parse({ type: 'try', actionId: 9 });
    const out = await getStepHandler('try')!(step, ctx);
    expect(out.branch).toBe('success');
    expect(ctx.vars['ok']).toBe('1');
    const sql = clientQuery.mock.calls.map((c) => String(c[0]));
    expect(sql.some((s) => s.startsWith('SAVEPOINT'))).toBe(true);
    expect(sql.some((s) => s.startsWith('RELEASE SAVEPOINT'))).toBe(true);
  });

  it('rolls back to the savepoint and branches to error on failure', async () => {
    // transform over a non-existent source var throws inside the sub-action.
    poolQuery.mockResolvedValueOnce(
      subActionRow([{ type: 'transform', sourceKey: 'missing', resultKey: 'x', operations: [] }])
    );
    const clientQuery = vi.fn().mockResolvedValue({ rows: [] });
    const ctx = makeCtx({}, clientQuery);
    const step = tryStepSchema.parse({ type: 'try', actionId: 9, errorKey: 'err' });
    const out = await getStepHandler('try')!(step, ctx);
    expect(out.branch).toBe('error');
    // Since the row tools, the message names both permitted shapes (array or object).
    expect(String(ctx.vars['err'])).toMatch(/neither an array of rows/);
    const sql = clientQuery.mock.calls.map((c) => String(c[0]));
    expect(sql.some((s) => s.startsWith('ROLLBACK TO SAVEPOINT'))).toBe(true);
  });
});

describe('import_file step', () => {
  it('parses without writing in dry-run', async () => {
    const ctx = makeCtx({ csv: 'a,b\n1,2' });
    ctx.dryRun = true;
    const step = importFileStepSchema.parse({
      type: 'import_file',
      collection: 'c',
      format: 'csv',
      sourceKey: 'csv',
    });
    const out = await getStepHandler('import_file')!(step, ctx);
    expect(out.output).toMatchObject({ would: 'import_file', records: 1 });
  });

  it('throws when the source var is not a string', async () => {
    const ctx = makeCtx({ csv: 123 });
    const step = importFileStepSchema.parse({
      type: 'import_file',
      collection: 'c',
      format: 'csv',
      sourceKey: 'csv',
    });
    await expect(getStepHandler('import_file')!(step, ctx)).rejects.toThrow(/not a string/);
  });
});

describe('save_resource step', () => {
  it('throws when no artifact exists in the run', async () => {
    const ctx = makeCtx();
    const step = saveResourceStepSchema.parse({ type: 'save_resource' });
    await expect(getStepHandler('save_resource')!(step, ctx)).rejects.toThrow(/no export artifact/);
  });
});
