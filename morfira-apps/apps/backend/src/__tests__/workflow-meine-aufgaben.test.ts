import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * "Meine Aufgaben" (My tasks), log and justification (ADR 0416),
 * through the real routes from the point of view of an ordinary editor: the list shows only what is
 * waiting for them — also via their **role** —, the log names rows and decisions but no raw
 * outputs, and a required justification is enforced by the server.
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
  username: 'mia',
  displayName: 'Mia',
  domain: 'morfira',
  roles: [],
  isAdmin: false,
  isSuperAdmin: false,
});

const knoten = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  name: `Schritt ${id}`,
  ...extra,
});
const config = {
  nodes: [
    knoten('a', 'user_interaction', {
      assignTo: { kind: 'group', value: 'meister' },
      pageSlug: 'pruefen',
    }),
    knoten('b', 'approval', { assignTo: { kind: 'user', value: 'chef' } }),
    knoten('c', 'approval', { requireComment: 'reject', commentKey: 'grund' }),
  ],
};
const wartend = (id: number, nodeId: string, type: string) => ({
  id,
  workflow_id: 10,
  workflow_name: 'Angebotsfreigabe',
  started_by: 'buero',
  config,
  node_id: nodeId,
  node_type: type,
  message: `wartet an ${nodeId}`,
  waiting_since: new Date('2026-11-07T08:00:00Z'),
});

function db() {
  queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/application_user_role/.test(sql)) {
      return Promise.resolve({ rows: [{ total: '1', role: 'editor' }], rowCount: 1 });
    }
    if (/SELECT EXISTS/.test(sql)) {
      return Promise.resolve({ rows: [{ ok: Number(params[2]) === 10 }], rowCount: 1 });
    }
    if (/FROM app\.application_page_element e/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            id: 100,
            page_id: 1,
            element_type: 'task-list',
            ref_name: null,
            config: { workflowIds: [10] },
            data_source: null,
            sort_order: 0,
            slug: 'start',
            meta: {},
          },
        ],
        rowCount: 1,
      });
    }
    // The person's roles in this app (ADR 0329): Mia is "meister".
    if (/FROM app\.app_role r\s+JOIN app\.app_role_member m/.test(sql)) {
      return Promise.resolve({ rows: [{ name: 'meister' }], rowCount: 1 });
    }
    if (/r\.resume_state->>'pausedNodeType' = ANY/.test(sql)) {
      return Promise.resolve({
        rows: [
          wartend(1, 'a', 'user_interaction'),
          wartend(2, 'b', 'approval'),
          wartend(3, 'c', 'approval'),
        ],
        rowCount: 3,
      });
    }
    if (/SELECT r\.workflow_id FROM app\.workflow_run r WHERE r\.id/.test(sql)) {
      return Promise.resolve({ rows: [{ workflow_id: 10 }], rowCount: 1 });
    }
    if (
      /FROM app\.workflow_run r JOIN app\.workflow w ON w\.id = r\.workflow_id WHERE r\.id/.test(
        sql
      )
    ) {
      return Promise.resolve({
        rows: [
          {
            id: 7,
            status: 'success',
            started_by: 'buero',
            started_at: new Date('2026-11-07T08:00:00Z'),
            finished_at: new Date('2026-11-07T09:00:00Z'),
            name: 'Angebotsfreigabe',
            config,
          },
        ],
        rowCount: 1,
      });
    }
    if (/FROM app\.workflow_run_step WHERE run_id = \$1 ORDER BY step_index/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            step_index: 0,
            step_type: 'approval',
            node_id: 'c',
            status: 'success',
            started_at: null,
            finished_at: new Date('2026-11-07T08:30:00Z'),
            anzeige: 'Angebot A-17 zur Freigabe',
            error: null,
            decision: 'rejected',
            decided_by: 'mia',
            comment: 'Rabatt zu hoch',
          },
        ],
        rowCount: 1,
      });
    }
    if (/FROM app\.application_record_history\s+WHERE workflow_run_id/.test(sql)) {
      return Promise.resolve({
        rows: [
          { collection: 'angebote', record_key: 'A-17', action: 'update', changed_at: new Date() },
        ],
        rowCount: 1,
      });
    }
    // Run 7 waits at node c (for resuming).
    if (/FROM app\.workflow_run r JOIN app\.workflow w/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            status: 'waiting',
            workflow_id: 10,
            workflow_name: 'Angebotsfreigabe',
            resume_state: { pausedNodeId: 'c', pausedNodeType: 'approval', vars: {} },
            config,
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

describe('GET /tasks — Meine Aufgaben', () => {
  it('zeigt, was auf sie wartet: über die Fachrolle und ohne Zuweisung, nicht den Chef-Schritt', async () => {
    db();
    const res = await als(request(app).get('/api/apps/3/tasks'));
    expect(res.status).toBe(200);
    const liste = res.body.data as Array<{ runId: number; pageSlug: string | null; label: string }>;
    expect(liste.map((t) => t.runId)).toEqual([1, 3]);
    expect(liste[0]).toMatchObject({ pageSlug: 'pruefen', label: 'Schritt a' });
  });

  it('nur Workflows dieser App, auch wenn die Anfrage andere nennt', async () => {
    db();
    await als(request(app).get('/api/apps/3/tasks?workflowIds=10,99'));
    const abfrage = queryMock.mock.calls.find(([sql]) => /pausedNodeType' = ANY/.test(String(sql)));
    expect((abfrage![1] as unknown[])[1]).toEqual([10]);
  });
});

describe('GET …/protocol — Protokoll für Anwender', () => {
  it('nennt Zeile, Entscheidung, Begründung und geänderte Datensätze ohne Inhalt', async () => {
    db();
    const res = await als(request(app).get('/api/apps/3/workflow-runs/7/protocol'));
    expect(res.status).toBe(200);
    expect(res.body.data.steps[0]).toMatchObject({
      label: 'Schritt c',
      name: 'Schritt c',
      anzeige: 'Angebot A-17 zur Freigabe',
      decision: 'rejected',
      decidedBy: 'mia',
      comment: 'Rabatt zu hoch',
    });
    expect(res.body.data.changedRecords).toEqual([
      expect.objectContaining({ collection: 'angebote', recordKey: 'A-17', action: 'update' }),
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(/"output"|"vars"|"before"|"after"/);
  });
});

describe('Begründung beim Entscheiden', () => {
  it('verlangt sie beim Ablehnen, wenn der Schritt es sagt', async () => {
    db();
    const res = await als(
      request(app).post('/api/apps/3/workflow-runs/7/resume').send({ decision: 'rejected' })
    );
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('COMMENT_REQUIRED');
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('reicht sie an den Lauf weiter', async () => {
    db();
    const res = await als(
      request(app)
        .post('/api/apps/3/workflow-runs/7/resume')
        .send({ decision: 'rejected', comment: '  Rabatt zu hoch  ' })
    );
    expect(res.status).toBe(200);
    expect(resumeMock).toHaveBeenCalledWith(7, 'rejected', 'mia', undefined, 'Rabatt zu hoch');
  });

  it('beim Freigeben bleibt sie freiwillig', async () => {
    db();
    const res = await als(
      request(app).post('/api/apps/3/workflow-runs/7/resume').send({ decision: 'approved' })
    );
    expect(res.status).toBe(200);
  });
});
