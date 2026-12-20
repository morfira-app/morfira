import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **Turning on the assistant — with a Core that really asks back** (ADR 0546, addendum;
 * acceptance check 2026-11-29). On connecting, Core fetches the tool list via `POST /mcp`, with the
 * token that Morfira has just given it. But the access on behalf of a person applies only when the
 * switch is on — if the switch was still off at connecting, Morfira rejected its own Core with 401,
 * and the switch could never be turned on on a real instance.
 *
 * No test had found it because Core was stubbed everywhere and never asked back. Here it asks
 * back: through the real route, against a real, fully migrated Postgres.
 *
 * Runs only with `TEST_PG_URL` (throwaway DB, name with `test`/`wegwerf`).
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool; app?: ReturnType<typeof import('../app.js').createApp> } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const core = vi.hoisted(() => ({
  /** What Core got from Morfira when fetching the tool list. */
  abrufe: [] as Array<{ status: number; werkzeuge: number }>,
  /** Core is not reachable. */
  aus: false,
}));
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/core-agenten.js')>()),
  // Core, as far as it matters here: it takes address and token and uses them to fetch the tool list —
  // just as its MCP connector does when connecting. If it does not get it, connecting fails.
  coreAgenten: vi.fn(async (pfad: string, o: { body?: Record<string, unknown> } = {}) => {
    if (pfad !== '/on-behalf-server') throw new Error(`unerwarteter Core-Aufruf: ${pfad}`);
    const { AppError } = await import('../middleware/error-handler.js');
    if (core.aus) throw new AppError(502, 'CONNECTOR_ERROR', 'Core nicht erreichbar');
    const res = await request(halter.app!)
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Bearer ${String(o.body!['token'])}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools =
      (res.body as { result?: { tools?: unknown[] } } | undefined)?.result?.tools ??
      // The response can come as an event stream — then the JSON follows `data: `.
      (
        JSON.parse(/^data: (.*)$/m.exec(res.text ?? '')?.[1] ?? '{}') as {
          result?: { tools?: unknown[] };
        }
      ).result?.tools ??
      [];
    core.abrufe.push({ status: res.status, werkzeuge: tools.length });
    if (res.status !== 200) throw new AppError(502, 'CONNECTOR_ERROR', 'Discovery failed');
    return { tools: tools.map((t) => (t as { name: string }).name) };
  }),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
halter.app = createApp();

describe.skipIf(!URL)('Assistent einschalten (Postgres, Core fragt zurück)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const token = (username: string, isAdmin: boolean) =>
    signToken({
      userId: 1,
      username,
      displayName: username,
      domain: 'morfira',
      roles: [],
      isAdmin,
      isSuperAdmin: false,
    });
  const schalte = (an: boolean, wer = 'chefin', admin = true) =>
    request(halter.app!)
      .put('/api/assistent/einstellungen')
      .set('Authorization', `Bearer ${token(wer, admin)}`)
      .send({ erlaubt: an });
  const schalter = async () =>
    (await sql("SELECT value FROM app.instance_setting WHERE key = 'assistent.erlaubt'")).rows[0]
      ?.value ?? null;
  const zugaenge = async () =>
    (
      await sql(
        'SELECT count(*)::int AS n FROM app.mcp_client WHERE im_auftrag = true AND revoked_at IS NULL'
      )
    ).rows[0].n as number;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  beforeEach(async () => {
    core.abrufe = [];
    core.aus = false;
    await sql("DELETE FROM app.instance_setting WHERE key = 'assistent.erlaubt'");
    await sql('DELETE FROM app.mcp_client WHERE im_auftrag = true');
  });

  afterAll(async () => {
    await halter.db?.query("DELETE FROM app.instance_setting WHERE key = 'assistent.erlaubt'");
    await halter.db?.query('DELETE FROM app.mcp_client WHERE im_auftrag = true');
    await halter.db?.end();
  });

  it('aus dem ausgeschalteten Zustand: Der Core bekommt die Werkzeugliste, der Schalter steht', async () => {
    const res = await schalte(true);
    expect(res.status).toBe(200);
    // The core of the bug: 401 came here because the switch was still off when connecting.
    expect(core.abrufe).toHaveLength(1);
    expect(core.abrufe[0]!.status).toBe(200);
    expect(core.abrufe[0]!.werkzeuge).toBeGreaterThan(0);
    expect(res.body.data).toMatchObject({ erlaubt: true, werkzeuge: core.abrufe[0]!.werkzeuge });
    expect(await schalter()).toBe('true');
    expect(await zugaenge()).toBe(1);
  });

  it('scheitert der Core, steht der Schalter danach wieder aus', async () => {
    core.aus = true;
    const res = await schalte(true);
    expect(res.status).toBe(502);
    expect(await schalter()).toBe('false');
  });

  it('war er schon an und das erneute Anschließen scheitert, bleibt er an', async () => {
    expect((await schalte(true)).status).toBe(200);
    core.aus = true;
    expect((await schalte(true)).status).toBe(502);
    expect(await schalter()).toBe('true');
  });

  it('ausschalten fragt den Core nicht — und danach bekommt auch er nichts mehr', async () => {
    expect((await schalte(true)).status).toBe(200);
    core.abrufe = [];
    const res = await schalte(false);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ erlaubt: false });
    expect(core.abrufe).toEqual([]);
    expect(await schalter()).toBe('false');
  });

  it('nur ein Admin schaltet', async () => {
    expect((await schalte(true, 'anna', false)).status).toBe(403);
    expect(await schalter()).toBeNull();
    expect(core.abrufe).toEqual([]);
  });
});
