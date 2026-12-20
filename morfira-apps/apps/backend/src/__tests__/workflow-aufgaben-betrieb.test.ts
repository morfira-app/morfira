import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Operation of tasks (ADR 0417) through the real routes:
 * claiming a group task, four-eyes rule and record reference.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const resumeMock = vi.fn();
const startMock = vi.fn();
vi.mock('../services/workflows/engine.js', () => ({
  startWorkflow: startMock,
  resumeWorkflowRun: resumeMock,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const tokenFuer = (username: string, isAdmin = false) =>
  signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: ['meister'],
    isAdmin,
    isSuperAdmin: false,
  });

interface Lauf {
  node: Record<string, unknown>;
  claim?: { by: string; at: string } | null;
  startedBy?: string;
}

function db(lauf: Lauf) {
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
            element_type: 'workflow-trigger',
            ref_name: null,
            config: { workflowId: 10 },
            data_source: null,
            sort_order: 0,
            slug: 'start',
            meta: {},
          },
        ],
        rowCount: 1,
      });
    }
    if (/FROM app\.app_role r\s+JOIN app\.app_role_member m/.test(sql)) {
      return Promise.resolve({ rows: [], rowCount: 0 });
    }
    if (
      /UPDATE app\.workflow_run\s+SET resume_state = jsonb_set\(resume_state, '\{claim\}'/.test(sql)
    ) {
      const frei = !lauf.claim || lauf.claim.by === params[2];
      return Promise.resolve({ rows: [], rowCount: frei ? 1 : 0 });
    }
    if (/FROM app\.workflow_run r JOIN app\.workflow w/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            status: 'waiting',
            workflow_id: 10,
            workflow_name: 'Angebotsfreigabe',
            started_by: lauf.startedBy ?? 'buero',
            due_at: null,
            resume_state: {
              pausedNodeId: 'n1',
              pausedNodeType: lauf.node['type'],
              vars: {},
              ...(lauf.claim ? { claim: lauf.claim } : {}),
            },
            config: { nodes: [lauf.node] },
          },
        ],
        rowCount: 1,
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const aufgabe = {
  id: 'n1',
  type: 'user_interaction',
  assignTo: { kind: 'group', value: 'meister' },
  fields: [{ key: 'rabatt', mode: 'fill', type: 'number' }],
};
const als = (wer: string, req: request.Test, admin = false) =>
  req.set('Authorization', `Bearer ${tokenFuer(wer, admin)}`);

beforeEach(() => {
  queryMock.mockReset();
  resumeMock.mockReset().mockResolvedValue({ runId: 7, status: 'success', vars: {} });
  startMock.mockReset().mockResolvedValue({ runId: 9, status: 'success', vars: {} });
});

describe('Übernehmen einer Gruppenaufgabe', () => {
  it('Mia übernimmt — danach kann Tom weder speichern noch fortsetzen', async () => {
    db({ node: aufgabe });
    const ok = await als('mia', request(app).post('/api/apps/3/workflow-runs/7/task/claim'));
    expect(ok.status).toBe(200);
    expect(ok.body.data.claimedBy).toBe('mia');

    db({ node: aufgabe, claim: { by: 'mia', at: '2026-11-07T10:00:00Z' } });
    const zweiter = await als('tom', request(app).post('/api/apps/3/workflow-runs/7/task/claim'));
    expect(zweiter.status).toBe(409);
    expect(zweiter.body.details.claimedBy).toBe('mia');

    const entwurf = await als(
      'tom',
      request(app)
        .post('/api/apps/3/workflow-runs/7/task')
        .send({ values: { rabatt: 1 } })
    );
    expect(entwurf.status).toBe(409);
    expect(entwurf.body.code).toBe('CLAIMED');

    const weiter = await als(
      'tom',
      request(app)
        .post('/api/apps/3/workflow-runs/7/resume')
        .send({ decision: 'released', output: { values: { rabatt: 1 } } })
    );
    expect(weiter.status).toBe(409);
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('wer übernommen hat, setzt fort; die Sicht nennt die Übernahme', async () => {
    db({ node: aufgabe, claim: { by: 'mia', at: '2026-11-07T10:00:00Z' } });
    const sicht = await als('tom', request(app).get('/api/apps/3/workflow-runs/7/task'));
    expect(sicht.body.data).toMatchObject({ claimedBy: 'mia', canAct: false, canClaim: false });

    const weiter = await als(
      'mia',
      request(app)
        .post('/api/apps/3/workflow-runs/7/resume')
        .send({ decision: 'released', output: { values: { rabatt: 1 } } })
    );
    expect(weiter.status).toBe(200);
  });

  it('Zwischenspeichern übernimmt eine freie Aufgabe', async () => {
    db({ node: aufgabe });
    await als(
      'mia',
      request(app)
        .post('/api/apps/3/workflow-runs/7/task')
        .send({ values: { rabatt: 1 } })
    );
    const write = queryMock.mock.calls.find(([sql]) => String(sql).includes("'{claim}'"));
    expect(JSON.parse(String((write![1] as unknown[])[2]))).toMatchObject({ by: 'mia' });
  });
});

describe('Vier-Augen-Regel', () => {
  const freigabe = { id: 'n1', type: 'approval', notStarter: true };

  it('wer gestartet hat, entscheidet nicht — auch nicht als Admin', async () => {
    db({ node: freigabe, startedBy: 'chef' });
    const res = await als(
      'chef',
      request(app).post('/api/apps/3/workflow-runs/7/resume').send({ decision: 'approved' }),
      true
    );
    expect(res.status).toBe(403);
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('jemand anderes darf', async () => {
    db({ node: freigabe, startedBy: 'chef' });
    const res = await als(
      'mia',
      request(app).post('/api/apps/3/workflow-runs/7/resume').send({ decision: 'approved' })
    );
    expect(res.status).toBe(200);
  });
});

describe('Datensatzbezug', () => {
  it('der Startknopf bindet den Lauf an einen Datensatz dieser App', async () => {
    db({ node: aufgabe });
    const res = await als(
      'mia',
      request(app)
        .post('/api/apps/3/workflows/10/run')
        .send({ vars: {}, subject: { collection: 'angebote', recordKey: 'A-17' } })
    );
    expect(res.status).toBe(200);
    expect(startMock).toHaveBeenCalledWith(
      10,
      expect.objectContaining({ subject: { appId: 3, collection: 'angebote', recordKey: 'A-17' } })
    );
  });

  it('die Status-Matrix filtert nach Datensatz', async () => {
    db({ node: aufgabe });
    const basis = queryMock.getMockImplementation()!;
    queryMock.mockImplementation((sql: string, params: unknown[] = []) =>
      /SELECT id, name, config FROM app\.workflow WHERE id/.test(sql)
        ? Promise.resolve({ rows: [{ id: 10, name: 'Angebotsfreigabe', config: { nodes: [] } }] })
        : basis(sql, params)
    );
    await als(
      'mia',
      request(app).get(
        '/api/apps/3/workflow-status?workflowId=10&subjectCollection=angebote&subjectKey=A-17'
      )
    );
    const abfrage = queryMock.mock.calls.find(([sql]) => /subject_key = \$6/.test(String(sql)));
    expect((abfrage![1] as unknown[]).slice(2)).toEqual([true, 3, 'angebote', 'A-17']);
  });
});
