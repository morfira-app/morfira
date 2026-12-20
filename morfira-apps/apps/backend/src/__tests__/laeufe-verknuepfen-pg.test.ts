import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Linking runs (ADR 0466) against a **real**, fully migrated Postgres: the columns from mig. 274,
 * the AI costs per run in the drilldown and the search by identifier — the stand-in would accept any SQL.
 *
 * The scenario: **one** request starts two workflow runs and one action (all with the same
 * identifier). Each run shows only **its own** AI costs — via the run columns, not via the identifier —,
 * the action inside the workflow counts toward both, and a call to the Core is recognized as such.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf` (throwaway).
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));

const { recordAiUsage } = await import('../services/ai/ai-usage.js');
const { getRunDetail, laeufeMitKennung } = await import('../services/monitoring-service.js');
const { imFadenDesLaufs } = await import('../services/request-context.js');
const { runInWorkflowLauf } = await import('../services/records/daten-lauf.js');
const { runInAktionsLauf } = await import('../services/ai/cost-bearer.js');

const FADEN = 'faden-k6';

describe.skipIf(!URL)('Läufe verknüpfen gegen Postgres (ADR 0466)', () => {
  const ids = { app: 0, action: 0, workflow: 0, lauf1: 0, lauf2: 0, aktion: 0 };

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'app' AND table_name = 'ai_usage' AND column_name = 'an_core'`
    );
    if (da.rowCount === 0) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  beforeEach(async () => {
    const db = halter.db!;
    await db.query('DELETE FROM app.ai_usage');
    await db.query('DELETE FROM app.workflow_run WHERE request_id = $1', [FADEN]);
    await db.query('DELETE FROM app.application_action_run WHERE request_id = $1', [FADEN]);
    const kurz = `k6_${Math.random().toString(36).slice(2, 10)}`;
    ids.app = (
      await db.query<{ id: number }>(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'K6', '{}', $2) RETURNING id",
        [kurz, kurz]
      )
    ).rows[0]!.id;
    ids.action = (
      await db.query<{ id: number }>(
        `INSERT INTO app.application_action (app_id, name, config, created_by)
         VALUES ($1, 'Zusammenfassen', '{"steps":[]}', 'admin') RETURNING id`,
        [ids.app]
      )
    ).rows[0]!.id;
    ids.workflow = (
      await db.query<{ id: number }>(
        `INSERT INTO app.workflow (name, trigger_type, config, created_by)
         VALUES ($1, 'manual', '{"steps":[]}', 'admin') RETURNING id`,
        [`Mahnlauf ${kurz}`]
      )
    ).rows[0]!.id;
    const lauf = async () =>
      (
        await db.query<{ id: number }>(
          `INSERT INTO app.workflow_run (workflow_id, status, started_by, request_id, started_at)
           VALUES ($1, 'success', 'admin', $2, now()) RETURNING id`,
          [ids.workflow, FADEN]
        )
      ).rows[0]!.id;
    ids.lauf1 = await lauf();
    ids.lauf2 = await lauf();
    ids.aktion = (
      await db.query<{ id: number }>(
        `INSERT INTO app.application_action_run (action_id, app_id, status, started_by, request_id)
         VALUES ($1, $2, 'success', 'admin', $3) RETURNING id`,
        [ids.action, ids.app, FADEN]
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.ai_usage');
    await halter.db?.end();
  });

  function aufruf(cost: number | null, anCore: boolean): Promise<void> {
    return recordAiUsage({
      bearer: 'admin',
      appId: null,
      kind: 'step',
      runId: null,
      actionId: null,
      workflowId: null,
      model: 'm',
      connectionSlug: anCore ? 'env' : 'fremd',
      inputTokens: 10,
      outputTokens: 5,
      estimated: false,
      cost,
      currency: cost === null ? null : 'EUR',
      costSource: cost === null ? 'none' : 'provider',
      durationMs: 5,
      ok: true,
      errorCode: null,
      dataLocation: anCore ? 'local' : 'external',
      pii: null,
      anCore,
    });
  }

  async function buche(): Promise<void> {
    await imFadenDesLaufs(FADEN, async () => {
      // Run 1: one call to the Core, one without a price, and an action in the workflow (to the Core).
      await runInWorkflowLauf(ids.lauf1, async () => {
        await aufruf(0.02, true);
        await aufruf(null, false);
        await runInAktionsLauf(ids.aktion, () => aufruf(0.03, true));
      });
      // Run 2 of the same request: only a third-party provider.
      await runInWorkflowLauf(ids.lauf2, () => aufruf(0.5, false));
    });
  }

  it('jede Zeile trägt Kennung, Lauf und „an den Core“ (Mig. 274)', async () => {
    await buche();
    const { rows } = await halter.db!.query(
      `SELECT request_id, workflow_run_id, action_run_id, an_core FROM app.ai_usage ORDER BY id`
    );
    expect(rows).toEqual([
      { request_id: FADEN, workflow_run_id: ids.lauf1, action_run_id: null, an_core: true },
      { request_id: FADEN, workflow_run_id: ids.lauf1, action_run_id: null, an_core: false },
      { request_id: FADEN, workflow_run_id: ids.lauf1, action_run_id: ids.aktion, an_core: true },
      { request_id: FADEN, workflow_run_id: ids.lauf2, action_run_id: null, an_core: false },
    ]);
  });

  it('der Drilldown zeigt die Kosten **dieses** Laufs, nicht die der Kennung', async () => {
    await buche();
    const eins = await getRunDetail('workflow', ids.lauf1, { isAdmin: true });
    expect(eins?.requestId).toBe(FADEN);
    expect(eins?.ki).toEqual({
      aufrufe: 3,
      anCore: 2,
      ohnePreis: 1,
      kosten: [{ currency: 'EUR', amount: 0.05 }],
    });
    const zwei = await getRunDetail('workflow', ids.lauf2, { isAdmin: true });
    // No call to the Core — so no jump there (the UI reads `anCore`).
    expect(zwei?.ki).toEqual({
      aufrufe: 1,
      anCore: 0,
      ohnePreis: 0,
      kosten: [{ currency: 'EUR', amount: 0.5 }],
    });
    const aktion = await getRunDetail('action', ids.aktion, { isAdmin: true });
    expect(aktion?.requestId).toBe(FADEN);
    expect(aktion?.ki).toMatchObject({ aufrufe: 1, anCore: 1 });
  });

  it('ohne Admin-Sicht keine Kosten — die Kennung bleibt', async () => {
    await buche();
    const d = await getRunDetail('workflow', ids.lauf1, { isAdmin: false });
    expect(d?.ki).toBeUndefined();
    expect(d?.requestId).toBe(FADEN);
  });

  it('ein Lauf ohne KI-Aufruf hat null Aufrufe, keine Kosten', async () => {
    const d = await getRunDetail('workflow', ids.lauf2, { isAdmin: true });
    expect(d?.ki).toEqual({ aufrufe: 0, anCore: 0, ohnePreis: 0, kosten: [] });
  });

  it('die Kennung findet alle Läufe, die sie tragen — und eine fremde keinen', async () => {
    const l = await laeufeMitKennung(FADEN);
    expect(l.map((x) => `${x.kind}:${x.id}`).sort()).toEqual(
      [`action:${ids.aktion}`, `workflow:${ids.lauf1}`, `workflow:${ids.lauf2}`].sort()
    );
    expect(l.find((x) => x.kind === 'workflow')?.objectName).toMatch(/^Mahnlauf /);
    expect(await laeufeMitKennung('niemand')).toEqual([]);
  });

  it('wird ein Lauf aufgeräumt, bleibt seine Verbrauchszeile — ohne Lauf', async () => {
    await buche();
    await halter.db!.query('DELETE FROM app.workflow_run WHERE id = $1', [ids.lauf2]);
    const { rows } = await halter.db!.query(
      'SELECT workflow_run_id FROM app.ai_usage WHERE cost = 0.5'
    );
    expect(rows).toEqual([{ workflow_run_id: null }]);
  });
});
