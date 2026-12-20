import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **Access on behalf of a person over the real line** (ADR 0546; acceptance check of the Apps half
 * of phase 1, spike V1) — against a real, fully migrated Postgres and through the real route
 * `POST /mcp`, as Core calls it: one token, the person in `X-End-User`.
 *
 * What Core experiences there is demonstrated:
 *
 * - Without a person: the tool list (reading tools only), but no tool call (403).
 * - With a person: their apps and only those — an app without a role stays closed; the error names their apps
 *   (ADR 0563), never the foreign one.
 * - Nobody without an assistant, nobody with a paused one, nothing through the proxy, nothing with the
 *   switch off (all 401).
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

const { createApp } = await import('../app.js');
const app = createApp();
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

describe.skipIf(!URL)('Zugang im Auftrag über POST /mcp (Postgres)', () => {
  const TOKEN = randomBytes(24).toString('hex');
  const marke = Date.now();
  const annasApp = `annas-app-${marke}`;
  const fremdeApp = `fremde-app-${marke}`;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);

  const rpc = (body: object, kopf: Record<string, string> = {}) => {
    const req = request(app)
      .post('/mcp')
      .set('Accept', 'application/json, text/event-stream')
      .set('Content-Type', 'application/json')
      .set('Authorization', `Bearer ${TOKEN}`);
    for (const [k, v] of Object.entries(kopf)) req.set(k, v);
    return req.send(body);
  };
  const liste = (kopf?: Record<string, string>) =>
    rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, kopf);
  const rufe = (name: string, args: Record<string, unknown>, kopf?: Record<string, string>) =>
    rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, kopf);
  const fuer = (person: string) => ({ 'X-End-User': encodeURIComponent(person) });
  const schalter = (wert: string) =>
    sql(
      `INSERT INTO app.instance_setting (key, value) VALUES ('assistent.erlaubt', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [wert]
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
    const anlegen = async (slug: string) => {
      const id = (
        await sql(
          "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, $1, '{}', $2) RETURNING id",
          [slug, slug.replace(/-/g, '_')]
        )
      ).rows[0].id as number;
      await sql(
        `INSERT INTO app.application_variable (app_id, key, value, description, sort_order, created_by)
         VALUES ($1, 'AGENT_TOOLS_ENABLED', 'true', '', 0, 'admin')`,
        [id]
      );
      return id;
    };
    const eigene = await anlegen(annasApp);
    await anlegen(fremdeApp);
    // Roles are functional roles (ADR 0329); `application_user_role` is only the view onto them.
    const rolle = (
      await sql(
        `INSERT INTO app.app_role (app_id, name, level, created_by)
         VALUES ($1, 'leser', 'viewer', 'admin') RETURNING id`,
        [eigene]
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
       VALUES ($1, 'person', 'anna', 'admin')`,
      [rolle]
    );
    await sql(
      `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, verantwortlich, im_auftrag)
       VALUES ('core-im-auftrag', $1, '[]', '[]', 'admin', true)`,
      [sha(TOKEN)]
    );
    await sql(
      `INSERT INTO app.assistent (person, agent) VALUES ('anna', 'anna-assistent')
       ON CONFLICT (person) DO UPDATE SET pausiert = false, zuletzt_gesehen = now()`
    );
    await schalter('true');
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('ohne Person: die Werkzeugliste — lesen und vorlegen, nie ausführen (ADR 0562)', async () => {
    const res = await liste();
    expect(res.status).toBe(200);
    const namen = (res.body.result.tools as Array<{ name: string }>).map((t) => t.name);
    // Also the tools that exist only for a person — otherwise Core would never discover them, and
    // the assistant would reach no view and no knowledge.
    expect(namen).toContain('apps_list_views');
    expect(namen).toContain('apps_query_view');
    expect(namen).toContain('apps_search_knowledge');
    // The same list that a call with a person sees: what is discovered is what exists.
    const mitPerson = await liste(fuer('anna'));
    expect((mitPerson.body.result.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(
      namen
    );
    // Proposing yes (ADR 0562) — the person approves; executing, undoing, writing never.
    expect(namen).toContain('apps_propose_action');
    const vorlegen = (
      res.body.result.tools as Array<{ name: string; _meta?: Record<string, unknown> }>
    ).find((t) => t.name === 'apps_propose_action');
    expect(vorlegen?._meta).toEqual({ 'morfira/vorlage': true });
    for (const schreibend of ['apps_run_action', 'apps_create_record', 'apps_rollback_run']) {
      expect(namen).not.toContain(schreibend);
    }
  });

  it('ohne Person: kein Werkzeugaufruf (403, das Token stimmt — es fehlt, für wen)', async () => {
    const res = await rufe('apps_list_views', { app: annasApp });
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('X-End-User');
  });

  it('mit Person: ihre App ja, eine App ohne Rolle nein', async () => {
    const eigene = await rufe('apps_list_views', { app: annasApp }, fuer('anna'));
    expect(eigene.status).toBe(200);
    expect(eigene.body.result.isError).not.toBe(true);
    const fremd = await rufe('apps_list_views', { app: fremdeApp }, fuer('anna'));
    expect(fremd.status).toBe(200);
    expect(fremd.body.result.isError).toBe(true);
    // ADR 0563 (H10): instead of “nicht freigegeben” (not released), the person's apps — the foreign one only as a quote.
    const text = fremd.body.result.content[0].text as string;
    expect(text).toContain(`No app '${fremdeApp}' among your apps`);
    const liste = text.split('slug:')[1] ?? '';
    expect(liste).toContain(annasApp);
    expect(liste).not.toContain(fremdeApp);
  });

  it('niemand ohne Assistenten — auch nicht zum Auflisten', async () => {
    expect((await liste(fuer('bernd'))).status).toBe(401);
    expect((await rufe('apps_list_views', { app: annasApp }, fuer('bernd'))).status).toBe(401);
  });

  it('pausiert ruht er; wieder eingeschaltet arbeitet er', async () => {
    await sql(`UPDATE app.assistent SET pausiert = true WHERE person = 'anna'`);
    expect((await rufe('apps_list_views', { app: annasApp }, fuer('anna'))).status).toBe(401);
    await sql(`UPDATE app.assistent SET pausiert = false WHERE person = 'anna'`);
    expect((await rufe('apps_list_views', { app: annasApp }, fuer('anna'))).status).toBe(200);
  });

  it('ohne Lebenszeichen seit 31 Tagen ruht er', async () => {
    await sql(
      `UPDATE app.assistent SET zuletzt_gesehen = now() - interval '31 days' WHERE person = 'anna'`
    );
    expect((await rufe('apps_list_views', { app: annasApp }, fuer('anna'))).status).toBe(401);
    await sql(`UPDATE app.assistent SET zuletzt_gesehen = now() WHERE person = 'anna'`);
  });

  it('nichts über den Proxy', async () => {
    const proxy = { 'X-Forwarded-For': '203.0.113.9' };
    expect((await liste(proxy)).status).toBe(401);
    expect(
      (await rufe('apps_list_views', { app: annasApp }, { ...fuer('anna'), ...proxy })).status
    ).toBe(401);
  });

  it('nichts, wenn der Betreiber den Assistenten abschaltet', async () => {
    await schalter('false');
    expect((await liste()).status).toBe(401);
    expect((await rufe('apps_list_views', { app: annasApp }, fuer('anna'))).status).toBe(401);
    await schalter('true');
    expect((await rufe('apps_list_views', { app: annasApp }, fuer('anna'))).status).toBe(200);
  });
});
