import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock DB pool before importing app.
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const resumeMock = vi.fn();
vi.mock('../services/workflows/engine.js', () => ({
  startWorkflow: vi.fn(),
  resumeWorkflowRun: resumeMock,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

/** A waiting workflow_run + its config, as loadPausedNode reads it (one JOINed row). */
function pausedRunRow(overrides: Record<string, unknown> = {}) {
  return {
    status: 'waiting',
    workflow_name: 'Freigabe',
    resume_state: {
      pausedNodeId: 'n1',
      vars: { rows: [{ name: 'A', amount: 1 }] },
    },
    config: {
      nodes: [
        {
          id: 'n1',
          type: 'user_interaction',
          inputKey: 'rows',
          outputKey: 'rows',
          message: 'Bitte prüfen',
          allowAddRows: true,
          allowDeleteRows: true,
          columns: [{ key: 'comment', label: 'Kommentar', additional: true }],
        },
      ],
    },
    ...overrides,
  };
}

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  resumeMock.mockReset();
});

describe('GET /api/apps/:appId/workflow-runs/:runId/interaction', () => {
  it('returns merged columns + input rows for a waiting user_interaction run', async () => {
    queryMock.mockResolvedValueOnce({ rows: [pausedRunRow()] });
    const res = await request(app)
      .get('/api/apps/1/workflow-runs/7/interaction')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.rows).toEqual([{ name: 'A', amount: 1, __row: 0 }]);
    expect(res.body.data.message).toBe('Bitte prüfen');
    expect(res.body.data.canAct).toBe(true);
    const keys = (res.body.data.columns as Array<{ key: string; editable: boolean }>).map(
      (c) => c.key
    );
    expect(keys).toEqual(['name', 'amount', 'comment']);
    const comment = (res.body.data.columns as Array<{ key: string; editable: boolean }>).find(
      (c) => c.key === 'comment'
    );
    expect(comment?.editable).toBe(true);
  });

  it('409s when the run is not waiting', async () => {
    queryMock.mockResolvedValueOnce({ rows: [pausedRunRow({ status: 'success' })] });
    const res = await request(app)
      .get('/api/apps/1/workflow-runs/7/interaction')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(409);
  });

  it('404s for an unknown run', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });
    const res = await request(app)
      .get('/api/apps/1/workflow-runs/99/interaction')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});

describe('POST /api/apps/:appId/workflow-runs/:runId/interaction (draft)', () => {
  it('persists the draft via jsonb_set and audits', async () => {
    queryMock.mockResolvedValueOnce({ rows: [pausedRunRow()] }); // loadPausedNode
    const res = await request(app)
      .post('/api/apps/1/workflow-runs/7/interaction')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ rows: [{ name: 'A', comment: 'ok' }] });

    expect(res.status).toBe(200);
    expect(res.body.data.saved).toBe(true);
    const draftWrite = queryMock.mock.calls.find(
      (c) => typeof c[0] === 'string' && (c[0] as string).includes('jsonb_set')
    );
    expect(draftWrite).toBeDefined();
  });

  it('400s when rows is missing', async () => {
    const res = await request(app)
      .post('/api/apps/1/workflow-runs/7/interaction')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(res.status).toBe(400);
  });
});

describe('POST /api/apps/:appId/workflow-runs/:runId/resume (released + output)', () => {
  it('threads the collected output into resumeWorkflowRun', async () => {
    queryMock.mockResolvedValueOnce({ rows: [pausedRunRow()] }); // loadPausedNode (no assignTo → no gate)
    queryMock.mockResolvedValueOnce({ rows: [pausedRunRow({ workflow_id: 1 })] }); // loadWaitingTask
    resumeMock.mockResolvedValueOnce({ runId: 7, status: 'success', vars: {} });
    const output = { rows: [{ __row: 0, name: 'A', comment: 'ok' }] };
    const res = await request(app)
      .post('/api/apps/1/workflow-runs/7/resume')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'released', output });

    expect(res.status).toBe(200);
    // Cleaned (B2): read-only values from the input, origin marker removed.
    expect(resumeMock).toHaveBeenCalledWith(
      7,
      'released',
      'admin',
      {
        rows: [{ name: 'A', amount: 1, comment: 'ok' }],
      },
      undefined
    );
  });
});
