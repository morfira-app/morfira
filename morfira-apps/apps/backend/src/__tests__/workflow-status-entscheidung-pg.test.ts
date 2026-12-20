import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Review status shows the decision (electrical demo, quote review): a returned run ended up in the
 * matrix as "success" — the return appeared only in the log. `GET /workflow-status` now returns
 * the decision per wait-point cell and the most recent one as the run's result.
 *
 * Against a **real**, fully migrated Postgres: the decision is in `output` of the step that
 * `wartepunktEntschieden` writes — a mocked pool would see neither the column nor the path to it.
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { startWorkflow, resumeWorkflowRun } = await import('../services/workflows/engine.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: [],
  isAdmin: true,
  isSuperAdmin: false,
});

const pos = { x: 0, y: 0 };
const n = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  position: pos,
  ...extra,
});
const e = (source: string, target: string, sourceHandle = 'out') => ({
  id: `${source}-${target}-${sourceHandle}`,
  source,
  target,
  sourceHandle,
});

/** start → wartepunkt → [gut] ok / [schlecht] zurueck — task or approval. */
function form(typ: 'user_interaction' | 'approval') {
  const [gut, schlecht] = typ === 'approval' ? ['approved', 'rejected'] : ['released', 'rejected'];
  return {
    nodes: [
      n('start', 'start'),
      n('pruefen', typ, { name: 'Prüfen', message: 'Bitte prüfen' }),
      n('ok', 'set_variable', { key: 'ergebnis', value: 'ok' }),
      n('zurueck', 'set_variable', { key: 'ergebnis', value: 'zurück' }),
    ],
    edges: [e('start', 'pruefen'), e('pruefen', 'ok', gut), e('pruefen', 'zurueck', schlecht)],
  };
}

describe.skipIf(!URL)('Prüfstatus zeigt die Entscheidung gegen Postgres', () => {
  const workflows: number[] = [];

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.workflow_run') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  });

  afterAll(async () => {
    if (workflows.length > 0) {
      await halter.db?.query('DELETE FROM app.workflow WHERE id = ANY($1)', [workflows]);
    }
    await halter.db?.end();
  });

  async function entschiedenerLauf(typ: 'user_interaction' | 'approval', entscheidung: string) {
    const wf = await halter.db!.query<{ id: number }>(
      `INSERT INTO app.workflow (name, trigger_type, config, created_by)
       VALUES ($1, 'manual', $2, 'test') RETURNING id`,
      [`pruefstatus-${Date.now()}-${Math.random()}`, JSON.stringify(form(typ))]
    );
    const workflowId = wf.rows[0]!.id;
    workflows.push(workflowId);
    const run = await startWorkflow(workflowId, { startedBy: 'buero' });
    expect(run.status).toBe('waiting');
    const res = await resumeWorkflowRun(
      run.runId,
      entscheidung,
      'meister',
      undefined,
      'Rabatt zu hoch'
    );
    expect(res.status).toBe('success');
    return { workflowId, runId: run.runId };
  }

  const matrix = async (workflowId: number) =>
    (
      await request(app)
        .get(`/api/apps/1/workflow-status?workflowId=${workflowId}`)
        .set('Authorization', `Bearer ${admin}`)
        .expect(200)
    ).body.data;

  it('zurückgegebene Aufgabe: Zelle und Lauf tragen „rejected“, der Lauf bleibt technisch success', async () => {
    const { workflowId, runId } = await entschiedenerLauf('user_interaction', 'rejected');
    const data = await matrix(workflowId);
    const lauf = data.runs.find((r: { id: number }) => r.id === runId);
    expect(lauf.status).toBe('success');
    expect(lauf.decision).toEqual({ nodeId: 'pruefen', value: 'rejected' });
    expect(lauf.cells.pruefen).toMatchObject({ status: 'success', decision: 'rejected' });
    // Steps without a decision do not get one.
    expect(lauf.cells.zurueck).toEqual({ status: 'success', error: null });
    expect(data.steps.find((s: { nodeId: string }) => s.nodeId === 'pruefen').type).toBe(
      'user_interaction'
    );
  });

  it('Schritte tragen ihren eigenen Namen oder null — den Typnamen setzt die Oberfläche ein', async () => {
    const { workflowId } = await entschiedenerLauf('user_interaction', 'released');
    const steps = (await matrix(workflowId)).steps as Array<{ nodeId: string; name: unknown }>;
    expect(steps.find((s) => s.nodeId === 'pruefen')?.name).toBe('Prüfen');
    expect(steps.find((s) => s.nodeId === 'ok')?.name).toBeNull();
  });

  it('freigegebene Freigabe: Entscheidung „approved“', async () => {
    const { workflowId, runId } = await entschiedenerLauf('approval', 'approved');
    const lauf = (await matrix(workflowId)).runs.find((r: { id: number }) => r.id === runId);
    expect(lauf.decision).toEqual({ nodeId: 'pruefen', value: 'approved' });
    expect(lauf.cells.ok).toEqual({ status: 'success', error: null });
  });

  it('wartender Lauf: noch keine Entscheidung', async () => {
    const wf = await halter.db!.query<{ id: number }>(
      `INSERT INTO app.workflow (name, trigger_type, config, created_by)
       VALUES ($1, 'manual', $2, 'test') RETURNING id`,
      [`pruefstatus-${Date.now()}-${Math.random()}`, JSON.stringify(form('user_interaction'))]
    );
    workflows.push(wf.rows[0]!.id);
    const run = await startWorkflow(wf.rows[0]!.id, { startedBy: 'buero' });
    const lauf = (await matrix(wf.rows[0]!.id)).runs.find(
      (r: { id: number }) => r.id === run.runId
    );
    expect(lauf.status).toBe('waiting');
    expect(lauf.decision).toBeNull();
    expect(lauf.waiting.nodeId).toBe('pruefen');
  });
});
