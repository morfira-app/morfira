import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';
import type { ActionStep } from '@morfira/zod-schemas';

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
const releaseMock = vi.fn();
const connectMock = vi.fn(async () => ({ query: clientQueryMock, release: releaseMock }));

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { runAction } = await import('../services/actions/engine.js');
const { runInDatenLauf } = await import('../services/records/daten-lauf.js');

function buildContext(): ContextTree {
  return {
    sys: {
      LOCALE: 'de',
      CURRENT_DATE: '2026-06-06',
      CURRENT_TIME: '00:00:00',
      CURRENT_DATETIME: '2026-06-06T00:00:00Z',
      CURRENT_YEAR: '2026',
      CURRENT_MONTH: '06',
      CURRENT_DAY: '06',
      CURRENT_TIMESTAMP: 0,
      TODAY: '2026-06-06',
      NOW: '2026-06-06T00:00:00Z',
      USER: 'admin',
    },
    user: {
      USERNAME: 'admin',
      DISPLAY_NAME: 'Admin',
      USER_ID: 1,
      DOMAIN: 'morfira',
      ROLES: ['admin'],
      IS_ADMIN: true,
      IS_SUPERADMIN: false,
    },
    app: { APP_ID: 1, APP_NAME: 'Demo' },
    page: { PAGE_ID: 5, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  };
}

/** Routes bookkeeping queries on the pool; `steps` is the action config returned by the SELECT. */
function primePool(steps: Array<Partial<ActionStep> & { type: string }>) {
  let runStepId = 100;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string) => {
    if (/SELECT config FROM app\.application_action/.test(text)) {
      return { rows: [{ config: { steps } }], rowCount: 1 };
    }
    if (/INSERT INTO app\.application_action_run_step/.test(text)) {
      return { rows: [{ id: ++runStepId }], rowCount: 1 };
    }
    if (/INSERT INTO app\.application_action_run\b/.test(text)) {
      return { rows: [{ id: 1 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 }; // UPDATEs
  });
}

/** Primes the pool with an explicit graph config (`{ nodes, edges }`). */
function primePoolGraph(
  nodes: Array<Record<string, unknown>>,
  edges: Array<Record<string, unknown>>
) {
  let runStepId = 100;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string) => {
    if (/SELECT config FROM app\.application_action/.test(text)) {
      return { rows: [{ config: { nodes, edges } }], rowCount: 1 };
    }
    if (/INSERT INTO app\.application_action_run_step/.test(text)) {
      return { rows: [{ id: ++runStepId }], rowCount: 1 };
    }
    if (/INSERT INTO app\.application_action_run\b/.test(text)) {
      return { rows: [{ id: 1 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });
}

function run() {
  return runAction(1, 1, {
    context: buildContext(),
    isAdmin: true,
    username: 'admin',
    input: {},
  });
}

beforeEach(() => {
  releaseMock.mockReset();
  connectMock.mockClear();
  clientQueryMock.mockReset();
  clientQueryMock.mockImplementation(async (text: string) => {
    if (/^\s*(BEGIN|COMMIT|ROLLBACK|SELECT set_config|SET LOCAL TIME ZONE)/.test(text))
      return { rows: [], rowCount: 0 };
    return { rows: [{ n: 1 }], rowCount: 1 };
  });
});

describe('action engine', () => {
  it('runs steps sequentially and exposes outputs as vars', async () => {
    primePool([
      { type: 'set_variable', key: 'GREETING', value: 'hello' },
      { type: 'query', query: 'SELECT 1 AS n', resultKey: 'firstRows' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['GREETING']).toBe('hello');
    expect(result.vars['firstRows']).toEqual([{ n: 1 }]);
    expect(clientQueryMock).toHaveBeenCalledWith('SELECT 1 AS n', []);
    expect(releaseMock).toHaveBeenCalledOnce();
  });

  it('resolves prior vars inside later steps via the vars scope', async () => {
    primePool([
      { type: 'set_variable', key: 'X', value: '5' },
      { type: 'condition', left: '${vars.X}', operator: '==', right: '5', onFalse: 'stop' },
      { type: 'set_variable', key: 'REACHED', value: 'yes' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['REACHED']).toBe('yes');
  });

  it('rolls back and reports error when a step aborts', async () => {
    clientQueryMock.mockImplementation(async (text: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK|SELECT set_config|SET LOCAL TIME ZONE)/.test(text))
        return { rows: [], rowCount: 0 };
      throw new Error('boom');
    });
    primePool([{ type: 'query', query: 'SELECT 1', resultKey: 'r', onError: 'abort' }]);

    const result = await run();

    expect(result.status).toBe('error');
    expect(result.error).toContain('boom');
    expect(clientQueryMock).toHaveBeenCalledWith('ROLLBACK');
  });

  it('continues past a failing step when onError is skip', async () => {
    clientQueryMock.mockImplementation(async (text: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK|SELECT set_config|SET LOCAL TIME ZONE)/.test(text))
        return { rows: [], rowCount: 0 };
      throw new Error('boom');
    });
    primePool([
      { type: 'query', query: 'SELECT 1', resultKey: 'r', onError: 'skip' },
      { type: 'set_variable', key: 'AFTER', value: 'ok' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['AFTER']).toBe('ok');
    expect(clientQueryMock).toHaveBeenCalledWith('COMMIT');
  });

  it('leaves an error envelope under resultKey when a step is skipped (ADR 0373)', async () => {
    // Before, `r` stayed empty: `${vars.r.error}` stayed in place as a placeholder, and an error branch on
    // `${vars.r.ok}` only worked by chance.
    clientQueryMock.mockImplementation(async (text: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK|SELECT set_config|SET LOCAL TIME ZONE)/.test(text))
        return { rows: [], rowCount: 0 };
      throw new Error('boom');
    });
    primePool([
      { type: 'query', query: 'SELECT 1', resultKey: 'r', onError: 'skip' },
      { type: 'set_variable', key: 'GRUND', value: '${vars.r.error}' },
      { type: 'condition', left: '${vars.r.ok}', operator: '==', right: 'false', onFalse: 'stop' },
      { type: 'set_variable', key: 'FEHLERZWEIG', value: 'ja' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['r']).toEqual({ ok: false, error: 'boom' });
    expect(result.vars['GRUND']).toBe('boom');
    expect(result.vars['FEHLERZWEIG']).toBe('ja');
  });

  it('stops gracefully when a condition is false', async () => {
    primePool([
      { type: 'condition', left: 'a', operator: '==', right: 'b', onFalse: 'stop' },
      { type: 'set_variable', key: 'REACHED', value: 'yes' },
    ]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['REACHED']).toBeUndefined();
  });

  it('follows the false branch of a condition node (graph model)', async () => {
    // start → cond; cond --true--> yes (sets YES), cond --false--> no (sets NO). 'a' == 'b' is false.
    primePoolGraph(
      [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        {
          type: 'condition',
          id: 'cond',
          position: { x: 0, y: 1 },
          left: 'a',
          operator: '==',
          right: 'b',
        },
        { type: 'set_variable', id: 'yes', position: { x: 0, y: 2 }, key: 'YES', value: 'hit' },
        { type: 'set_variable', id: 'no', position: { x: 1, y: 2 }, key: 'NO', value: 'hit' },
      ],
      [
        { id: 'e0', source: 'start', target: 'cond', sourceHandle: 'out' },
        { id: 'e1', source: 'cond', target: 'yes', sourceHandle: 'true' },
        { id: 'e2', source: 'cond', target: 'no', sourceHandle: 'false' },
      ]
    );

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.vars['NO']).toBe('hit');
    expect(result.vars['YES']).toBeUndefined();
  });

  it('collects emit_event steps for the frontend bus', async () => {
    primePool([{ type: 'emit_event', eventName: 'reload' }]);

    const result = await run();

    expect(result.status).toBe('success');
    expect(result.events).toEqual([{ eventName: 'reload' }]);
  });

  it('persists a notify step inside the run transaction', async () => {
    clientQueryMock.mockImplementation(async (text: string) => {
      if (/^\s*(BEGIN|COMMIT|ROLLBACK|SELECT set_config|SET LOCAL TIME ZONE)/.test(text))
        return { rows: [], rowCount: 0 };
      if (/INSERT INTO app\.application_notification/.test(text)) {
        return { rows: [{ id: 42, created_at: new Date('2026-06-07T00:00:00Z') }], rowCount: 1 };
      }
      return { rows: [{ n: 1 }], rowCount: 1 };
    });
    primePool([{ type: 'notify', level: 'success', title: 'Done' }]);

    const result = await run();

    expect(result.status).toBe('success');
    const insert = clientQueryMock.mock.calls.find((c) =>
      /INSERT INTO app\.application_notification/.test(c[0] as string)
    );
    expect(insert).toBeDefined();
  });

  it('trägt den KI-Lauf in die Transaktion — auch durch die eigene Kostenklammer der Aktion (ADR 0251)', async () => {
    clientQueryMock.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    primePool([{ type: 'set_variable', key: 'X', value: '1' }]);

    await runInDatenLauf(5, () => run());
    const texte = clientQueryMock.mock.calls.map((c) => String(c[0]));
    const begin = texte.indexOf('BEGIN');
    // Run and proof (ADR 0420) in the same statement — the proof as a bound value.
    expect(texte[begin + 1]).toBe(
      "SELECT set_config('morfira.nachweis', $1, true), set_config('morfira.run', '5', true) || set_config('morfira.workflow_run', '', true)"
    );

    clientQueryMock.mockClear();
    primePool([{ type: 'set_variable', key: 'X', value: '1' }]);
    await run();
    expect(clientQueryMock.mock.calls.map((c) => String(c[0]))).toContain(
      "SELECT set_config('morfira.nachweis', $1, true), set_config('morfira.run', '', true) || set_config('morfira.workflow_run', '', true)"
    );
  });
});
