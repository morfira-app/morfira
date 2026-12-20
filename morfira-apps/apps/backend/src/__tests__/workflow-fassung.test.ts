import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * A waiting run keeps its version (ADR 0418): on first pausing
 * it holds on to the configuration, on resuming it uses it — a rebuild of the workflow in between
 * does not affect it. Runs from before (without a version) take the current one.
 */

let workflowConfig: unknown;
let gehalten: unknown = null;
let resumeState: unknown = null;

const fassung = (danach: string) => ({
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 } },
    { id: 'n1', type: 'approval', position: { x: 0, y: 100 } },
    { id: 'n2', type: 'set_variable', key: danach, value: '1', position: { x: 0, y: 200 } },
  ],
  edges: [
    { id: 'e0', source: 'start', target: 'n1', sourceHandle: 'out' },
    { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'approved' },
  ],
});

const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (/SELECT config FROM app\.workflow WHERE id/.test(sql)) {
    return { rows: [{ config: workflowConfig }], rowCount: 1 };
  }
  if (/SELECT r\.config AS fassung FROM app\.workflow_run r/.test(sql)) {
    return { rows: [{ fassung: gehalten }], rowCount: 1 };
  }
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return { rows: [{ id: 6 }], rowCount: 1 };
  if (/SET status = 'waiting', resume_state = \$1/.test(sql)) {
    resumeState = JSON.parse(String(params[0]));
    gehalten = gehalten ?? JSON.parse(String(params[4]));
    return { rows: [], rowCount: 1 };
  }
  if (
    /SELECT workflow_id, status, resume_state, started_by(, verantwortlich)? FROM app\.workflow_run/.test(
      sql
    )
  ) {
    return {
      rows: [{ workflow_id: 1, status: 'waiting', resume_state: resumeState, started_by: 'b' }],
      rowCount: 1,
    };
  }
  return { rows: [], rowCount: 1 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { startWorkflow, resumeWorkflowRun } = await import('../services/workflows/engine.js');

beforeEach(() => {
  gehalten = null;
  resumeState = null;
});

describe('Fassung eines wartenden Laufs (ADR 0418)', () => {
  it('setzt mit der Fassung fort, mit der er pausierte — nicht mit der umgebauten', async () => {
    workflowConfig = fassung('alt');
    expect((await startWorkflow(1, { startedBy: 'b' })).status).toBe('waiting');
    workflowConfig = fassung('neu'); // the workflow is rebuilt while the run waits
    const r = await resumeWorkflowRun(6, 'approved', 'chef');
    expect(r.vars).toHaveProperty('alt');
    expect(r.vars).not.toHaveProperty('neu');
  });

  it('ein Lauf ohne gehaltene Fassung (von vorher) nimmt die aktuelle', async () => {
    workflowConfig = fassung('alt');
    await startWorkflow(1, { startedBy: 'b' });
    gehalten = null;
    workflowConfig = fassung('neu');
    const r = await resumeWorkflowRun(6, 'approved', 'chef');
    expect(r.vars).toHaveProperty('neu');
  });
});
