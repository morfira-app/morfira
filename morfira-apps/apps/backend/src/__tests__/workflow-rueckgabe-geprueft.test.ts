import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * What a human returns at a wait point is checked by the server (findings B2 and B5).
 *
 * B2: only the browser checked read-only columns, required fields and adding/deleting rows; the
 * server stored the rows in the run unchecked, and an approval could write arbitrary variables via
 * `output`. B5: the approval list named every waiting run, including ones assigned to others and
 * ones that cannot be decided there at all.
 *
 * Checked from the point of view of an ordinary editor (no global admin), through the real routes.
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
  username: 'meister',
  displayName: 'Meister',
  domain: 'morfira',
  roles: ['buero'],
  isAdmin: false,
  isSuperAdmin: false,
});

const interaktion = {
  id: 'n1',
  type: 'user_interaction',
  inputKey: 'positionen',
  outputKey: 'geprueft',
  allowAddRows: false,
  allowDeleteRows: false,
  columns: [
    { key: 'rabatt', label: 'Rabatt', additional: true, inputType: 'number', min: 0, max: 15 },
  ],
};
const eingabe = [
  { artikel: 'Ziegel', betrag: 1000 },
  { artikel: 'Latten', betrag: 200 },
];

/** Workflow 10 is included in app 3; run 7 waits at `node`. */
function db(node: Record<string, unknown>, approvals: Array<Record<string, unknown>> = []) {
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
    if (/FROM app\.workflow_run r JOIN app\.workflow w/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            status: 'waiting',
            workflow_id: 10,
            workflow_name: 'Angebotsfreigabe',
            resume_state: {
              pausedNodeId: 'n1',
              pausedNodeType: node['type'],
              vars: { positionen: eingabe },
            },
            config: { nodes: [node] },
          },
        ],
        rowCount: 1,
      });
    }
    if (/FROM app\.workflow_run r\s+JOIN app\.workflow w/.test(sql)) {
      return Promise.resolve({ rows: approvals, rowCount: approvals.length });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const als = (req: request.Test) => req.set('Authorization', `Bearer ${token}`);
const fortsetzen = (body: Record<string, unknown>) =>
  als(request(app).post('/api/apps/3/workflow-runs/7/resume').send(body));

beforeEach(() => {
  queryMock.mockReset();
  resumeMock.mockReset().mockResolvedValue({ runId: 7, status: 'success', vars: {} });
});

describe('B2 — die Rückgabe einer Interaktion prüft der Server', () => {
  it('Nur-Lese-Werte kommen aus der Eingabe, auch wenn die Anfrage andere schickt', async () => {
    db(interaktion);
    const res = await fortsetzen({
      decision: 'released',
      output: {
        rows: [
          { __row: 0, artikel: 'Ziegel', betrag: 1, rabatt: 5 },
          { __row: 1, artikel: 'Latten', betrag: 200, rabatt: '0' },
        ],
      },
    });
    expect(res.status).toBe(200);
    expect(resumeMock).toHaveBeenCalledWith(
      7,
      'released',
      'meister',
      {
        rows: [
          { artikel: 'Ziegel', betrag: 1000, rabatt: 5 },
          { artikel: 'Latten', betrag: 200, rabatt: 0 },
        ],
      },
      undefined
    );
  });

  it('weist eine Zeile ab, die nicht hinzukommen darf — und setzt nicht fort', async () => {
    db(interaktion);
    const res = await fortsetzen({
      decision: 'released',
      output: {
        rows: [
          { __row: 0, rabatt: 1 },
          { __row: 1, rabatt: 1 },
          { artikel: 'Gold', betrag: 99999, rabatt: 1 },
        ],
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INTERACTION_INVALID');
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('weist das Löschen ohne Erlaubnis ab', async () => {
    db(interaktion);
    const res = await fortsetzen({ decision: 'released', output: { rows: [{ __row: 0 }] } });
    expect(res.status).toBe(400);
    // Since ADR 0415 bundled per field: the grid of a step without a contract is called `rows`.
    expect(res.body.details.issues).toEqual([
      { code: 'rows', key: 'rows', issue: { code: 'delete_not_allowed', missing: [1] } },
    ]);
  });

  it('nennt die ungültige Zelle', async () => {
    db(interaktion);
    const res = await fortsetzen({
      decision: 'rejected',
      output: {
        rows: [
          { __row: 0, rabatt: 99 },
          { __row: 1, rabatt: 1 },
        ],
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.details.issues).toEqual([
      { code: 'rows', key: 'rows', issue: { code: 'cell', row: 0, key: 'rabatt', error: 'max' } },
    ]);
  });

  it('eine Freigabe trägt keine Daten', async () => {
    db({ id: 'n1', type: 'approval' });
    const res = await fortsetzen({
      decision: 'approved',
      output: { rows: [{ isAdmin: true }] },
    });
    expect(res.status).toBe(400);
    expect(resumeMock).not.toHaveBeenCalled();
  });

  it('der Entwurf wird bereinigt gespeichert', async () => {
    db(interaktion);
    const res = await als(
      request(app)
        .post('/api/apps/3/workflow-runs/7/interaction')
        .send({ rows: [{ __row: 0, betrag: 1, rabatt: 2 }, { __row: 1 }] })
    );
    expect(res.status).toBe(200);
    const write = queryMock.mock.calls.find((c) => String(c[0]).includes('jsonb_set'));
    const draft = JSON.parse(String((write![1] as unknown[])[1])) as { rows: unknown[] };
    expect(draft.rows).toEqual([
      { __row: 0, artikel: 'Ziegel', betrag: 1000, rabatt: 2 },
      { __row: 1, artikel: 'Latten', betrag: 200 },
    ]);
  });

  it('liefert die Eingabe mit Herkunfts-Marke aus', async () => {
    db(interaktion);
    const res = await als(request(app).get('/api/apps/3/workflow-runs/7/interaction'));
    expect(res.status).toBe(200);
    expect(res.body.data.rows).toEqual([
      { artikel: 'Ziegel', betrag: 1000, __row: 0 },
      { artikel: 'Latten', betrag: 200, __row: 1 },
    ]);
  });
});

describe('B5 — die Freigabe-Liste nennt nur, worüber der Fragende entscheidet', () => {
  const lauf = (id: number, assignTo?: Record<string, unknown>) => ({
    id,
    workflow_id: 10,
    workflow_name: 'Angebotsfreigabe',
    started_by: 'buero',
    started_at: '2026-11-07T08:00:00Z',
    message: `Lauf ${id}`,
    node: assignTo ? { id: 'n1', type: 'approval', assignTo } : { id: 'n1', type: 'approval' },
  });

  it('filtert fremd zugewiesene Freigaben heraus', async () => {
    db({ id: 'n1', type: 'approval' }, [
      lauf(1),
      lauf(2, { kind: 'user', value: 'meister' }),
      lauf(3, { kind: 'user', value: 'chefin' }),
      lauf(4, { kind: 'group', value: 'buero' }),
      lauf(5, { kind: 'group', value: 'lager' }),
    ]);
    const res = await als(request(app).get('/api/apps/3/approvals'));
    expect(res.status).toBe(200);
    expect((res.body.data as Array<{ id: number }>).map((r) => r.id)).toEqual([1, 2, 4]);
  });

  it('fragt nur Läufe ab, die auf eine Freigabe warten', async () => {
    db({ id: 'n1', type: 'approval' }, []);
    await als(request(app).get('/api/apps/3/approvals'));
    const sql = queryMock.mock.calls
      .map((c) => String(c[0]))
      .find((s) => s.includes('pausedNodeType'));
    expect(sql).toContain("= 'approval'");
  });
});
