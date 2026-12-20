import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Only the instance creates AI connections (ADR 0469, mig. 275) against a **real**, fully migrated
 * Postgres: the bolt (`CHECK (app_id IS NULL)`) holds, and the move of the existing data makes an
 * app-owned connection global, grants it to exactly its app and takes its `db:` key along into the
 * global store — under a suffix if the name is taken. Only the database can check this.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

describe.skipIf(!URL)('KI-Verbindungen nur global (Mig. 275)', () => {
  let db: pg.Pool;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    const da = await db.query(
      `SELECT 1 FROM pg_constraint WHERE conname = 'llm_connection_nur_global'`
    );
    if (da.rowCount === 0) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  afterAll(async () => {
    await db?.end();
  });

  async function app(slug: string): Promise<number> {
    const r = await db.query<{ id: number }>(
      `INSERT INTO app.application (name, slug, meta, db_schema)
       VALUES ($1, $1, '{}', $2) RETURNING id`,
      [slug, `app_${slug.replace(/-/g, '_')}`]
    );
    return r.rows[0]!.id;
  }

  it('lehnt eine Verbindung mit App ab', async () => {
    const id = await app('riegel-275');
    await expect(
      db.query(
        `INSERT INTO app.llm_connection (app_id, name, slug, provider, config)
         VALUES ($1, 'Eigen', 'eigen-riegel', 'anthropic', '{}')`,
        [id]
      )
    ).rejects.toThrow(/llm_connection_nur_global/);
  });

  it('zieht den Bestand um: global, freigegeben für ihre App, Schlüssel mitgenommen', async () => {
    const a = await app('umzug-275-a');
    const b = await app('umzug-275-b');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // Recreate the state before mig. 275 — only in this transaction.
      await client.query(
        'ALTER TABLE app.llm_connection DROP CONSTRAINT llm_connection_nur_global'
      );
      await client.query(
        `INSERT INTO app.application_secret (app_id, key, ciphertext) VALUES
           ($1, 'eigen_a_api_key', 'chiffre-a'),
           ($2, 'eigen_b_api_key', 'chiffre-b'),
           (NULL, 'eigen_b_api_key', 'schon-global')`,
        [a, b]
      );
      await client.query(
        `INSERT INTO app.llm_connection (app_id, name, slug, provider, config, secret_ref) VALUES
           ($1, 'A', 'eigen-a', 'anthropic', '{}', 'db:eigen_a_api_key'),
           ($2, 'B', 'eigen-b', 'anthropic', '{}', 'db:eigen_b_api_key'),
           ($2, 'C', 'eigen-c', 'openai-compatible', '{}', 'env:APP_SECRET_C')`,
        [a, b]
      );

      const n = await client.query<{ n: number }>(
        'SELECT app.ki_verbindungen_globalisieren() AS n'
      );
      expect(n.rows[0]!.n).toBe(3);

      const verb = await client.query<{ slug: string; app_id: number | null; secret_ref: string }>(
        `SELECT slug, app_id, secret_ref FROM app.llm_connection
          WHERE slug IN ('eigen-a', 'eigen-b', 'eigen-c') ORDER BY slug`
      );
      expect(verb.rows).toEqual([
        { slug: 'eigen-a', app_id: null, secret_ref: 'db:eigen_a_api_key' },
        // The name was already taken globally — the copy carries the app in the suffix.
        { slug: 'eigen-b', app_id: null, secret_ref: `db:eigen_b_api_key_app${b}` },
        // No `db:` reference — nothing to move.
        { slug: 'eigen-c', app_id: null, secret_ref: 'env:APP_SECRET_C' },
      ]);

      const geheim = await client.query<{ key: string; ciphertext: string }>(
        `SELECT key, ciphertext FROM app.application_secret
          WHERE app_id IS NULL AND key LIKE 'eigen_%' ORDER BY key`
      );
      expect(geheim.rows).toEqual([
        { key: 'eigen_a_api_key', ciphertext: 'chiffre-a' },
        { key: 'eigen_b_api_key', ciphertext: 'schon-global' },
        { key: `eigen_b_api_key_app${b}`, ciphertext: 'chiffre-b' },
      ]);

      const frei = await client.query<{ app_id: number; connection_slug: string; model: null }>(
        `SELECT app_id, connection_slug, model FROM app.application_llm_grant
          WHERE connection_slug LIKE 'eigen-%' ORDER BY connection_slug`
      );
      expect(frei.rows).toEqual([
        { app_id: a, connection_slug: 'eigen-a', model: null },
        { app_id: b, connection_slug: 'eigen-b', model: null },
        { app_id: b, connection_slug: 'eigen-c', model: null },
      ]);

      // A second run finds nothing more.
      const nochmal = await client.query<{ n: number }>(
        'SELECT app.ki_verbindungen_globalisieren() AS n'
      );
      expect(nochmal.rows[0]!.n).toBe(0);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
