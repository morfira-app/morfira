import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Built-in parts of Morfira (ADR 0450) against a **real**, fully migrated Postgres:
 *
 * 1. **Detection in existing data** (migration 268): abbreviation (also an earlier one) **and** identifying connector mark;
 *    a customer's app that merely has that name stays a customer's app.
 * 2. **Creation only in the process** (ADR 0451): `importApp` with `bestandteil` marks in the same
 *    transaction; an HTTP import — even with `origin=factory` and the factory bundle — does not mark.
 * 3. **Protection on the server** with the real marker; the earlier delivery path of the seeds (store with
 *    `origin=factory`, restore, factory state) is closed — variable values and secrets stay open.
 *
 * A mocked pool checks neither columns nor the migration's query — hence here.
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];
const APPS = resolve(import.meta.dirname, '../../../..');

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', async (original) => {
  const echt = await original<typeof import('../db/pool.js')>();
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { ...echt, pool: p, ddlPool: p, checkDbConnection: vi.fn().mockResolvedValue(true) };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { aktiviereBestandteilSchutz, setzeBestandteileFuerTest } =
  await import('../services/bestandteile.js');
const { pruefeWerkzeugGegenBestandteil } = await import('../services/ai/bestandteil-werkzeuge.js');

const app = createApp();
const token = `Bearer ${signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: [],
  isAdmin: true,
  isSuperAdmin: true,
})}`;

const WISSEN = JSON.parse(readFileSync(resolve(APPS, 'bundles/wissen/wissen.json'), 'utf8')) as {
  application: { slug: string };
};
const MIGRATION = readFileSync(
  resolve(APPS, 'db/migrations/268_bestandteile_von_morfira.sql'),
  'utf8'
);

describe.skipIf(!URL)('Bestandteile von Morfira (Postgres)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const merkmal = async (id: number) =>
    (await sql('SELECT system_key FROM app.application WHERE id = $1', [id])).rows[0]?.system_key ??
    null;
  async function appMit(slug: string, connector?: string): Promise<number> {
    const id = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, $1, '{}', $2) RETURNING id",
        [slug, slug.replace(/-/g, '_')]
      )
    ).rows[0].id as number;
    if (connector) {
      await sql(
        "INSERT INTO app.application_http_connector (app_id, name, config) VALUES ($1, $2, '{}')",
        [id, connector]
      );
    }
    return id;
  }
  const admin = (r: request.Test) => r.set('Authorization', token);

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'app' AND table_name = 'application' AND column_name = 'system_key'"
    );
    if (da.rows.length === 0) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: APPS,
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  });

  afterAll(async () => {
    setzeBestandteileFuerTest(null);
    await halter.db?.end();
  });

  it('Migration 268: Kürzel und Kenn-Connector markieren, ein Kürzel allein nicht', async () => {
    const konsole = await appMit('core-console', 'core-admin');
    const namensvetter = await appMit('wissen'); // a customer's app that merely has that name
    const umbenannt = await appMit('notizen-alt', 'core-notes');
    // Renamed before the marker existed — the earlier abbreviation is the factory abbreviation (ADR 0269).
    await sql(
      "INSERT INTO app.application_rename (app_id, kind, old_name, new_name) VALUES ($1, 'slug', 'wissen', 'notizen-alt')",
      [umbenannt]
    );
    // The migration already ran when the database was built — here once more over the existing data.
    await sql(MIGRATION);
    expect(await merkmal(konsole)).toBe('core-verwaltung');
    expect(await merkmal(namensvetter)).toBeNull();
    expect(await merkmal(umbenannt)).toBe('wissen');
    // Idempotent and at most once per key.
    await sql(MIGRATION);
    const zahl = await sql(
      'SELECT system_key, count(*)::int AS n FROM app.application WHERE system_key IS NOT NULL GROUP BY 1'
    );
    expect(zahl.rows.every((r) => r.n === 1)).toBe(true);
    await expect(
      sql("UPDATE app.application SET system_key = 'wissen' WHERE id = $1", [namensvetter])
    ).rejects.toThrow(/uq_application_system_key/);
    await sql('DELETE FROM app.application WHERE id = ANY($1)', [
      [konsole, namensvetter, umbenannt],
    ]);
  });

  let wissenId = 0;

  it('nur der Abgleich im Prozess legt einen Bestandteil an — ein HTTP-Import nie', async () => {
    const http = await admin(
      request(app).post('/api/admin/apps/import?slug=wissen-kopie&origin=factory').send(WISSEN)
    );
    expect(http.status).toBe(201);
    expect(await merkmal(http.body.data.appId as number)).toBeNull();

    const { importApp } = await import('../services/app-transfer.js');
    const werk = await importApp(WISSEN as never, {
      slug: 'wissen',
      username: 'system:bestandteile',
      origin: 'factory',
      bestandteil: 'wissen',
      eigentuemer: false,
    });
    wissenId = werk.appId;
    expect(await merkmal(wissenId)).toBe('wissen');
    // The system user gets no owner role.
    const rollen = await sql(
      `SELECT m.principal FROM app.app_role_member m JOIN app.app_role r ON r.id = m.role_id
        WHERE r.app_id = $1`,
      [wissenId]
    );
    expect(rollen.rows).toEqual([]);

    const liste = await admin(request(app).get('/api/admin/apps'));
    const zeile = (liste.body.data as Array<{ id: number; systemKey?: string }>).find(
      (a) => a.id === wissenId
    );
    expect(zeile?.systemKey).toBe('wissen');
    const laufzeit = await admin(request(app).get('/api/apps'));
    expect(
      (laufzeit.body.data as Array<{ id: number; systemKey?: string }>).find(
        (a) => a.id === wissenId
      )?.systemKey
    ).toBe('wissen');
  });

  it('Schutz am Server mit dem echten Merker — die Kopie bleibt eine App des Kunden', async () => {
    aktiviereBestandteilSchutz();
    const nein = async (r: request.Test) => {
      const res = await admin(r);
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.code).toBe('SYSTEM_APP_PROTECTED');
    };
    await nein(request(app).delete(`/api/admin/apps/${wissenId}`));
    await nein(request(app).post(`/api/admin/apps/${wissenId}/rename`).send({ slug: 'notizen' }));
    await nein(request(app).put(`/api/admin/apps/${wissenId}`).send({ isActive: false }));
    const seite = (
      await sql('SELECT id FROM app.application_page WHERE app_id = $1 LIMIT 1', [wissenId])
    ).rows[0].id as number;
    await nein(
      request(app)
        .patch(`/api/admin/pages/${seite}/meta`)
        .send({ meta: { title: 'x' } })
    );
    await nein(request(app).post(`/api/admin/apps/${wissenId}/factory/reset`).send({}));
    // Tools: the app named only through the page.
    await expect(
      pruefeWerkzeugGegenBestandteil(
        'delete_page',
        { pageId: seite },
        { appId: null, username: 'a' }
      )
    ).rejects.toMatchObject({ code: 'SYSTEM_APP_PROTECTED' });

    const kopie = (await sql("SELECT id FROM app.application WHERE slug = 'wissen-kopie'")).rows[0]
      .id as number;
    const weg = await admin(request(app).delete(`/api/admin/apps/${kopie}`));
    expect(weg.status).toBe(200);
  });

  it('der frühere Auslieferungsweg der Seeds ist zu, Werte und Geheimnisse bleiben offen', async () => {
    const zu = async (r: request.Test) => {
      const res = await admin(r);
      expect(res.body.code, JSON.stringify(res.body)).toBe('SYSTEM_APP_PROTECTED');
    };
    await zu(request(app).post(`/api/admin/apps/${wissenId}/factory`).send({ title: 'Seed' }));
    await zu(
      request(app)
        .post(`/api/admin/apps/${wissenId}/versions/from-bundle?title=Auslieferung&origin=factory`)
        .send(WISSEN)
    );
    const fassung = (
      await sql(
        `INSERT INTO app.application_version (app_id, version, title, snapshot, created_by)
         VALUES ($1, 99, 'Auslieferung', $2, 'x') RETURNING id`,
        [wissenId, JSON.stringify({ ...WISSEN, _herkunft: 'werk' })]
      )
    ).rows[0].id as number;
    await zu(
      request(app)
        .post(`/api/admin/apps/${wissenId}/versions/${fassung}/restore`)
        .send({ keepTitle: 'Stand vor' })
    );

    // The operator sets the values of existing variables — not keys.
    const vorher = await admin(request(app).get(`/api/admin/apps/${wissenId}/variables`));
    const liste = (
      vorher.body.data as Array<{ key: string; value: string; description?: string }>
    ).map(({ key, value, description }) => ({
      key,
      value: key === 'WISSENS_SETUP' ? '@env/wissen-fragen' : value,
      ...(description ? { description } : {}),
    }));
    const werte = await admin(
      request(app).put(`/api/admin/apps/${wissenId}/variables`).send({ variables: liste })
    );
    expect(werte.status, JSON.stringify(werte.body)).toBe(200);
    await zu(
      request(app)
        .put(`/api/admin/apps/${wissenId}/variables`)
        .send({ variables: [...liste, { key: 'EIGENE', value: '1' }] })
    );

    // The operator sets secrets.
    const geheimnis = await admin(
      request(app)
        .post(`/api/admin/apps/${wissenId}/secrets`)
        .send({ key: 'CORE_API_KEY', value: 'k' })
    );
    expect(geheimnis.body.code).not.toBe('SYSTEM_APP_PROTECTED');
  });
});
