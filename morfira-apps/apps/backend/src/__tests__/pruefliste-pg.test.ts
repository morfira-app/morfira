import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **Handover and checklist against a real database** (ADR 0573). Proves:
 *
 * - the checklist names what hangs on the person — workflows, accesses, agents from the Core, counts
 *   for templates, routines, reminders —, and never the wording of a routine or reminder;
 * - “open” counts only what someone has to take over; reassigning works only to an active account and only
 *   what really hangs on the person; admins only;
 * - the handover names due items, routines, reminders and responsibilities — without a model.
 *
 * Only the Core is stubbed. Runs only with `TEST_PG_URL` (throwaway DB, name with `test`/`wegwerf`).
 */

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
const marke = Date.now();
const carla = `carla-${marke}`;
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<object>()),
  coreAgenten: vi.fn(async (pfad: string) =>
    pfad === '/agents'
      ? {
          agents: [
            { name: `${carla}-assistent`, owner: carla, responsible: carla, app_slug: null },
            { name: `${carla}-fach`, owner: carla, responsible: carla, app_slug: null },
            { name: 'mahnwesen', owner: null, responsible: carla, app_slug: 'dach' },
            { name: 'fremd', owner: null, responsible: 'jemand', app_slug: 'dach' },
          ],
        }
      : {}
  ),
}));
vi.mock('../services/sse-manager.js', async (orig) => ({
  ...(await orig<object>()),
  sendToUser: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();

describe.skipIf(!URL)('Prüfliste und Übergabe (Postgres)', () => {
  const dora = `dora-${marke}`;
  const emil = `emil-${marke}`;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const kopf = (wer: string, isAdmin: boolean) => ({
    Authorization: `Bearer ${signToken({
      userId: 1,
      username: wer,
      displayName: wer === carla ? 'Carla Krämer' : wer,
      domain: 'morfira',
      roles: [],
      isAdmin,
      isSuperAdmin: false,
    })}`,
  });
  let kontoId = 0;
  let workflowId = 0;
  let zugangId = 0;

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
    await sql(
      `INSERT INTO app.instance_setting (key, value) VALUES ('assistent.erlaubt', 'true')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    );
    kontoId = (
      await sql(
        'INSERT INTO app.user_account (login, password_hash) VALUES ($1, $2) RETURNING id',
        [carla, 'x']
      )
    ).rows[0].id;
    await sql('INSERT INTO app.user_account (login, password_hash) VALUES ($1, $2)', [dora, 'x']);
    await sql('INSERT INTO app.user_account (login, password_hash, locked) VALUES ($1, $2, true)', [
      emil,
      'x',
    ]);
    workflowId = (
      await sql(
        `INSERT INTO app.workflow (name, trigger_type, is_active, verantwortlich)
         VALUES ($1, 'cron', true, $2) RETURNING id`,
        [`Mahnlauf ${marke}`, carla]
      )
    ).rows[0].id;
    zugangId = (
      await sql(
        `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, verantwortlich)
         VALUES ($1, $2, '[]', '[]', $3) RETURNING id`,
        [`Copilot ${marke}`, `h1-${marke}`, carla]
      )
    ).rows[0].id;
    await sql(
      `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, expires_at, verantwortlich, besitzer)
       VALUES ($1, $2, '[]', '[]', now() + interval '30 days', $3, $3)`,
      [`Eigener ${marke}`, `h2-${marke}`, carla]
    );
    await sql(
      `INSERT INTO app.routine (person, titel, wortlaut, takt, stand, quelle, spur)
       VALUES ($1, 'Geheime Routine', 'Wortlaut, den der Admin nie sieht', 'taeglich', 'an', 'person', '[]')`,
      [carla]
    );
    await sql(
      `INSERT INTO app.erinnerung (person, text, faellig_am, quelle)
       VALUES ($1, 'Privater Erinnerungstext', now() + interval '2 days', 'person')`,
      [carla]
    );
  });

  afterAll(async () => {
    await sql('DELETE FROM app.routine WHERE person = $1', [carla]);
    await sql('DELETE FROM app.erinnerung WHERE person = $1', [carla]);
    await sql('DELETE FROM app.mcp_client WHERE token_hash LIKE $1', [`%-${marke}`]);
    await sql('DELETE FROM app.workflow WHERE id = $1', [workflowId]);
    await sql('DELETE FROM app.user_account WHERE login IN ($1, $2, $3)', [carla, dora, emil]);
    await halter.db?.end();
  });

  it('die Übergabe nennt Erinnerungen, Routinen und Verantwortetes — als Markdown, ohne Modell', async () => {
    const res = await request(app).get('/api/heute/uebergabe').set(kopf(carla, false));
    expect(res.status).toBe(200);
    const md = res.body.data.markdown as string;
    expect(res.body.data.titel).toMatch(/^Übergabe von Carla Krämer — /);
    expect(md).toContain('## Erinnerungen');
    expect(md).toContain('Privater Erinnerungstext');
    expect(md).toContain('- Geheime Routine — täglich');
    expect(md).toContain(`- Mahnlauf ${marke} — cron`);
    expect(md).toContain(`- Copilot ${marke}`);
    // One's own access is not an answering-for for a stranger.
    expect(md).not.toContain(`Eigener ${marke}`);
    expect(res.body.data.orte).toEqual([]);
  });

  it('die Prüfliste: Dinge, keine Inhalte — und nur für Admins', async () => {
    expect(
      (await request(app).get(`/api/admin/konten/${kontoId}/pruefliste`).set(kopf(dora, false)))
        .status
    ).toBe(403);
    const res = await request(app)
      .get(`/api/admin/konten/${kontoId}/pruefliste`)
      .set(kopf('admin', true));
    expect(res.status).toBe(200);
    const p = res.body.data as {
      punkte: Array<{ art: string; anzahl: number; eintraege: Array<{ name: string }> }>;
      offen: number;
    };
    const art = (a: string) => p.punkte.find((x) => x.art === a);
    expect(art('workflows')!.eintraege.map((e) => e.name)).toEqual([`Mahnlauf ${marke}`]);
    expect(art('verantwortete-zugaenge')!.eintraege.map((e) => e.name)).toEqual([
      `Copilot ${marke}`,
    ]);
    expect(art('persoenliche-zugaenge')!.eintraege.map((e) => e.name)).toEqual([
      `Eigener ${marke}`,
    ]);
    expect(art('app-agenten')!.eintraege.map((e) => e.name)).toEqual(['mahnwesen']);
    expect(art('persoenliche-agenten')!.anzahl).toBe(2);
    expect(art('routinen')).toMatchObject({ anzahl: 1, eintraege: [] });
    expect(art('erinnerungen')).toMatchObject({ anzahl: 1, eintraege: [] });
    expect(JSON.stringify(p)).not.toContain('Geheime Routine');
    expect(JSON.stringify(p)).not.toContain('Privater Erinnerungstext');
    expect(p.offen).toBe(3);
  });

  it('umhängen nur auf ein aktives Konto, nur was an der Person hängt', async () => {
    const admin = kopf('admin', true);
    const wf = `/api/admin/konten/${kontoId}/pruefliste/workflows/${workflowId}`;
    expect((await request(app).put(wf).set(admin).send({ verantwortlich: emil })).status).toBe(400);
    expect(
      (await request(app).put(wf).set(admin).send({ verantwortlich: 'niemand-xyz' })).status
    ).toBe(400);
    const ok = await request(app).put(wf).set(admin).send({ verantwortlich: dora });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ id: workflowId, verantwortlich: dora });
    // A second time it no longer hangs on her.
    expect((await request(app).put(wf).set(admin).send({ verantwortlich: dora })).status).toBe(404);
    const z = await request(app)
      .put(`/api/admin/konten/${kontoId}/pruefliste/zugaenge/${zugangId}`)
      .set(admin)
      .send({ verantwortlich: dora });
    expect(z.status).toBe(200);
    const danach = await request(app).get(`/api/admin/konten/${kontoId}/pruefliste`).set(admin);
    expect(danach.body.data.offen).toBe(1); // stays: the app's agent
  });
});
