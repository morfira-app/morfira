import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * AI costs without double counting (ADR 0463) against a **real**, fully migrated Postgres: the
 * columns from mig. 272, the marker with microseconds, `ON CONFLICT` on the partial index, the
 * view's sum and the AI quota are seen only by the database — the stand-in accepts any SQL.
 *
 * The scenario from the assignment: **one** call Apps → Core (Morfira counts it, the Core reports
 * its costs in euros along with it) and **one** heartbeat in the Core (picked up). Sum = two calls,
 * none counted twice; the heartbeat counts toward the sum but not toward the quota.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));
vi.mock('../services/ops/alerts.js', () => ({ raiseOpsAlert: vi.fn() }));

const CORE = {
  id: 0,
  appId: null,
  name: 'Umgebung (.env)',
  slug: 'env',
  provider: 'openai-compatible',
  config: { baseUrl: 'http://core.test/v1', forwardEndUser: true },
  secretRef: null,
  isActive: true,
};
vi.mock('../services/ai/llm-connections.js', () => ({
  AI_DEFAULT_CONNECTION_KEY: 'ai.default_connection',
  listLlmConnections: vi.fn(async () => [CORE]),
  buildProviderConfig: vi.fn(async () => ({ baseUrl: 'http://core.test/v1', apiKey: 'apps-key' })),
}));

const { holeCoreKosten, resetCoreKostenStand } = await import('../services/ai/core-kosten.js');
const { getAiUsageOverview, recordAiUsage } = await import('../services/ai/ai-usage.js');
const { kostenErmitteln, previewCostBackfill } = await import('../services/ai/ai-cost.js');
const { assertWithinAiBudget, createAiBudget, listAiBudgets } =
  await import('../services/ai/ai-budget.js');

/** What the Core hands out on pickup — with a booking from Morfira that it must never deliver. */
const HEARTBEAT = {
  id: 'agent_runs:6f1f2c58-0000-4000-8000-000000000001',
  created_at: '',
  source: 'heartbeat',
  type: 'agent',
  name: 'buchhalter',
  model: 'gpt-4o-mini',
  tokens_in: 30,
  tokens_out: 20,
  cost: 0.07,
  ok: true,
  request_id: 'hb-1',
};

describe.skipIf(!URL)('KI-Kosten aus dem Core gegen Postgres (ADR 0463)', () => {
  const abrufe: string[] = [];
  let buchungen: Array<Record<string, unknown>> = [];
  const fakeCore = (async (url: string) => {
    abrufe.push(url);
    return new Response(
      JSON.stringify({
        currency: 'EUR',
        bookings: buchungen,
        next: buchungen.length
          ? `${String(buchungen.at(-1)!['created_at'])}|${String(buchungen.at(-1)!['id'])}`
          : decodeURIComponent(url.split('after=')[1] ?? ''),
        more: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as unknown as typeof fetch;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'app' AND table_name = 'ai_usage' AND column_name = 'source'`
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
    resetCoreKostenStand();
    abrufe.length = 0;
    await halter.db!.query('DELETE FROM app.ai_usage');
    await halter.db!.query('DELETE FROM app.ai_budget');
    // A heartbeat from an hour ago — within today and the view.
    const vorEinerStunde = new Date(Date.now() - 3_600_000).toISOString().replace('Z', '123+00:00');
    buchungen = [
      { ...HEARTBEAT, created_at: vorEinerStunde },
      { ...HEARTBEAT, id: 'chat_history:aus-apps', source: 'apps', created_at: vorEinerStunde },
    ];
  });

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.ai_usage');
    await halter.db?.query('DELETE FROM app.ai_budget');
    await halter.db?.end();
  });

  /** A call Apps → Core: the counting point books it with the costs that the Core reported. */
  async function aufrufUeberDenCore(): Promise<void> {
    const usage = { inputTokens: 7, outputTokens: 5, cost: 0.017, currency: 'EUR' };
    const kosten = await kostenErmitteln(usage, 'env', 'gpt-4o-mini', 'openai-compatible');
    expect(kosten.source).toBe('provider');
    await recordAiUsage({
      bearer: 'meister',
      appId: null,
      kind: 'chat',
      runId: null,
      actionId: null,
      workflowId: null,
      model: 'gpt-4o-mini',
      connectionSlug: 'env',
      inputTokens: 7,
      outputTokens: 5,
      estimated: false,
      cost: kosten.cost,
      currency: kosten.currency,
      costSource: kosten.source,
      durationMs: 10,
      ok: true,
      errorCode: null,
      dataLocation: 'local',
      pii: null,
    });
  }

  it('ein Aufruf aus Morfira und ein Heartbeat im Core ergeben zwei Aufrufe — keiner doppelt', async () => {
    await aufrufUeberDenCore();
    expect(await holeCoreKosten(fakeCore)).toMatchObject({ kind: 'ok', imported: 1 });

    const sicht = await getAiUsageOverview();
    expect(sicht.total.calls).toBe(2);
    expect(sicht.total.converted).toMatchObject({ currency: 'EUR', missing: [] });
    expect(sicht.total.converted.amount).toBeCloseTo(0.017 + 0.07, 8);
    const je = Object.fromEntries(sicht.bySource.map((b) => [b.key, b]));
    expect(je['apps']!.calls).toBe(1);
    expect(je['core']!.calls).toBe(1);
    expect(je['core']!.sourceTokens.provider).toBe(50);
    expect(sicht.bySourceDetail.map((b) => b.key).sort()).toEqual([
      'apps|chat',
      'core|core:heartbeat:buchhalter',
    ]);
    expect(sicht.byKind.map((b) => b.key).sort()).toEqual(['chat', 'core']);
    expect(sicht.core).toMatchObject({ kind: 'ok', connection: 'Umgebung (.env)' });
  });

  it('der zweite Abruf legt nichts an — die Marke ist die Zeile, mit Mikrosekunden', async () => {
    expect(await holeCoreKosten(fakeCore)).toMatchObject({ kind: 'ok', imported: 1 });
    // The Core delivered the same booking once more (e.g. after a restart before the retrieval).
    expect(await holeCoreKosten(fakeCore)).toMatchObject({ kind: 'ok', imported: 0 });
    const { rows } = await halter.db!.query(
      `SELECT source, kind, bearer, cost::float AS cost, currency, cost_source, request_id,
              core_booking_id, app_id
         FROM app.ai_usage`
    );
    expect(rows).toEqual([
      {
        source: 'core',
        kind: 'core',
        bearer: 'core:heartbeat:buchhalter',
        cost: 0.07,
        currency: 'EUR',
        cost_source: 'provider',
        request_id: 'hb-1',
        core_booking_id: HEARTBEAT.id,
        app_id: null,
      },
    ]);
    const marke = decodeURIComponent(abrufe[1]!.split('after=')[1]!);
    expect(marke).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}123\+00:00\|agent_runs:/);
  });

  it('ohne Marke beginnt der Abruf beim Anfang der Sicht', async () => {
    buchungen = [];
    await holeCoreKosten(fakeCore);
    const [zeit, kennung] = decodeURIComponent(abrufe[0]!.split('after=')[1]!).split('|');
    expect(kennung).toBe('');
    const tage = (Date.now() - Date.parse(zeit!)) / 86_400_000;
    expect(tage).toBeGreaterThan(29.9);
    expect(tage).toBeLessThan(30.1);
  });

  it('der Heartbeat zählt zur Summe, aber nicht zum Kontingent', async () => {
    await aufrufUeberDenCore();
    await holeCoreKosten(fakeCore);
    await createAiBudget(
      { scope: 'instance', limitTokens: 50, warnPercent: 80, enforce: true, active: true },
      'meister'
    );
    const { rules } = await listAiBudgets();
    expect(rules[0]).toMatchObject({ usedTokens: 12, state: 'ok' });
    // 12 tokens from Morfira, 50 from the Core: if the heartbeat counted, the limit (50) would be reached.
    await expect(assertWithinAiBudget({ kind: 'chat', appId: null })).resolves.toBeUndefined();
  });

  it('die Nachberechnung lässt abgeholte Zeilen ohne Preis in Ruhe', async () => {
    buchungen = [{ ...buchungen[0]!, cost: null }];
    await holeCoreKosten(fakeCore);
    await halter.db!.query(
      `INSERT INTO app.ai_price (connection_slug, model, input_per_million, output_per_million, currency)
       VALUES ('env', NULL, 1, 1, 'EUR')`
    );
    try {
      expect((await previewCostBackfill()).rows).toBe(0);
    } finally {
      await halter.db!.query(`DELETE FROM app.ai_price WHERE connection_slug = 'env'`);
    }
  });

  it('die Spalten halten zusammen: `core` nur mit Kennung, `apps` nie mit einer', async () => {
    await expect(
      halter.db!.query(
        `INSERT INTO app.ai_usage (bearer, kind, source) VALUES ('x', 'core', 'core')`
      )
    ).rejects.toThrow(/ai_usage_source/);
    await expect(
      halter.db!.query(
        `INSERT INTO app.ai_usage (bearer, kind, core_booking_id) VALUES ('x', 'chat', 'a:1')`
      )
    ).rejects.toThrow(/ai_usage_source/);
  });
});
