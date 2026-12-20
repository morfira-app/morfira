import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * "Generate token" ("Token generieren"), then save — no conflict (existing-data finding B2, 2026-11).
 *
 * The flow of the webhook signature (ADR 0441) is: generate token → set signature → save.
 * `POST /actions/:id/webhook` set `updated_at = NOW()`, the editor did not know the new state,
 * and saving aborted with `409` ("changed by someone else") — unsaved input was lost on
 * reload. The token's hash is not part of what the editor saves; the side route therefore no
 * longer touches the conflict token. A **real** save by someone else still reports 409, now with
 * `details.reason: 'stale'` for the translated message.
 *
 * Against a **real**, fully migrated Postgres: the database sets `updated_at` (`NOW()`), and
 * exactly this value is the bug — a mocked pool would return what the test expects.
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
  isSuperAdmin: true,
});

const SIGNATUR = {
  verify: {
    method: 'hmac-sha256',
    header: 'X-Hub-Signature-256',
    secretRef: '${secret:db:webhook_secret}',
    prefix: 'sha256=',
  },
};

describe.skipIf(!URL)('Webhook-Token und Speichern gegen Postgres', () => {
  let appId = 0;
  let actionId = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.application_action') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const kennung = `webhook${Date.now()}`;
    appId = (
      await halter.db.query<{ id: number }>(
        'INSERT INTO app.application (slug, name, db_schema) VALUES ($1::text, $1::text, $1::text) RETURNING id',
        [kennung]
      )
    ).rows[0]!.id;
    actionId = (
      await halter.db.query<{ id: number }>(
        `INSERT INTO app.application_action (app_id, name, config, created_by)
         VALUES ($1, 'Eingang', '{"nodes":[],"edges":[]}', 'test') RETURNING id`,
        [appId]
      )
    ).rows[0]!.id;
  });

  afterAll(async () => {
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  const laden = async () =>
    (
      await request(app)
        .get(`/api/admin/actions/${actionId}`)
        .set('Authorization', `Bearer ${admin}`)
        .expect(200)
    ).body.data as { updated_at: string; has_webhook: boolean };

  const speichern = (baseUpdatedAt: string, webhook: unknown = SIGNATUR) =>
    request(app)
      .put(`/api/admin/actions/${actionId}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: 'Eingang', config: { nodes: [], edges: [], webhook }, baseUpdatedAt });

  it('Token erzeugen → Signatur einstellen → speichern: kein 409', async () => {
    const geladen = await laden();
    await request(app)
      .post(`/api/admin/actions/${actionId}/webhook`)
      .set('Authorization', `Bearer ${admin}`)
      .send({})
      .expect(200);
    expect((await laden()).has_webhook).toBe(true);

    const res = await speichern(geladen.updated_at);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it('Token widerrufen → speichern mit dem Stand des letzten Speicherns: kein 409', async () => {
    const stand = (await laden()).updated_at;
    await request(app)
      .delete(`/api/admin/actions/${actionId}/webhook`)
      .set('Authorization', `Bearer ${admin}`)
      .expect(200);
    expect((await laden()).has_webhook).toBe(false);
    const res = await speichern(stand, undefined);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  });

  it('ein echter fremder Save meldet weiter 409 — mit reason „stale“', async () => {
    const meinStand = (await laden()).updated_at;
    // jemand anderes speichert dazwischen
    await speichern((await laden()).updated_at).expect(200);
    const res = await speichern(meinStand);
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'CONFLICT', details: { reason: 'stale' } });
  });
});
