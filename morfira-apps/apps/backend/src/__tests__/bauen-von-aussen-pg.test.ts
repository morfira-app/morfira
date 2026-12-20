import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Building from outside against a **real**, fully migrated Postgres (ADR 0427, migration 257).
 *
 * A mocked pool checks neither the condition on `mcp_client.bauen_bis` nor whether run, checkpoint and
 * session fit together. Demonstrated:
 *
 * - The build approval exists only on a personal access and for at most 7 days (database condition);
 *   it takes effect only with the switch `mcp.bauen` and as long as it runs.
 * - Two changing calls through the real MCP server form **one** build session with one run and one
 *   checkpoint; `build_finish` checks, closes and records the run (tools, reason, checkpoint).
 * - Without a change the checkpoint is discarded.
 * - Idleness closes a session as “ruhe” (idle), a revoked access as “entzogen” (revoked).
 * - `create_app` opens the session of the new app and adds it to the access's app list.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const { resolveMcpClient } = await import('../mcp/client.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');
const { ruhendeSitzungenSchliessen } = await import('../services/mcp-bau.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

const sha = (t: string) => createHash('sha256').update(t).digest('hex');

describe.skipIf(!URL)('Bauen von außen (Postgres)', () => {
  let appId = 0;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);

  /** A personal access of the admin, with build approval; returns the token. */
  async function zugang(opts: { bauenTage?: number | null; appIds?: number[] } = {}) {
    const token = randomBytes(24).toString('hex');
    const tage = opts.bauenTage === undefined ? 7 : opts.bauenTage;
    const r = await sql(
      `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, expires_at, verantwortlich, besitzer,
         bauen_bis)
       VALUES ('claude-code', $1, '[]', $2::jsonb, now() + interval '30 days', 'admin', 'admin',
         CASE WHEN $3::int IS NULL THEN NULL ELSE now() + make_interval(days => $3::int) END)
       RETURNING id`,
      [sha(token), JSON.stringify(opts.appIds ?? []), tage]
    );
    return { token, id: r.rows[0].id as number };
  }

  async function mcp(token: string) {
    const client = await resolveMcpClient(`Bearer ${token}`);
    if (!client) throw new Error('Zugang nicht aufgelöst');
    const server = buildAppsMcpServer(client);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'probe', version: '1' });
    await c.connect(b);
    // Like the route: bearer and proof for everything the call writes (ADR 0420).
    const rufe = (name: string, args: Record<string, unknown>) =>
      runWithCostBearer(
        { bearer: `mcp:claude-code#${client.id}`, verantwortlich: 'admin', ausfuehrend: 'mcp' },
        () => c.callTool({ name, arguments: args })
      );
    return { client, rufe };
  }

  const schalter = (key: string, an: boolean) =>
    sql(
      `INSERT INTO app.instance_setting (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, String(an)]
    );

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
    const slug = `bau-${Date.now()}`;
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Werkstatt', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    await schalter('mcp.persoenliche_zugaenge', true);
    await schalter('mcp.bauen', true);
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('die Freigabe gibt es nur persönlich und höchstens 7 Tage (Datenbank)', async () => {
    const zuLang = sql(
      `INSERT INTO app.mcp_client (name, token_hash, scopes, expires_at, verantwortlich, besitzer, bauen_bis)
       VALUES ('x', $1, '[]', now() + interval '30 days', 'admin', 'admin', now() + interval '8 days')`,
      [sha('zu-lang')]
    );
    await expect(zuLang).rejects.toMatchObject({ code: '23514' });
    const projekt = sql(
      `INSERT INTO app.mcp_client (name, token_hash, scopes, expires_at, verantwortlich, bauen_bis)
       VALUES ('x', $1, '[]', now() + interval '30 days', 'admin', now() + interval '1 day')`,
      [sha('projekt')]
    );
    await expect(projekt).rejects.toMatchObject({ code: '23514' });
  });

  it('die Freigabe wirkt nur mit Schalter und solange sie läuft', async () => {
    const { token, id } = await zugang();
    expect((await resolveMcpClient(`Bearer ${token}`))?.bauen).toBe(true);
    await schalter('mcp.bauen', false);
    expect((await resolveMcpClient(`Bearer ${token}`))?.bauen).toBeUndefined();
    await schalter('mcp.bauen', true);
    await sql(`UPDATE app.mcp_client SET bauen_bis = now() - interval '1 minute' WHERE id = $1`, [
      id,
    ]);
    expect((await resolveMcpClient(`Bearer ${token}`))?.bauen).toBeUndefined();
    const ohne = await zugang({ bauenTage: null });
    expect((await resolveMcpClient(`Bearer ${ohne.token}`))?.bauen).toBeUndefined();
  });

  it('zwei Bau-Aufrufe = eine Sitzung, ein Lauf, ein Checkpoint; build_finish schließt', async () => {
    const { token, id } = await zugang();
    const { rufe } = await mcp(token);
    const versionenVorher = (
      await sql('SELECT count(*)::int AS n FROM app.application_version WHERE app_id = $1', [appId])
    ).rows[0].n;

    const r1 = await rufe('build_define_collection', {
      appId,
      collection: 'auftraege',
      fields: [
        { name: 'titel', type: 'text', label: 'Titel', required: true },
        { name: 'betrag', type: 'number', label: 'Betrag' },
      ],
    });
    expect(r1.isError, JSON.stringify(r1.content)).toBeFalsy();
    const r2 = await rufe('build_create_page', { appId, slug: 'auftraege', title: 'Aufträge' });
    expect(r2.isError, JSON.stringify(r2.content)).toBeFalsy();

    const sitzungen = await sql(
      'SELECT run_id, checkpoint_id, jsonb_array_length(aufrufe) AS n, geschlossen FROM app.mcp_bau_sitzung WHERE zugang_id = $1',
      [id]
    );
    expect(sitzungen.rows).toHaveLength(1);
    expect(sitzungen.rows[0]).toMatchObject({ n: 2, geschlossen: null });
    const runId = sitzungen.rows[0].run_id as number;
    const lauf = (await sql('SELECT * FROM app.ai_run WHERE id = $1', [runId])).rows[0];
    expect(lauf).toMatchObject({ kind: 'builder', username: 'admin', verantwortlich: 'admin' });

    const fertig = await rufe('build_finish', { appId });
    const text = JSON.stringify(fertig.content);
    expect(text).toContain('Build session closed');
    expect(text).toContain('Tables: +1');
    expect(text).toContain('Check:');

    const nachher = (await sql('SELECT * FROM app.ai_run WHERE id = $1', [runId])).rows[0];
    expect(nachher.stop_reason).toBe('fertig');
    expect(nachher.checkpoint_id).toBe(sitzungen.rows[0].checkpoint_id);
    expect(nachher.tool_calls.map((c: { name: string }) => c.name)).toEqual([
      'define_collection',
      'create_page',
    ]);
    const versionen = (
      await sql('SELECT count(*)::int AS n FROM app.application_version WHERE app_id = $1', [appId])
    ).rows[0].n;
    expect(versionen).toBe(versionenVorher + 1);
    // A second build_finish finds nothing open anymore.
    expect(JSON.stringify((await rufe('build_finish', { appId })).content)).toContain(
      'No open build session'
    );
  });

  it('ohne Änderung wird der Checkpoint verworfen', async () => {
    const { token } = await zugang();
    const { rufe } = await mcp(token);
    const vorher = (
      await sql('SELECT count(*)::int AS n FROM app.application_version WHERE app_id = $1', [appId])
    ).rows[0].n;
    // A changing call that fails: the session is open, nothing is built.
    const r = await rufe('build_update_page', { appId, pageId: 999999, title: 'X' });
    expect(r.isError).toBe(true);
    const fertig = JSON.stringify((await rufe('build_finish', { appId })).content);
    expect(fertig).toContain('Nothing changed');
    const nachher = (
      await sql('SELECT count(*)::int AS n FROM app.application_version WHERE app_id = $1', [appId])
    ).rows[0].n;
    expect(nachher).toBe(vorher);
  });

  it('Ruhe schließt als „ruhe“, ein entzogener Zugang als „entzogen“', async () => {
    const a = await zugang();
    const b = await zugang();
    for (const t of [a.token, b.token]) {
      await (await mcp(t)).rufe('build_update_page', { appId, pageId: 999999, title: 'X' });
    }
    await sql(
      `UPDATE app.mcp_bau_sitzung SET zuletzt = now() - interval '31 minutes' WHERE zugang_id = $1`,
      [a.id]
    );
    await sql(`UPDATE app.mcp_client SET revoked_at = now(), is_active = false WHERE id = $1`, [
      b.id,
    ]);
    await ruhendeSitzungenSchliessen();
    const schluss = async (zid: number) =>
      (await sql('SELECT schluss FROM app.mcp_bau_sitzung WHERE zugang_id = $1', [zid])).rows[0]
        .schluss;
    expect(await schluss(a.id)).toBe('ruhe');
    expect(await schluss(b.id)).toBe('entzogen');
  });

  it('create_app: die neue App kommt in die Liste des Zugangs und hat ihre Sitzung', async () => {
    const { token, id } = await zugang({ appIds: [appId] });
    const { rufe } = await mcp(token);
    const slug = `neu-${Date.now()}`;
    const r = await rufe('build_create_app', { name: 'Neu', slug });
    expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
    const neu = (await sql('SELECT id FROM app.application WHERE slug = $1', [slug])).rows[0].id;
    const ids = (await sql('SELECT app_ids FROM app.mcp_client WHERE id = $1', [id])).rows[0]
      .app_ids;
    expect(ids).toEqual([appId, neu]);
    const s = await sql(
      'SELECT app_id, geschlossen FROM app.mcp_bau_sitzung WHERE zugang_id = $1 AND app_id = $2',
      [id, neu]
    );
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0].geschlossen).toBeNull();
  });
});
