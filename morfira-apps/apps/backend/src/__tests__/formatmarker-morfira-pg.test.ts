import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * Migration 323: stored bundles get the format marker `morfiraExport` — reading no longer
 * translates the old key. The pg tests' template is fully migrated (like a fresh install, whose
 * older seed migrations still write the old key); after that the migration runs again against
 * rows as an upgrade finds them.
 *
 * Runs only with `TEST_PG_URL` (superuser of a throwaway DB, name with `test`/`wegwerf`).
 */
const URL = process.env['TEST_PG_URL'];
const MIGRATION = readFileSync(
  resolve(import.meta.dirname, '../../../../db/migrations/323_formatmarker_morfira.sql'),
  'utf8'
);
const ALT = 'autarkiExport'; // the key the migration renames
const SLUG = 'formatmarker-probe';

describe.skipIf(!URL)('migration 323: format marker morfiraExport (Postgres)', () => {
  let db: pg.Pool;
  let appId: number;

  const version = async (nr: number) =>
    (
      await db.query<{ snapshot: Record<string, unknown> }>(
        'SELECT snapshot FROM app.application_version WHERE app_id = $1 AND version = $2',
        [appId, nr]
      )
    ).rows[0]!.snapshot;

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL });
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL points at '${name}' — throwaway databases only.`);
    }
  });
  afterAll(async () => {
    await db.query('DELETE FROM app.application WHERE slug = $1', [SLUG]);
    await db.query('DELETE FROM app.app_template WHERE name = $1', [SLUG]);
    await db.end();
  });
  beforeEach(async () => {
    await db.query('DELETE FROM app.application WHERE slug = $1', [SLUG]);
    await db.query('DELETE FROM app.app_template WHERE name = $1', [SLUG]);
    appId = (
      await db.query<{ id: number }>(
        `INSERT INTO app.application (slug, name, meta, db_schema)
         VALUES ($1, 'F', '{}', 'formatmarker_probe') RETURNING id`,
        [SLUG]
      )
    ).rows[0]!.id;
  });

  it('a fresh install holds no bundle with the old marker', async () => {
    const r = await db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM app.app_template WHERE bundle ? $1)
            + (SELECT count(*) FROM app.application_version WHERE snapshot ? $1) AS n`,
      [ALT]
    );
    expect(Number(r.rows[0]!.n)).toBe(0);
    const vorlagen = await db.query<{ n: number }>(
      "SELECT count(*) AS n FROM app.app_template WHERE bundle ? 'morfiraExport'"
    );
    expect(Number(vorlagen.rows[0]!.n)).toBeGreaterThan(0);
  });

  it('renames the marker in versions, factory states and templates, keeps the rest', async () => {
    const alt = { [ALT]: 1, application: { slug: 'a', name: 'A' }, pages: [], _herkunft: 'werk' };
    await db.query(
      `INSERT INTO app.application_version
         (app_id, version, title, snapshot, created_by, is_factory)
       VALUES ($1, 1, 'alt', $2, 't', false), ($1, 2, 'werk', $2, 't', true),
              ($1, 3, 'neu', $3, 't', false)`,
      [appId, JSON.stringify(alt), JSON.stringify({ morfiraExport: 1, pages: [] })]
    );
    await db.query(
      `INSERT INTO app.app_template (name, description, category, bundle)
       VALUES ($1, NULL, 'test', $2)`,
      [SLUG, JSON.stringify(alt)]
    );

    await db.query(MIGRATION);
    await db.query(MIGRATION);

    const erwartet = { morfiraExport: 1, application: { slug: 'a', name: 'A' }, pages: [] };
    expect(await version(1)).toEqual({ ...erwartet, _herkunft: 'werk' });
    expect(await version(2)).toEqual({ ...erwartet, _herkunft: 'werk' });
    expect(await version(3)).toEqual({ morfiraExport: 1, pages: [] });
    const vorlage = await db.query<{ bundle: Record<string, unknown> }>(
      'SELECT bundle FROM app.app_template WHERE name = $1',
      [SLUG]
    );
    expect(vorlage.rows[0]!.bundle).toEqual({ ...erwartet, _herkunft: 'werk' });
  });
});
