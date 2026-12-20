import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock DB pool before importing app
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

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  resumeMock.mockReset();
});

describe('GET /api/apps/:appId/approvals (approval-inbox)', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/apps/1/approvals');
    expect(res.status).toBe(401);
  });

  it('lists waiting runs with the approval message', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 7,
          workflow_id: 3,
          workflow_name: 'Freigabe Bestellung',
          started_by: 'eve',
          started_at: '2026-06-12T08:00:00Z',
          message: 'Bestellung 42 freigeben?',
        },
      ],
    });
    const res = await request(app)
      .get('/api/apps/1/approvals')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        id: 7,
        workflowId: 3,
        workflowName: 'Freigabe Bestellung',
        startedBy: 'eve',
        startedAt: '2026-06-12T08:00:00Z',
        message: 'Bestellung 42 freigeben?',
        requireComment: 'never',
      },
    ]);
    const sql = queryMock.mock.calls[0]![0] as string;
    expect(sql).toContain("r.status = 'waiting'");
  });
});

describe('POST /api/apps/:appId/workflow-runs/:runId/resume (approval-inbox)', () => {
  it('rejects an invalid decision', async () => {
    const res = await request(app)
      .post('/api/apps/1/workflow-runs/7/resume')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'maybe' });
    expect(res.status).toBe(400);
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('resumes the run with the given decision and audits it', async () => {
    // The run must exist and wait at an approval (ADR 0165) — before, the route simply skipped over
    // an unknown run.
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          status: 'waiting',
          workflow_id: 10,
          workflow_name: 'Freigabe',
          resume_state: { pausedNodeId: 'n1', vars: {} },
          config: { nodes: [{ id: 'n1', type: 'approval', message: 'Bitte' }] },
        },
      ],
    });
    resumeMock.mockResolvedValueOnce({ runId: 7, status: 'success', vars: {} });
    const res = await request(app)
      .post('/api/apps/1/workflow-runs/7/resume')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'approved' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ runId: 7, status: 'success' });
    // The resume now threads an optional interaction output (undefined for an approval decision).
    expect(resumeMock).toHaveBeenCalledWith(7, 'approved', 'admin', undefined, undefined);
    // audit() writes an audit_log row (failure-tolerant)
    const auditCall = queryMock.mock.calls.find(
      (c) => typeof c[0] === 'string' && (c[0] as string).includes('audit_log')
    );
    expect(auditCall).toBeDefined();
  });
});
