import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const resumeMock = vi.fn();
vi.mock('../services/workflows/engine.js', () => ({
  resumeWorkflowRun: resumeMock,
  startWorkflow: vi.fn(),
}));

const { createSolverJob, claimSolverJob, hashToken, assertOpenJob } =
  await import('../services/solver/jobs.js');
const { reapOverdueSolverJobs } = await import('../services/solver/reaper.js');
const { resultFromAssignment } = await import('../services/solver/run.js');
const { applyResumeOutput } = await import('../services/workflows/resume-output.js');

/**
 * The machine wait point (ADR 0151).
 *
 * The existing wait point is triggered by a signed-in human; a service has no
 * user. What replaces it — a one-time token per job — carries the entire authorization of this
 * path. That is why what is checked here is not that it “works”, but that it **cannot do
 * more than intended**: one run, once, within the deadline.
 */

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  resumeMock.mockReset().mockResolvedValue({ runId: 1, status: 'success', vars: {} });
});

describe('Rückruf-Token', () => {
  it('stores only the digest — never the token itself', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 7 }], rowCount: 1 });
    const { token } = await createSolverJob({
      appId: 1,
      modelName: 'auswahl',
      structureHash: 'h',
      engine: 'milp',
      seed: 42,
      timeBudgetMs: 1000,
    });

    const params = queryMock.mock.calls[0]![1] as unknown[];
    expect(params).toContain(hashToken(token));
    expect(params, 'das Klartext-Token darf die Datenbank nie sehen').not.toContain(token);
  });

  it('is long enough to be unguessable', async () => {
    queryMock.mockResolvedValue({ rows: [{ id: 7 }], rowCount: 1 });
    const { token } = await createSolverJob({
      appId: 1,
      modelName: 'a',
      structureHash: 'h',
      engine: 'milp',
      seed: 1,
      timeBudgetMs: 1000,
    });
    expect(token.length).toBeGreaterThanOrEqual(40);
  });

  it('claims atomically — the used-check is in the UPDATE, not a prior SELECT', async () => {
    // Two simultaneous callbacks would otherwise both continue the run. The test checks the
    // condition in the SQL, because a mocked pool cannot show the concurrency itself.
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
    await claimSolverJob(7, 'geheim');
    const sql = String(queryMock.mock.calls[0]![0]);
    expect(sql).toMatch(/^\s*UPDATE/);
    expect(sql).toContain('callback_used = false');
    expect(sql).toContain("status IN ('queued', 'running')");
    // The fingerprint is compared, not the token.
    expect(queryMock.mock.calls[0]![1]).toContain(hashToken('geheim'));
  });

  it('treats unknown, spent and wrong-token alike', () => {
    // Nobody should learn from the answer which of the three cases is present.
    expect(() => assertOpenJob(null, 7)).toThrow(/is not open/);
  });
});

describe('Fristen-Wächter', () => {
  it('resumes the waiting run with a reason instead of leaving it hanging', async () => {
    queryMock.mockResolvedValue({
      rows: [
        {
          id: 3,
          app_id: 1,
          model_name: 'auswahl',
          engine: 'cp_sat',
          seed: 42,
          time_budget_ms: 5000,
          run_id: 99,
          result_key: 'plan',
          status: 'expired',
          callback_used: true,
          expires_at: new Date().toISOString(),
        },
      ],
      rowCount: 1,
    });

    const anzahl = await reapOverdueSolverJobs();
    expect(anzahl).toBe(1);
    expect(resumeMock).toHaveBeenCalledTimes(1);

    const [runId, , , payload] = resumeMock.mock.calls[0]!;
    expect(runId).toBe(99);
    expect((payload as { metrics: { status: string } }).metrics.status).toBe('expired');
    expect((payload as { error: string }).error).toMatch(/did not answer/);
  });

  it('skips jobs without a waiting run instead of failing', async () => {
    queryMock.mockResolvedValue({
      rows: [{ id: 4, run_id: null, engine: 'milp', seed: 1, time_budget_ms: 100 }],
      rowCount: 1,
    });
    await expect(reapOverdueSolverJobs()).resolves.toBe(1);
    expect(resumeMock).not.toHaveBeenCalled();
  });
});

describe('Wohin das Ergebnis geschrieben wird', () => {
  it('uses the node resultKey — never a key from the service answer', () => {
    // Otherwise a manipulated answer could overwrite any run variable.
    const vars: Record<string, unknown> = { geheim: 'unberuehrt' };
    applyResumeOutput(
      vars,
      { type: 'solve', resultKey: 'plan' },
      {
        rows: [],
        resultKey: 'geheim',
        metrics: { status: 'optimal' },
      }
    );
    expect(vars['plan']).toBeDefined();
    expect(vars['geheim']).toBe('unberuehrt');
  });

  it('stays a no-op for a solve node without a result key', () => {
    const vars: Record<string, unknown> = {};
    applyResumeOutput(vars, { type: 'solve' }, { rows: [] });
    expect(Object.keys(vars)).toEqual([]);
  });
});

/**
 * E7 — what happens to a run whose time runs out.
 *
 * Decided: **take over the best known solution**. A solver that runs out of time often has
 * a good, feasible assignment; discarding it would be waste. But it can also end up
 * empty-handed — and then “best known solution” is a misleading phrase for
 * “none”. That is why Apps recomputes instead of believing the service's word.
 */
describe('E7 — Zeit abgelaufen', () => {
  const STRUKTUR = {
    parameters: [
      { key: 'items', kind: 'rows', required: true, fields: { id: 'text', cost: 'number' } },
    ],
    variables: [{ key: 'take', kind: 'binary', over: ['items'], min: 0, max: 1 }],
    constraints: [
      {
        name: 'genau_einer',
        form: 'exactly_one',
        variable: 'take',
        groupBy: [],
      },
    ],
    objective: { direction: 'max', terms: [{ variable: 'take', weight: 'cost' }] },
    limits: { maxVariables: 50000, maxConstraints: 50000, maxBytes: 262144 },
  };
  const JOB = {
    app_id: 1,
    model_name: 'auswahl',
    structure_hash: 'h',
    values: {
      items: [
        { id: 'a', cost: 5 },
        { id: 'b', cost: 3 },
      ],
    },
    engine: 'cp_sat',
    seed: 42,
  };

  beforeEach(() => {
    queryMock.mockReset().mockResolvedValue({ rows: [{ structure: STRUKTUR }], rowCount: 1 });
  });

  it('keeps a feasible partial solution instead of throwing it away', async () => {
    // Exactly one chosen — feasible. The interim state is a result.
    const r = await resultFromAssignment(
      { query: queryMock } as never,
      JOB,
      [1, 0],
      'timeout',
      9000
    );
    expect(r.metrics.status).toBe('timeout');
    expect(r.rows).toHaveLength(1);
    expect(r.metrics.objective).toBe(5);
  });

  it('calls an infeasible "best known solution" what it is', async () => {
    // None chosen — `exactly_one` is violated. The service reported `timeout`; Apps recomputes
    // and calls it `infeasible`, instead of issuing an empty assignment as an interim state.
    const r = await resultFromAssignment(
      { query: queryMock } as never,
      JOB,
      [0, 0],
      'timeout',
      9000
    );
    expect(r.metrics.status).toBe('infeasible');
    expect(r.rows).toEqual([]);
    expect(r.explanation.violated.map((v) => v.constraint)).toContain('genau_einer');
  });

  it('does not let the service overrule the check with "optimal" either', async () => {
    // Even a claimed best value is recomputed — the service does not have the last word
    // about its own status.
    const r = await resultFromAssignment({ query: queryMock } as never, JOB, [1, 1], 'optimal', 10);
    expect(r.metrics.status).toBe('infeasible');
  });
});
