import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A workflow that listens to an event it emits itself no longer runs endlessly (README limitation,
 * fixed 2026-12): the depth of the event chain travels in the async context of a run, and the
 * trigger layer starts no run beyond `MAX_EVENT_CHAIN`. Real engine and trigger layer, mocked
 * database.
 */

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    connect: vi.fn(async () => ({ query: clientQueryMock, release: vi.fn() })),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const loggerError = vi.fn();
vi.mock('../logger.js', async (orig) => {
  const echt = await orig<typeof import('../logger.js')>();
  return { ...echt, logger: { ...echt.logger, error: (...a: unknown[]) => loggerError(...a) } };
});

const { initWorkflowTriggers, stopWorkflowTriggers } =
  await import('../services/workflows/triggers.js');
const {
  emitWorkflowEvent,
  eventChainDepth,
  inEventChain,
  MAX_EVENT_CHAIN,
  subscribeWorkflowEvents,
} = await import('../services/workflows/event-bus.js');

const SELBST = { steps: [{ type: 'emit_event', eventName: 'probe:ping' }] };
let runId = 100;

function datenbank(sql: string) {
  const antwort = (rows: unknown[] = [], rowCount = rows.length) =>
    Promise.resolve({ rows, rowCount });
  if (sql.includes('FROM app.workflow_subscription')) {
    return antwort([{ workflow_id: 3, event_pattern: 'probe:ping', filter_config: {} }]);
  }
  if (/SELECT config FROM app\.workflow\b/.test(sql)) return antwort([{ config: SELBST }]);
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return antwort([{ id: 1 }]);
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return antwort([{ id: ++runId }]);
  if (/UPDATE app\.workflow_run\b/.test(sql)) return antwort([], 1);
  return antwort([], 0);
}

const gestartet = () =>
  queryMock.mock.calls.filter(
    ([sql]) => typeof sql === 'string' && /INSERT INTO app\.workflow_run\b/.test(sql)
  ).length;

beforeEach(() => {
  queryMock.mockReset().mockImplementation(datenbank);
  clientQueryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  loggerError.mockReset();
});
afterAll(() => stopWorkflowTriggers());

describe('event chain', () => {
  it('stamps an event with the depth of the run that emits it', () => {
    const seen: Array<number | undefined> = [];
    const off = subscribeWorkflowEvents((e) => seen.push(e.chain));
    emitWorkflowEvent('probe:aussen', {});
    inEventChain(4, () => {
      expect(eventChainDepth()).toBe(4);
      emitWorkflowEvent('probe:innen', {});
    });
    off();
    expect(seen).toEqual([undefined, 4]);
  });

  it('stops a workflow that triggers itself after MAX_EVENT_CHAIN runs, and says so', async () => {
    initWorkflowTriggers();
    emitWorkflowEvent('probe:ping', {});
    await vi.waitFor(() => expect(loggerError).toHaveBeenCalled(), { timeout: 5000 });
    // Give a runaway chain the chance to go on — it must not.
    await new Promise((r) => setTimeout(r, 100));
    expect(gestartet()).toBe(MAX_EVENT_CHAIN);
    expect(loggerError.mock.calls[0]![0]).toMatchObject({
      workflowId: 3,
      event: 'probe:ping',
      depth: MAX_EVENT_CHAIN + 1,
    });
  });
});
