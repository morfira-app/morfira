import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * What an access on behalf of a person is, the database records (ADR 0546, migration 302) — against a **real**
 * Postgres, as with the personal access (migration 254): it belongs to no person and hangs on no
 * role; its boundary comes per call. The 90-day rule of the personal access stays
 * untouched (spike V1, F1 — the reason for path B).
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it creates `app` anew.
 */

const URL = process.env['TEST_PG_URL'];

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');

describe.skipIf(!URL)('Zugang im Auftrag und Assistent (Postgres)', () => {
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
    await db.query(mig('302_assistent.sql'));
    // Applied twice changes nothing (migrations are repeatable).
    await db.query(mig('302_assistent.sql'));
  });

  afterAll(async () => {
    await db?.query('DROP SCHEMA IF EXISTS app CASCADE;');
    await db?.end();
  });

  const anlegen = (felder: string, werte: string) =>
    db.query(`INSERT INTO app.mcp_client (name, ${felder}) VALUES ('z', ${werte})`);

  it('nimmt einen Zugang im Auftrag an: ohne Person, ohne Fachrolle, ohne Ablauf', async () => {
    await expect(anlegen('im_auftrag, verantwortlich', `true, 'root'`)).resolves.toBeDefined();
  });

  it('weist einen ab, der zugleich einer Person gehört oder an einer Fachrolle hängt', async () => {
    await expect(
      anlegen(
        'im_auftrag, besitzer, verantwortlich, expires_at',
        `true, 'anna', 'anna', now() + interval '1 day'`
      )
    ).rejects.toThrow(/mcp_client_im_auftrag/);
    await expect(
      anlegen('im_auftrag, verantwortlich, fachrolle', `true, 'root', 'disponent'`)
    ).rejects.toThrow(/mcp_client_im_auftrag/);
  });

  it('lässt die 90-Tage-Regel des persönlichen Zugangs, wie sie ist', async () => {
    await expect(anlegen('besitzer, verantwortlich', `'anna', 'anna'`)).rejects.toThrow(
      /mcp_client_persoenlich/
    );
  });

  it('führt je Person höchstens einen Assistenten', async () => {
    await db.query(`INSERT INTO app.assistent (person, agent) VALUES ('anna', 'anna-assistent')`);
    await expect(
      db.query(`INSERT INTO app.assistent (person, agent) VALUES ('anna', 'zweiter')`)
    ).rejects.toThrow(/assistent_pkey/);
    const { rows } = await db.query(
      `SELECT pausiert, zuletzt_gesehen <= now() AS gesehen, verlaengert_am <= now() AS verlaengert
         FROM app.assistent WHERE person = 'anna'`
    );
    expect(rows[0]).toEqual({ pausiert: false, gesehen: true, verlaengert: true });
  });
});
