import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * What a personal access is, the database records (ADR 0423, migration 254) — against a
 * **real** Postgres, because the rule should hold for every write path, not only for the service:
 * it answers for itself, hangs on no role, and expires after 90 days at the latest
 * (E18). A project's access remains untouched by this.
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it recreates `app`.
 */

const URL = process.env['TEST_PG_URL'];

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');

describe.skipIf(!URL)('Persönlicher Zugang (Postgres)', () => {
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
      CREATE TABLE app.mcp_client (id serial PRIMARY KEY, name text NOT NULL,
        verantwortlich text, fachrolle text, expires_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now());`);
    await db.query(mig('254_persoenlicher_zugang.sql'));
    // Applying it twice changes nothing (migrations are repeatable).
    await db.query(mig('254_persoenlicher_zugang.sql'));
  });

  afterAll(async () => {
    await db?.query('DROP SCHEMA IF EXISTS app CASCADE;');
    await db?.end();
  });

  const anlegen = (felder: string, werte: string) =>
    db.query(`INSERT INTO app.mcp_client (name, ${felder}) VALUES ('copilot', ${werte})`);

  it('nimmt einen persönlichen Zugang an, der sich selbst verantwortet und abläuft', async () => {
    await expect(
      anlegen(
        'besitzer, verantwortlich, expires_at',
        `'erika', 'erika', now() + interval '90 days'`
      )
    ).resolves.toBeDefined();
  });

  it('weist einen ab, für den jemand anderes einsteht', async () => {
    await expect(
      anlegen('besitzer, verantwortlich, expires_at', `'erika', 'chef', now() + interval '1 day'`)
    ).rejects.toThrow(/mcp_client_persoenlich/);
  });

  it('weist einen mit Fachrolle ab', async () => {
    await expect(
      anlegen(
        'besitzer, verantwortlich, fachrolle, expires_at',
        `'erika', 'erika', 'disponent', now() + interval '1 day'`
      )
    ).rejects.toThrow(/mcp_client_persoenlich/);
  });

  it('weist einen ohne Ablauf oder mit mehr als 90 Tagen ab (E18)', async () => {
    await expect(anlegen('besitzer, verantwortlich', `'erika', 'erika'`)).rejects.toThrow(
      /mcp_client_persoenlich/
    );
    await expect(
      anlegen(
        'besitzer, verantwortlich, expires_at',
        `'erika', 'erika', now() + interval '91 days'`
      )
    ).rejects.toThrow(/mcp_client_persoenlich/);
    // The deadline cannot be extended afterwards either.
    const { rows } = await anlegen(
      'besitzer, verantwortlich, expires_at',
      `'erika', 'erika', now() + interval '10 days'`
    ).then(() => db.query<{ id: number }>('SELECT max(id) AS id FROM app.mcp_client'));
    await expect(
      db.query(`UPDATE app.mcp_client SET expires_at = now() + interval '1 year' WHERE id = $1`, [
        rows[0]!.id,
      ])
    ).rejects.toThrow(/mcp_client_persoenlich/);
  });

  it('Gegenprobe: ein Zugang eines Projekts bleibt frei (unbefristet, mit Fachrolle)', async () => {
    await expect(
      anlegen('verantwortlich, fachrolle', `'chef', 'disponent'`)
    ).resolves.toBeDefined();
  });
});
