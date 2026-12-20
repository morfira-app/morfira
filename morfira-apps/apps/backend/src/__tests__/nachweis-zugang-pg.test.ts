import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * No active MCP access without a human who answers for it (ADR 0420, E7) — against a
 * **real** Postgres, because the rule lives in the database (migration 252): Administration checks it with
 * a message, the database for every path around it. `NOT VALID`: existing accesses stay as
 * they are, but cannot be switched on without naming someone.
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it recreates `app`.
 */

const URL = process.env['TEST_PG_URL'];

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');

describe.skipIf(!URL)('MCP-Zugang braucht einen Verantwortlichen (Postgres)', () => {
  let db: pg.Pool;

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL });
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await db.query(`
      DROP SCHEMA IF EXISTS app CASCADE;
      CREATE SCHEMA app;
      CREATE TABLE app.mcp_client (id serial PRIMARY KEY, name text,
        is_active boolean NOT NULL DEFAULT true, revoked_at timestamptz);
      CREATE TABLE app.workflow (id serial PRIMARY KEY);
      CREATE TABLE app.application_action (id serial PRIMARY KEY);
      CREATE TABLE app.workflow_run (id serial PRIMARY KEY);
      -- Ein Bestandszugang von vorher: aktiv, ohne Verantwortlichen.
      INSERT INTO app.mcp_client (name) VALUES ('alt');`);
    await db.query(mig('252_nachweis_einstiege.sql'));
  });

  afterAll(async () => {
    await db?.query('DROP SCHEMA IF EXISTS app CASCADE;');
    await db?.end();
  });

  it('weist einen neuen aktiven Zugang ohne Verantwortlichen ab', async () => {
    await expect(db.query(`INSERT INTO app.mcp_client (name) VALUES ('neu')`)).rejects.toThrow(
      /mcp_client_aktiv_braucht_verantwortlichen/
    );
    await expect(
      db.query(`INSERT INTO app.mcp_client (name, verantwortlich) VALUES ('neu', 'chefin')`)
    ).resolves.toBeDefined();
    await expect(
      db.query(`INSERT INTO app.mcp_client (name, is_active) VALUES ('ruhend', false)`)
    ).resolves.toBeDefined();
  });

  it('lässt den Bestand stehen, aber ihn nicht ohne Benennung wieder einschalten', async () => {
    // An existing access without a name can be switched off …
    await expect(
      db.query(`UPDATE app.mcp_client SET is_active = false WHERE name = 'alt'`)
    ).resolves.toBeDefined();
    // … but no access without a name can be switched on.
    await expect(
      db.query(`UPDATE app.mcp_client SET is_active = true WHERE name = 'ruhend'`)
    ).rejects.toThrow(/mcp_client_aktiv_braucht_verantwortlichen/);
    await expect(
      db.query(
        `UPDATE app.mcp_client SET revoked_at = now(), is_active = true WHERE name = 'ruhend'`
      )
    ).resolves.toBeDefined();
  });

  it('die Migration lässt sich erneut anwenden', async () => {
    await expect(db.query(mig('252_nachweis_einstiege.sql'))).resolves.toBeDefined();
  });
});
