import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Skill with connector templates under `SKILL_REQUIRE_APPROVAL` (ADR 0449, final round N4): an update
 * turns the active skill into a draft; the later activation should be able to show what changed compared
 * to the most recent **active** version. The route `…/connector-templates/vergleich` with
 * `letzteAktive` delivers that — against a real Postgres, with the approval gate set.
 *
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

// The gate applies from the moment the configuration is loaded — set it before any import of the app.
process.env['SKILL_REQUIRE_APPROVAL'] = 'true';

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
const { getCatalogEntry } = await import('../services/skills/catalog.js');

const app = createApp();
const token = (username: string) =>
  signToken({
    userId: username === 'admin' ? 1 : 2,
    username,
    displayName: username,
    domain: 'morfira',
    roles: [],
    isAdmin: true,
    isSuperAdmin: false,
  });
const als = (u: string) => ({ Authorization: `Bearer ${token(u)}` });

describe.skipIf(!URL)('Aktivieren nach Update unter Zwei-Personen-Freigabe (Postgres)', () => {
  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 3 });
    const da = await halter.db.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'application_http_connector' AND column_name = 'herkunft'"
    );
    if (da.rowCount === 0)
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
  }, 240_000);
  afterAll(async () => {
    await halter.db?.end();
  });

  it('der Vergleich beim Aktivieren nennt den neuen Rechner gegenüber der zuletzt aktiven Fassung', async () => {
    const inst = await request(app)
      .post('/api/admin/skill-catalog/beispiel-konnektor/install')
      .set(als('admin'));
    const id = inst.body.data.id as number;
    // First activation: approval by a second admin, then activate.
    expect(
      (await request(app).post(`/api/admin/skills/${id}/approve`).set(als('zweiter'))).status
    ).toBe(200);
    expect(
      (await request(app).post(`/api/admin/skills/${id}/activate`).set(als('admin'))).status
    ).toBe(200);
    // Before the first activation there was no active version; now it is the active one itself — nothing changed.
    const ohne = await request(app)
      .post(`/api/admin/skills/${id}/connector-templates/vergleich`)
      .set(als('admin'))
      .send({ letzteAktive: true });
    expect(ohne.body.data.vorlagen.every((v: { art: string }) => v.art === 'gleich')).toBe(true);

    const m = JSON.parse(JSON.stringify(getCatalogEntry('beispiel-konnektor')!.manifest)) as {
      meta: Record<string, unknown>;
      provides: Array<{ content: Record<string, unknown> }>;
    };
    m.meta['version'] = '1.1.0';
    const t = m.provides[0]!.content;
    (t['connector'] as { config: Record<string, unknown> }).config['baseUrl'] =
      'https://{{rechner}}.anders.example/api/v1';
    const ph = (t['placeholders'] as Array<Record<string, unknown>>)[0]!;
    ph['format'] = 'dns-label';
    ph['example'] = 'firma';
    const upd = await request(app)
      .put(`/api/admin/skills/${id}`)
      .set(als('admin'))
      .send({ manifest: m });
    expect(upd.status).toBe(200);
    expect(upd.body.data.status).toBe('draft');

    const v = await request(app)
      .post(`/api/admin/skills/${id}/connector-templates/vergleich`)
      .set(als('admin'))
      .send({ letzteAktive: true });
    expect(v.status).toBe(200);
    expect(v.body.data.gegenVersion).toBe(1);
    expect(v.body.data.vorlagen[0]).toMatchObject({
      art: 'geaendert',
      rechnerNeu: ['{{rechner}}.anders.example'],
    });
    // And the activation itself stays behind the approval.
    expect(
      (await request(app).post(`/api/admin/skills/${id}/activate`).set(als('admin'))).status
    ).toBe(403);
  });
});
