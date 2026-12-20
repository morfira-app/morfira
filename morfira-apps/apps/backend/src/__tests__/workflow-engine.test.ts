import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { WorkflowStep } from '@morfira/zod-schemas';

const queryMock = vi.fn();
const runActionMock = vi.fn();
const createChatMessageMock = vi.fn();
const sendToUserMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({
  runAction: runActionMock,
  LAUF_FEHLER: Symbol('laufFehler'),
}));
vi.mock('../services/ai/llm-client.js', () => ({ createChatMessage: createChatMessageMock }));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: sendToUserMock }));

const { startWorkflow } = await import('../services/workflows/engine.js');
const { matchesEventPattern } = await import('../services/workflows/event-bus.js');
const { runWithConcurrency } = await import('../services/workflows/parallel-run.js');

/** Mocks the pool so a workflow loads `config` and run/step bookkeeping (+ notify insert) succeed. */
function primeConfig(config: unknown) {
  let stepId = 200;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string) => {
    if (/SELECT config FROM app\.workflow/.test(text)) return { rows: [{ config }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run_step/.test(text))
      return { rows: [{ id: ++stepId }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run\b/.test(text)) return { rows: [{ id: 1 }], rowCount: 1 };
    if (/INSERT INTO app\.application_notification/.test(text)) {
      return { rows: [{ id: 55, created_at: new Date('2026-06-10T00:00:00Z') }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 }; // UPDATEs
  });
}

function primePool(steps: Array<Partial<WorkflowStep> & { type: string }>) {
  primeConfig({ steps });
}

function textMessage(text: string) {
  // Provider-neutral chat result (G2 facade contract).
  return { text };
}

function run() {
  return startWorkflow(1, { startedBy: 'admin' });
}

beforeEach(() => {
  runActionMock.mockReset();
  createChatMessageMock.mockReset();
  sendToUserMock.mockReset();
});

describe('workflow engine', () => {
  it('runs an invoke_action step against the target app (admin, events suppressed)', async () => {
    runActionMock.mockResolvedValue({ runId: 9, status: 'success', vars: { out: 1 }, events: [] });
    primePool([{ type: 'invoke_action', targetAppId: 2, actionId: 7, resultKey: 'r' }]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['r']).toEqual({ out: 1 });
    const [appId, actionId, opts] = runActionMock.mock.calls[0]!;
    expect(appId).toBe(2);
    expect(actionId).toBe(7);
    expect(opts.suppressWorkflowEvents).toBe(true);
    expect(opts.isAdmin).toBe(true);
  });

  it('fails the workflow when an invoked action fails (onError abort)', async () => {
    runActionMock.mockResolvedValue({
      runId: 9,
      status: 'error',
      vars: {},
      events: [],
      error: 'boom',
    });
    primePool([{ type: 'invoke_action', targetAppId: 2, actionId: 7, onError: 'abort' }]);

    const result = await run();

    expect(result.status).toBe('error');
    expect(result.error).toContain('boom');
  });

  it('retries a failing invoke_action then succeeds', async () => {
    runActionMock
      .mockResolvedValueOnce({ runId: 1, status: 'error', vars: {}, events: [], error: 'x' })
      .mockResolvedValueOnce({ runId: 2, status: 'success', vars: {}, events: [] });
    primePool([
      { type: 'invoke_action', targetAppId: 2, actionId: 7, onError: 'retry', retryMax: 2 },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(runActionMock).toHaveBeenCalledTimes(2);
  });

  it('stops gracefully on a false condition and never reaches later steps', async () => {
    primePool([
      { type: 'condition', left: 'a', operator: '==', right: 'b', onFalse: 'stop' },
      { type: 'set_variable', key: 'REACHED', value: 'yes' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['REACHED']).toBeUndefined();
    expect(runActionMock).not.toHaveBeenCalled();
  });

  it('resolves vars across set_variable and condition', async () => {
    primePool([
      { type: 'set_variable', key: 'X', value: '5' },
      { type: 'condition', left: '${vars.X}', operator: '==', right: '5', onFalse: 'stop' },
      { type: 'set_variable', key: 'REACHED', value: 'yes' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['REACHED']).toBe('yes');
  });

  it('set_variable passes a whole record on, not its text (ADR 0620)', async () => {
    primePool([
      { type: 'set_variable', key: 'liste', value: 'x' },
      { type: 'set_variable', key: 'kopie', value: '${vars.liste}' },
    ]);
    const erst = await run();
    // Text stays text …
    expect(erst.vars['kopie']).toBe('x');

    primePool([{ type: 'set_variable', key: 'kopie', value: '${vars.zeile}' }]);
    const dann = await startWorkflow(1, {
      startedBy: 'admin',
      initialVars: { zeile: { id: 'a', posten: [1, 2] } },
    });
    // … a record stays a record.
    expect(dann.vars['kopie']).toEqual({ id: 'a', posten: [1, 2] });
  });

  it('aborts invoke_workflow that re-enters the running workflow (cycle guard)', async () => {
    primePool([{ type: 'invoke_workflow', workflowId: 1, onError: 'abort' }]);

    const result = await run();

    expect(result.status).toBe('error');
    expect(result.error).toContain('cycle');
  });

  it('runs an ai_completion step and stores the reply under resultKey', async () => {
    createChatMessageMock.mockResolvedValue(textMessage('Hallo Welt'));
    primePool([{ type: 'ai_completion', prompt: 'Sag Hallo', resultKey: 'reply' }]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['reply']).toBe('Hallo Welt');
    expect(createChatMessageMock).toHaveBeenCalledTimes(1);
  });

  it('persists a notify step and pushes it via SSE', async () => {
    primePool([
      { type: 'notify', targetAppId: 3, recipient: 'bob', level: 'success', title: 'Done' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    const [user, event, payload] = sendToUserMock.mock.calls[0]!;
    expect(user).toBe('bob');
    expect(event).toBe('notification');
    expect(payload).toMatchObject({ id: 55, appId: 3, level: 'success', title: 'Done' });
  });

  it('runs parallel branches concurrently and merges results under each resultKey', async () => {
    runActionMock.mockImplementation(async (_appId: number, actionId: number) => ({
      runId: actionId,
      status: 'success',
      vars: { v: actionId },
      events: [],
    }));
    primePool([
      {
        type: 'parallel',
        branches: [
          { targetAppId: 2, actionId: 10, resultKey: 'a' },
          { targetAppId: 3, actionId: 20, resultKey: 'b' },
        ],
      },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['a']).toEqual({ v: 10 });
    expect(result.vars['b']).toEqual({ v: 20 });
    expect(runActionMock).toHaveBeenCalledTimes(2);
  });

  it('fails the workflow when a parallel branch fails', async () => {
    runActionMock.mockImplementation(async (_appId: number, actionId: number) =>
      actionId === 20
        ? { runId: 20, status: 'error', vars: {}, events: [], error: 'branch boom' }
        : { runId: actionId, status: 'success', vars: {}, events: [] }
    );
    primePool([
      {
        type: 'parallel',
        onError: 'abort',
        branches: [
          { targetAppId: 2, actionId: 10 },
          { targetAppId: 3, actionId: 20 },
        ],
      },
    ]);

    const result = await run();

    expect(result.status).toBe('error');
    expect(result.error).toContain('boom');
  });

  it('follows the true edge when ai_condition decides yes', async () => {
    createChatMessageMock.mockResolvedValue(textMessage('JA'));
    primeConfig({
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        {
          type: 'ai_condition',
          id: 'n0',
          position: { x: 0, y: 100 },
          question: 'Gut?',
          resultKey: 'd',
        },
        { type: 'set_variable', id: 'n1', position: { x: 0, y: 200 }, key: 'YES', value: '1' },
        { type: 'set_variable', id: 'n2', position: { x: 0, y: 300 }, key: 'NO', value: '1' },
      ],
      edges: [
        { id: 'e0', source: 'start', target: 'n0' },
        { id: 'e1', source: 'n0', target: 'n1', sourceHandle: 'true' },
        { id: 'e2', source: 'n0', target: 'n2', sourceHandle: 'false' },
      ],
    });

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['d']).toBe(true);
    expect(result.vars['YES']).toBe('1');
    expect(result.vars['NO']).toBeUndefined();
  });
});

describe('runWithConcurrency (parallel step helper)', () => {
  it('preserves input order and caps simultaneous executions', async () => {
    let active = 0;
    let maxActive = 0;
    const out = await runWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(maxActive).toBeLessThanOrEqual(2);
  });

  it('rejects on the first failure (join semantics)', async () => {
    await expect(
      runWithConcurrency([1, 2, 3], 3, async (n) => {
        if (n === 2) throw new Error('branch failed');
        return n;
      })
    ).rejects.toThrow('branch failed');
  });
});

describe('matchesEventPattern', () => {
  it('matches exact, wildcard and global; rejects mismatches', () => {
    expect(matchesEventPattern('action:completed', 'action:completed')).toBe(true);
    expect(matchesEventPattern('action:*', 'action:completed')).toBe(true);
    expect(matchesEventPattern('*', 'anything')).toBe(true);
    expect(matchesEventPattern('action:failed', 'action:completed')).toBe(false);
    expect(matchesEventPattern('order:*', 'action:completed')).toBe(false);
  });
});
