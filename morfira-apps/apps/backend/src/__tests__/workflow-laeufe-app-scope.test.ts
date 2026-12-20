import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Workflow runs belong to an app via their workflow (ADR 0165, remainder of audit S-12).
 *
 * S-12 had bound the run list, the single run and the start — but not the approval list, the
 * status matrix, the interaction and the resume. An editor of *any* app thus decided on other
 * apps' approvals; a viewer read other apps' approval texts. Checked from the point of view of an
 * ordinary user (no global admin), namely by whether the run is **reached**.
 */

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
const token = signToken({
  userId: 1,
  username: 'bearbeiter',
  displayName: 'Bearbeiter',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

/** App 3 includes only workflow 10; run 7 belongs to workflow `workflowId`. */
function db(opts: { workflowId: number; nodeType?: string; eigeneWorkflows?: number[] }) {
  const eigene = opts.eigeneWorkflows ?? [10];
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    // RBAC: the user is an editor of this app (not a global admin).
    if (/application_user_role/.test(sql)) {
      return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    }
    if (/SELECT EXISTS/.test(sql)) {
      return Promise.resolve({ rows: [{ ok: eigene.includes(Number(params[2])) }], rowCount: 1 });
    }
    // The elements of the pages (`elementeDerSeiten`, ADR 0331): one button per included workflow.
    // With or without a type restriction (without, as soon as element permissions apply — ADR 0336).
    if (/FROM app\.application_page_element e/.test(sql)) {
      return Promise.resolve({
        rows: eigene.map((id, i) => ({
          id: 100 + i,
          page_id: 1,
          element_type: 'workflow-trigger',
          ref_name: null,
          config: { workflowId: id },
          data_source: null,
          sort_order: i,
          slug: 'start',
          meta: {},
        })),
        rowCount: eigene.length,
      });
    }
    if (/FROM app\.workflow_run r JOIN app\.workflow w/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            status: 'waiting',
            workflow_id: opts.workflowId,
            workflow_name: 'Zahlungsfreigabe',
            resume_state: { pausedNodeId: 'n1', vars: {} },
            config: { nodes: [{ id: 'n1', type: opts.nodeType ?? 'approval', message: 'Bitte' }] },
          },
        ],
        rowCount: 1,
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const als = (req: request.Test) => req.set('Authorization', `Bearer ${token}`);

beforeEach(() => {
  queryMock.mockReset();
  resumeMock.mockReset().mockResolvedValue({ runId: 7, status: 'success', vars: {} });
});

describe('Fortsetzen nur für Läufe der eigenen App', () => {
  it('lehnt einen Lauf eines fremden Workflows ab, ohne ihn fortzusetzen', async () => {
    db({ workflowId: 99 });
    const res = await als(
      request(app).post('/api/apps/3/workflow-runs/7/resume').send({ decision: 'approved' })
    );
    expect(res.status).toBe(404);
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('setzt einen Lauf der eigenen App fort', async () => {
    db({ workflowId: 10 });
    const res = await als(
      request(app).post('/api/apps/3/workflow-runs/7/resume').send({ decision: 'approved' })
    );
    expect(res.status).toBe(200);
    expect(resumeMock).toHaveBeenCalledTimes(1);
  });

  it('setzt einen wartenden Solver-Knoten nicht von einer Seite aus fort', async () => {
    db({ workflowId: 10, nodeType: 'solve' });
    const res = await als(
      request(app)
        .post('/api/apps/3/workflow-runs/7/resume')
        .send({ decision: 'released', output: { rows: [] } })
    );
    expect(res.status).toBe(409);
    expect(resumeMock).not.toHaveBeenCalled();
  });
});

describe('Lesen nur für Läufe der eigenen App', () => {
  it('zeigt die Interaktion eines fremden Laufs nicht', async () => {
    db({ workflowId: 99, nodeType: 'user_interaction' });
    const res = await als(request(app).get('/api/apps/3/workflow-runs/7/interaction'));
    expect(res.status).toBe(404);
  });

  it('zeigt die Status-Matrix eines fremden Workflows nicht', async () => {
    db({ workflowId: 99 });
    const res = await als(request(app).get('/api/apps/3/workflow-status?workflowId=99'));
    expect(res.status).toBe(404);
  });

  it('listet nur wartende Läufe der eigenen Workflows', async () => {
    db({ workflowId: 10 });
    await als(request(app).get('/api/apps/3/approvals'));
    const liste = queryMock.mock.calls.find(([sql]) => /WHERE r\.status = 'waiting'/.test(sql));
    expect(liste?.[0], 'die Liste ist an die Workflows der App gebunden').toMatch(/ANY\(\$2/);
    // $1 is the read upper bound; trimming happens after the assignment filter (workflow tasks B5).
    expect(liste?.[1]).toEqual([500, [10]]);
  });

  it('liefert eine leere Liste, wenn die App keinen Workflow einbindet', async () => {
    db({ workflowId: 10, eigeneWorkflows: [] });
    const res = await als(request(app).get('/api/apps/3/approvals'));
    expect(res.body.data).toEqual([]);
    expect(queryMock.mock.calls.some(([sql]) => /WHERE r\.status = 'waiting'/.test(sql))).toBe(
      false
    );
  });
});
