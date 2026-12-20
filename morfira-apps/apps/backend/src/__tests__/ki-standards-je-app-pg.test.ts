import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Mig. 276 (ADR 0470) against a **real**, fully migrated Postgres: the default connection per app
 * becomes the default model `@slug` — only where it took effect. Equal to the instance's, covered
 * by the instance's default model with `@slug`, or without an app ⇒ dropped without replacement.
 * What is run is the migration's own move block (read from the file) in a transaction that is
 * rolled back.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];
const UMZUG = /DO \$\$[\s\S]*?END \$\$;/.exec(
  readFileSync(
    resolve(import.meta.dirname, '../../../../db/migrations/276_ki_standards_je_app.sql'),
    'utf8'
  )
)?.[0];

describe.skipIf(!URL)('Standardverbindung je App → Standardmodell (Mig. 276)', () => {
  let db: pg.Pool;
  let app1 = 0;
  let app2 = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    const da = await db.query(`SELECT to_regclass('app.instance_setting') AS t`);
    if (!da.rows[0]?.t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const neu = async (slug: string) =>
      (
        await db.query<{ id: number }>(
          `INSERT INTO app.application (name, slug, meta, db_schema)
           VALUES ($1, $1, '{}', $2)
           ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
          [slug, `app_${slug.replace(/-/g, '_')}`]
        )
      ).rows[0]!.id;
    app1 = await neu('mig276-eins');
    app2 = await neu('mig276-zwei');
  }, 600_000);

  afterAll(async () => {
    await db?.end();
  });

  async function fahre(einstellungen: Record<string, string>): Promise<Record<string, string>> {
    expect(UMZUG, 'Umzugsblock in der Migration gefunden').toBeDefined();
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query(
        "DELETE FROM app.instance_setting WHERE key LIKE 'ai.%default%' OR key LIKE 'ai.app.%'"
      );
      for (const [key, value] of Object.entries(einstellungen)) {
        await c.query('INSERT INTO app.instance_setting (key, value) VALUES ($1, $2)', [
          key,
          value,
        ]);
      }
      await c.query(UMZUG!);
      const r = await c.query<{ key: string; value: string }>(
        `SELECT key, value FROM app.instance_setting
          WHERE key LIKE 'ai.default_connection%' OR key LIKE 'ai.app.%' ORDER BY key`
      );
      return Object.fromEntries(r.rows.map((x) => [x.key, x.value]));
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  }

  it('wo sie wirkte, wird sie zum Standardmodell @slug; gleich der Instanz und ohne App entfällt sie', async () => {
    const nachher = await fahre({
      'ai.default_connection': 'anthropic-api',
      [`ai.default_connection.app.${app1}`]: 'openrouter',
      [`ai.default_connection.app.${app2}`]: 'anthropic-api',
      'ai.default_connection.app.999999': 'openrouter',
    });
    expect(nachher).toEqual({
      'ai.default_connection': 'anthropic-api',
      [`ai.app.${app1}.default_model`]: '@openrouter',
    });
  });

  it('vom Standardmodell der Instanz mit @slug überdeckt — sie wirkte nie, sie entfällt', async () => {
    const nachher = await fahre({
      'ai.default_connection': 'anthropic-api',
      'ai.default_model': '@anthropic-api/claude-haiku-5-5',
      [`ai.default_connection.app.${app1}`]: 'openrouter',
    });
    expect(nachher).toEqual({ 'ai.default_connection': 'anthropic-api' });
  });

  it('ein schon gesetztes Standardmodell der App bleibt', async () => {
    const nachher = await fahre({
      [`ai.default_connection.app.${app1}`]: 'openrouter',
      [`ai.app.${app1}.default_model`]: '@anthropic-api/claude-sonnet-5-5',
    });
    expect(nachher).toEqual({
      [`ai.app.${app1}.default_model`]: '@anthropic-api/claude-sonnet-5-5',
    });
  });
});
