import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Spike V3 as a guard against a **real**, fully migrated Postgres (ADR 0309):
 * a run waits at an approval, the workflow is changed, then it is approved. Before, cases S3–S5
 * ended as `success` without any step running after the approval.
 *
 * Writing here goes through the real paths: the engine (start, pause, resume), the save lock in a
 * transaction as in `PUT /workflows/:id`, and the build tool `update_workflow`. A direct `UPDATE`
 * on the configuration stands for the run that, after saving, was still paused at an old node —
 * only resuming catches that.
 *
 * Since ADR 0418 a run holds its version when it first pauses and resumes with it — a rebuild does
 * not affect it. The protection cases S2–S5 therefore apply only to runs **without** a held
 * version (paused before migration 250); `alterLauf` produces one. Cases F1–F3 pin down the new
 * behavior.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or
 * `wegwerf`. If the schema is missing, all migrations run first (`pnpm db:migrate`).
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
const { wartendeLaeufeSichern } = await import('../services/workflows/wartepunkte.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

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

/** start → vor → freigabe → [approved] nachher / [rejected] abgelehnt — the basic form from V3. */
function grundform(nachherWert = 'alt') {
  return {
    nodes: [
      n('start', 'start'),
      n('vor', 'set_variable', { key: 'vor', value: 'ja' }),
      n('freigabe', 'approval', { message: 'Bitte freigeben' }),
      n('nachher', 'set_variable', { key: 'nachher', value: nachherWert }),
      n('abgelehnt', 'set_variable', { key: 'abgelehnt', value: 'ja' }),
    ],
    edges: [
      e('start', 'vor'),
      e('vor', 'freigabe'),
      e('freigabe', 'nachher', 'approved'),
      e('freigabe', 'abgelehnt', 'rejected'),
    ],
  };
}
const ohneFreigabe = () => {
  const c = grundform();
  c.nodes = c.nodes.filter((x) => x.id !== 'freigabe');
  c.edges = [e('start', 'vor'), e('vor', 'nachher')];
  return c;
};

describe.skipIf(!URL)('Wartende Läufe und geänderte Workflows gegen Postgres', () => {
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

  /** Creates the workflow and starts a run up to the approval. */
  async function wartenderLauf(config: unknown = grundform()) {
    const wf = await halter.db!.query<{ id: number }>(
      `INSERT INTO app.workflow (name, trigger_type, config, created_by)
       VALUES ($1, 'manual', $2, 'test') RETURNING id`,
      [`wartepunkt-${Date.now()}-${Math.random()}`, JSON.stringify(config)]
    );
    const workflowId = wf.rows[0]!.id;
    workflows.push(workflowId);
    const run = await startWorkflow(workflowId, { startedBy: 'anna' });
    expect(run.status).toBe('waiting');
    return { workflowId, runId: run.runId };
  }

  /** A run that paused before ADR 0418: without a held version, it takes the current one. */
  async function alterLauf(config: unknown = grundform()) {
    const l = await wartenderLauf(config);
    await halter.db!.query('UPDATE app.workflow_run SET config = NULL WHERE id = $1', [l.runId]);
    return l;
  }

  const konfigSetzen = (workflowId: number, config: unknown) =>
    halter.db!.query('UPDATE app.workflow SET config = $2 WHERE id = $1', [
      workflowId,
      JSON.stringify(config),
    ]);

  /** Save like `PUT /workflows/:id`: lock the row, check the lock, write — one transaction. */
  async function speichern(workflowId: number, config: unknown, abbrechen = false) {
    const client = await halter.db!.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query<{ config: unknown }>(
        'SELECT config FROM app.workflow WHERE id = $1 FOR UPDATE',
        [workflowId]
      );
      const abgebrochen = await wartendeLaeufeSichern(
        client,
        workflowId,
        cur.rows[0]!.config,
        config,
        abbrechen
      );
      await client.query('UPDATE app.workflow SET config = $2 WHERE id = $1', [
        workflowId,
        JSON.stringify(config),
      ]);
      await client.query('COMMIT');
      return abgebrochen;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function lauf(runId: number) {
    const r = await halter.db!.query<{ status: string; error: string | null }>(
      'SELECT status, error FROM app.workflow_run WHERE id = $1',
      [runId]
    );
    const s = await halter.db!.query<{ node_id: string; status: string; output: unknown }>(
      'SELECT node_id, status, output FROM app.workflow_run_step WHERE run_id = $1 ORDER BY step_index',
      [runId]
    );
    return { ...r.rows[0]!, schritte: s.rows.map((x) => `${x.node_id}:${x.status}`), roh: s.rows };
  }

  it('S1 Kontrolle: ohne Änderung läuft der Schritt nach der Freigabe', async () => {
    const { runId } = await wartenderLauf();
    const res = await resumeWorkflowRun(runId, 'approved', 'bernd');
    expect(res.status).toBe('success');
    expect((await lauf(runId)).schritte).toContain('nachher:success');
  });

  it('S2 eine Änderung an einem anderen Schritt speichert ohne Rückfrage, der Lauf nimmt die neue Fassung', async () => {
    const { workflowId, runId } = await alterLauf();
    expect(await speichern(workflowId, grundform('neu'))).toEqual([]);
    await resumeWorkflowRun(runId, 'approved', 'bernd');
    const l = await lauf(runId);
    expect(l.status).toBe('success');
    expect(l.roh.find((x) => x.node_id === 'nachher')?.output).toBe('neu');
  });

  it('S3 Speichern ohne den Wartepunkt fragt nach (409) und schreibt nichts', async () => {
    const { workflowId, runId } = await alterLauf();
    await expect(speichern(workflowId, ohneFreigabe())).rejects.toMatchObject({
      statusCode: 409,
      code: 'WAITING_RUNS_AFFECTED',
      details: { runs: [{ runId, nodeId: 'freigabe', nodeType: 'approval', grund: 'entfernt' }] },
    });
    const cfg = await halter.db!.query<{ config: { nodes: Array<{ id: string }> } }>(
      'SELECT config FROM app.workflow WHERE id = $1',
      [workflowId]
    );
    expect(cfg.rows[0]!.config.nodes.map((x) => x.id)).toContain('freigabe');
    expect((await lauf(runId)).status).toBe('waiting');
  });

  it('S3 mit Bestätigung bricht den Lauf ab — eine spätere Freigabe setzt nichts mehr fort', async () => {
    const { workflowId, runId } = await alterLauf();
    expect(await speichern(workflowId, ohneFreigabe(), true)).toEqual([runId]);
    const l = await lauf(runId);
    expect(l.status).toBe('aborted');
    expect(l.error).toContain('Abgebrochen beim Speichern');
    expect(l.schritte).toContain('freigabe:error');
    await expect(resumeWorkflowRun(runId, 'approved', 'bernd')).rejects.toMatchObject({
      code: 'NOT_WAITING',
    });
  });

  it('S3 am Speichern vorbei: das Fortsetzen endet als error mit Grund statt als success', async () => {
    const { workflowId, runId } = await alterLauf();
    await konfigSetzen(workflowId, ohneFreigabe());
    await expect(resumeWorkflowRun(runId, 'approved', 'bernd')).rejects.toMatchObject({
      statusCode: 409,
      code: 'WAIT_POINT_GONE',
    });
    const l = await lauf(runId);
    expect(l.status).toBe('error');
    expect(l.error).toContain('wurde aus dem Workflow entfernt');
    expect(l.schritte).toEqual(['vor:success', 'freigabe:error']);
  });

  it('S4 Wartepunkt mit neuer Kennung ersetzt: ebenso error', async () => {
    const { workflowId, runId } = await alterLauf();
    const c = grundform();
    c.nodes = c.nodes.map((x) => (x.id === 'freigabe' ? { ...x, id: 'freigabe2' } : x));
    c.edges = [
      e('start', 'vor'),
      e('vor', 'freigabe2'),
      e('freigabe2', 'nachher', 'approved'),
      e('freigabe2', 'abgelehnt', 'rejected'),
    ];
    await konfigSetzen(workflowId, c);
    await expect(resumeWorkflowRun(runId, 'approved', 'bernd')).rejects.toMatchObject({
      code: 'WAIT_POINT_GONE',
    });
    expect((await lauf(runId)).status).toBe('error');
  });

  it('S5 Kante „approved“ entfernt: Speichern fragt nach, Fortsetzen am Speichern vorbei endet als error', async () => {
    const { workflowId, runId } = await alterLauf();
    const c = grundform();
    c.edges = c.edges.filter((x) => x.sourceHandle !== 'approved');
    await expect(speichern(workflowId, c)).rejects.toMatchObject({
      details: { runs: [{ grund: 'ausgang_entfernt', ausgang: 'approved' }] },
    });
    await konfigSetzen(workflowId, c);
    await expect(resumeWorkflowRun(runId, 'approved', 'bernd')).rejects.toMatchObject({
      code: 'WAIT_POINT_GONE',
    });
    expect((await lauf(runId)).error).toContain('Ausgang „approved“');
  });

  it('F1 ein Lauf mit gehaltener Fassung setzt mit ihr fort, nicht mit der umgebauten (ADR 0418)', async () => {
    const { workflowId, runId } = await wartenderLauf();
    expect(await speichern(workflowId, grundform('neu'))).toEqual([]);
    await resumeWorkflowRun(runId, 'approved', 'bernd');
    const l = await lauf(runId);
    expect(l.status).toBe('success');
    expect(l.roh.find((x) => x.node_id === 'nachher')?.output).toBe('alt');
  });

  it('F2 Speichern ohne den Wartepunkt fragt nicht nach — der Lauf trägt seine Fassung und endet richtig', async () => {
    const { workflowId, runId } = await wartenderLauf();
    expect(await speichern(workflowId, ohneFreigabe())).toEqual([]);
    expect((await resumeWorkflowRun(runId, 'approved', 'bernd')).status).toBe('success');
    expect((await lauf(runId)).schritte).toEqual([
      'vor:success',
      'freigabe:success',
      'nachher:success',
    ]);
  });

  it('F3 ein neuer Lauf nach dem Umbau nimmt die neue Fassung', async () => {
    const { workflowId } = await wartenderLauf();
    await speichern(workflowId, ohneFreigabe());
    const neu = await startWorkflow(workflowId, { startedBy: 'anna' });
    expect(neu.status).toBe('success');
    expect((await lauf(neu.runId)).schritte).toEqual(['vor:success', 'nachher:success']);
  });

  it('B4 der entschiedene Wartepunkt steht im Protokoll auf success, mit Entscheidung und Entscheider', async () => {
    const { runId } = await wartenderLauf();
    await resumeWorkflowRun(runId, 'rejected', 'bernd');
    const l = await lauf(runId);
    expect(l.schritte).toEqual(['vor:success', 'freigabe:success', 'abgelehnt:success']);
    expect(l.roh.find((x) => x.node_id === 'freigabe')?.output).toEqual({
      message: 'Bitte freigeben',
      decision: 'rejected',
      decidedBy: 'bernd',
    });
  });

  it('B4 zwei Freigaben hintereinander: die erste ist entschieden, die Freigabe-Liste nennt die zweite', async () => {
    const c = grundform();
    c.nodes.push(n('freigabe2', 'approval', { message: 'Zweite Freigabe' }));
    c.edges = [
      e('start', 'vor'),
      e('vor', 'freigabe'),
      e('freigabe', 'freigabe2', 'approved'),
      e('freigabe', 'abgelehnt', 'rejected'),
      e('freigabe2', 'nachher', 'approved'),
    ];
    const { runId } = await wartenderLauf(c);
    expect((await resumeWorkflowRun(runId, 'approved', 'bernd')).status).toBe('waiting');

    const l = await lauf(runId);
    expect(l.schritte).toEqual(['vor:success', 'freigabe:success', 'freigabe2:waiting']);
    // The same query as the approval list (`GET /apps/:appId/approvals`).
    const liste = await halter.db!.query<{ message: string }>(
      `SELECT s.output->>'message' AS message FROM app.workflow_run r
         LEFT JOIN LATERAL (SELECT output FROM app.workflow_run_step
                             WHERE run_id = r.id AND status = 'waiting'
                             ORDER BY step_index DESC LIMIT 1) s ON true
        WHERE r.id = $1 AND r.status = 'waiting'`,
      [runId]
    );
    expect(liste.rows[0]?.message).toBe('Zweite Freigabe');

    await resumeWorkflowRun(runId, 'approved', 'carla');
    expect((await lauf(runId)).schritte).toEqual([
      'vor:success',
      'freigabe:success',
      'freigabe2:success',
      'nachher:success',
    ]);
  });

  it('B4 Migration 208 trägt den Endstand im Bestand nach und lässt den aktuellen Wartepunkt stehen', async () => {
    const c = grundform();
    c.nodes.push(n('freigabe2', 'approval', { message: 'Zweite Freigabe' }));
    c.edges = [e('start', 'vor'), e('vor', 'freigabe'), e('freigabe', 'freigabe2', 'approved')];
    const fertig = await wartenderLauf();
    const wartend = await wartenderLauf(c);
    await resumeWorkflowRun(fertig.runId, 'approved', 'bernd');
    await resumeWorkflowRun(wartend.runId, 'approved', 'bernd');
    // State before the fix: the decided steps stayed on `waiting`.
    await halter.db!.query(
      `UPDATE app.workflow_run_step SET status = 'waiting'
        WHERE run_id = ANY($1) AND node_id IN ('freigabe', 'freigabe2')`,
      [[fertig.runId, wartend.runId]]
    );
    const sql = readFileSync(
      resolve(
        import.meta.dirname,
        '../../../../db/migrations/208_workflow_wartepunkt_endstand.sql'
      ),
      'utf8'
    );
    await halter.db!.query(sql);
    expect((await lauf(fertig.runId)).schritte).toContain('freigabe:success');
    expect((await lauf(wartend.runId)).schritte).toEqual([
      'vor:success',
      'freigabe:success',
      'freigabe2:waiting',
    ]);
  });

  it('S6 ein deaktivierter Workflow setzt wartende Läufe fort (ADR 0309: Deaktivieren stoppt nur neue Starts)', async () => {
    const { workflowId, runId } = await wartenderLauf();
    await halter.db!.query('UPDATE app.workflow SET is_active = false WHERE id = $1', [workflowId]);
    const res = await resumeWorkflowRun(runId, 'approved', 'bernd');
    expect(res.status).toBe('success');
    expect((await lauf(runId)).schritte).toContain('nachher:success');
  });

  it('der Bau-Assistent nummeriert die Knoten neu — update_workflow fragt nach und bricht erst nach Bestätigung ab', async () => {
    // Built via `steps`: vor = n0, freigabe = n1, nachher = n2.
    const steps = [
      { type: 'set_variable', key: 'vor', value: 'ja' },
      { type: 'approval', message: 'Bitte freigeben' },
      { type: 'set_variable', key: 'nachher', value: 'alt' },
    ];
    const tool = AGENT_TOOLS.find((t) => t.definition.name === 'update_workflow')!;
    const ctx = { appId: null, username: 'admin' };
    const { workflowId, runId } = await alterLauf(grundform());
    await tool.handler({ workflowId, steps }, ctx).catch(() => undefined);
    // The basic form has no `n1` — on it the run waits at `freigabe`, the new version does not know it.
    expect((await lauf(runId)).status).toBe('waiting');
    await expect(tool.handler({ workflowId, steps }, ctx)).rejects.toMatchObject({
      code: 'WAITING_RUNS_AFFECTED',
    });

    const out = JSON.parse(
      await tool.handler({ workflowId, steps, abortWaitingRuns: true }, ctx)
    ) as { abortedRuns?: number[] };
    expect(out.abortedRuns).toEqual([runId]);
    expect((await lauf(runId)).status).toBe('aborted');
  });
});
