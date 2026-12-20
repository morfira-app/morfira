import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * A waiting run is resumed **exactly once** (ADR 0165).
 *
 * Before, "is it waiting?" and "now it runs" lay in two requests. Two simultaneous decisions
 * (double click, approving and rejecting from two windows) both resumed the run. Now a
 * conditional UPDATE takes over the run; whoever comes too late gets 409 and nothing runs twice.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { resumeWorkflowRun } = await import('../services/workflows/engine.js');

function db(claimed: number) {
  queryMock.mockImplementation((sql: string) => {
    if (
      /SELECT workflow_id, status, resume_state, started_by(, verantwortlich)? FROM app\.workflow_run/.test(
        sql
      )
    ) {
      return Promise.resolve({
        rows: [
          { workflow_id: 10, status: 'waiting', resume_state: { pausedNodeId: 'n0', vars: {} } },
        ],
        rowCount: 1,
      });
    }
    if (/SELECT config FROM app\.workflow WHERE id/.test(sql)) {
      return Promise.resolve({
        rows: [{ config: { steps: [{ type: 'approval', message: 'x' }] } }],
        rowCount: 1,
      });
    }
    if (/UPDATE app\.workflow_run SET status = 'running'/.test(sql)) {
      return Promise.resolve({ rows: [], rowCount: claimed });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => queryMock.mockReset());

describe('resumeWorkflowRun', () => {
  it('übernimmt den Lauf nur, wenn er in diesem Moment noch wartet', async () => {
    db(1);
    await resumeWorkflowRun(7, 'approved', 'anna').catch(() => undefined);
    const claim = queryMock.mock.calls.find(([sql]) =>
      /UPDATE app\.workflow_run SET status = 'running'/.test(sql)
    );
    expect(claim?.[0], 'die Übernahme ist an den Wartezustand gebunden').toMatch(
      /AND status = 'waiting'/
    );
  });

  it('setzt den wartenden Schritt nach der Übernahme auf success, mit Entscheidung und Entscheider (V3-B4)', async () => {
    db(1);
    await resumeWorkflowRun(7, 'approved', 'anna').catch(() => undefined);
    const sqls = queryMock.mock.calls.map(([sql]) => sql as string);
    const claim = sqls.findIndex((s) => /UPDATE app\.workflow_run SET status = 'running'/.test(s));
    const ende = queryMock.mock.calls.findIndex(([sql]) =>
      /UPDATE app\.workflow_run_step\s+SET status = 'success'/.test(sql)
    );
    expect(claim).toBeGreaterThanOrEqual(0);
    expect(ende, 'der Wartepunkt bekommt seinen Endstand').toBeGreaterThan(claim);
    expect(sqls[ende]).toMatch(/status = 'waiting'/);
    expect(queryMock.mock.calls[ende]?.[1]).toEqual([7, 'approved', 'anna', null, null]);
  });

  it('lehnt die zweite Entscheidung ab, statt den Lauf ein zweites Mal fortzusetzen', async () => {
    db(0); // another decision was faster
    await expect(resumeWorkflowRun(7, 'rejected', 'bernd')).rejects.toMatchObject({
      statusCode: 409,
    });
    const nachher = queryMock.mock.calls.filter(
      ([sql]) => !/^\s*(SELECT|UPDATE app\.workflow_run SET status = 'running')/.test(sql)
    );
    expect(nachher, 'kein Schritt läuft, kein Protokoll wird geschrieben').toEqual([]);
  });
});
