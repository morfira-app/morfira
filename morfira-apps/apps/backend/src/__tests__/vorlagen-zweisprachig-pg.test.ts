// pg-tests: rolle=app_owner
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyTemplateOverlay, readPointer, type TemplateOverlay } from '@morfira/builder-shared';

/**
 * The bilingual factory templates against a real, fully migrated Postgres (Mehrsprachigkeit AP5d,
 * Mig. 317, ADR 0026/0493):
 *
 * - after all migrations every factory template is exactly the source with its translation laid over —
 *   the fingerprints in Mig. 317 matched a fresh installation, otherwise the replacement did nothing;
 * - the gallery shows a preview of every template, page titles in the reader's language;
 * - an app from a template carries table labels and sample rows in the language the person sees,
 *   the pages stay bilingual.
 *
 * Runs only with `TEST_PG_URL` (throwaway DB, name with `test`/`wegwerf`), as `app_owner` like the
 * DDL in operation — as superuser the sample rows would hit the search table's rights (ADR 0497, D3).
 */

const URL = process.env['TEST_PG_URL'];
const TEMPLATE_DIR = resolve(import.meta.dirname, '../../../../db/templates');

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, readPool: p, queryReadOnly: vi.fn() };
});

const katalog = (await import(resolve(TEMPLATE_DIR, 'katalog.mjs'))) as {
  TEMPLATES: { name: string; slug: string; bundle: object }[];
  readOverlay: (slug: string) => TemplateOverlay;
};
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const app = createApp();

/** The template as shipped: the German source with its translation. */
const ausgeliefert = (slug: string) => {
  const t = katalog.TEMPLATES.find((x) => x.slug === slug)!;
  return applyTemplateOverlay(t.bundle, katalog.readOverlay(slug)).bundle;
};
const en = (slug: string, pointer: string) =>
  (readPointer(ausgeliefert(slug), pointer) as { $i18n: { en: string } }).$i18n.en;

describe.skipIf(!URL)('Zweisprachige Ab-Werk-Vorlagen (Postgres, Mig. 317)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const kopf = {
    Authorization: `Bearer ${signToken({
      userId: 1,
      username: 'admin',
      displayName: 'Admin',
      domain: 'morfira',
      roles: ['admin'],
      isAdmin: true,
      isSuperAdmin: true,
    })}`,
  };
  const vorlageId = async (name: string) =>
    (await sql(`SELECT id FROM app.app_template WHERE name = $1 AND created_by = 'system'`, [name]))
      .rows[0]!.id as number;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.app_template') AS t");
    if (!da.rows[0]?.t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  afterAll(async () => {
    await halter.db?.end();
  });

  it('after all migrations every factory template is the bilingual source', async () => {
    const abweichend: string[] = [];
    for (const t of katalog.TEMPLATES) {
      const { rows } = await sql(
        `SELECT bundle = $2::jsonb AS gleich FROM app.app_template
          WHERE name = $1 AND created_by = 'system'`,
        [t.name, JSON.stringify(ausgeliefert(t.slug))]
      );
      if (!rows[0]?.gleich) abweichend.push(t.name);
    }
    expect(abweichend).toEqual([]);
  });

  it('the gallery shows every template with a preview, page titles in the reader language', async () => {
    const liste = async (sprache: string) =>
      (
        await request(app)
          .get('/api/admin/app-templates')
          .set(kopf)
          .set('Accept-Language', sprache)
          .expect(200)
      ).body.data as { name: string; preview: { pages: { title: string }[] } | null }[];
    const englisch = await liste('en');
    const ohne = katalog.TEMPLATES.filter(
      (t) => !englisch.find((r) => r.name === t.name)?.preview
    ).map((t) => t.name);
    expect(ohne).toEqual([]);
    const kontakte = (l: typeof englisch) =>
      l.find((r) => r.name === 'Kontaktverwaltung')!.preview!.pages[0]!.title;
    expect(kontakte(englisch)).toBe(en('kontaktverwaltung', '/pages/0/meta/title'));
    expect(kontakte(await liste('de'))).toBe('Kontakte');
  });

  it.each([
    ['en', 'wartung-en'],
    ['de', 'wartung-de'],
  ])('an app from a template speaks the language the person sees (%s)', async (sprache, slug) => {
    const res = await request(app)
      .post(`/api/admin/app-templates/${await vorlageId('Wartungs-Checkliste')}/instantiate`)
      .query({ slug })
      .set(kopf)
      .set('Accept-Language', sprache)
      .expect(201);
    const appId = res.body.data.appId as number;
    const quelle = ausgeliefert('wartungs-checkliste') as {
      recordSchemas: { collection: string; fields: { name: string; label: unknown }[] }[];
      sampleRecords: { collection: string; rows: Record<string, unknown>[] }[];
    };
    const wahl = (v: unknown) =>
      typeof v === 'object' && v !== null
        ? (v as { $i18n: Record<string, string> }).$i18n[sprache]
        : v;

    // Table labels in that language (they are the app's own content now).
    const schema = (
      await sql(
        `SELECT s.collection, s.fields, a.db_schema FROM app.application_record_schema s
             JOIN app.application a ON a.id = s.app_id WHERE s.app_id = $1`,
        [appId]
      )
    ).rows[0] as { collection: string; fields: { label: unknown }[]; db_schema: string };
    const rs = quelle.recordSchemas.find((r) => r.collection === schema.collection)!;
    expect(schema.fields.map((f) => f.label)).toEqual(rs.fields.map((f) => wahl(f.label)));

    // Sample rows in that language — a free-text value, translated.
    const zeilen = (
      await sql(`SELECT taetigkeit FROM "${schema.db_schema}"."${schema.collection}"`)
    ).rows.map((r) => r.taetigkeit as string);
    const erwartet = quelle.sampleRecords[0]!.rows.map((r) => wahl(r['taetigkeit']));
    expect(zeilen.sort()).toEqual([...erwartet].sort());
    expect(zeilen).toContain(sprache === 'en' ? 'Spindle lubrication' : 'Schmierung Spindel');

    // Pages stay bilingual.
    const seite = (
      await sql(`SELECT meta FROM app.application_page WHERE app_id = $1 ORDER BY sort_order`, [
        appId,
      ])
    ).rows[0] as { meta: { title: unknown } };
    expect(seite.meta.title).toHaveProperty('$i18n.en');
    expect(seite.meta.title).toHaveProperty('$i18n.de');
  });
});
