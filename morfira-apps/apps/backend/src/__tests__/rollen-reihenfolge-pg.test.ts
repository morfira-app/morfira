import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Guard for the reader role's block list (spike A6, ADR 0445 H1): **in the order of operations**.
 *
 * `scripts/db/rollen.sql` runs on first initialization and on the role changeover — **before** the
 * migrations; `upgrade.sh` does not run it at all. The default privileges give `app_reader` SELECT on every
 * table that `app_owner` creates afterwards. If the revocation for a new secrets table is only in
 * `rollen.sql`, it is readable in operation — `pnpm test:pg` did not see that, because it runs `rollen.sql` once more after the
 * migrations. Here: fresh database, first `rollen.sql`, then all migrations as
 * `app_owner`, then check for **every** table of the block list that `app_reader` does not read it.
 *
 * Runs only with `TEST_PG_URL` (superuser, via `pnpm test:pg`).
 */

const URL_PG = process.env['TEST_PG_URL'];
const APPS = resolve(import.meta.dirname, '../../../..');
const ROLLEN = readFileSync(resolve(APPS, '../scripts/db/rollen.sql'), 'utf8');

/** The tables that `rollen.sql` revokes from the reader (block “Secrets stay hidden from the reader”). */
function sperrliste(rollenSql: string): string[] {
  const block = rollenSql.split('Secrets stay hidden from the reader')[1] ?? '';
  const array = /ARRAY\[([\s\S]*?)\]/.exec(block)?.[1] ?? '';
  return [...array.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
}

describe('Sperrliste der Leserolle (rollen.sql vor den Migrationen)', () => {
  it('liest die Liste aus rollen.sql (ohne sie bliebe der Wächter grundlos grün)', () => {
    const liste = sperrliste(ROLLEN);
    expect(liste).toContain('application_secret');
    expect(liste).toContain('workflow_abfrage_stand');
    expect(liste).toContain('workflow_abfrage_protokoll');
    expect(liste).toContain('workflow_run_start');
    expect(liste).toContain('connector_aufruf');
    expect(liste).toContain('core_ereignis');
  });
});

describe.skipIf(!URL_PG)('Sperrliste in der Betriebs-Reihenfolge (Postgres)', () => {
  let admin: pg.Client;
  let ziel = '';
  let db: pg.Client;

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: URL_PG });
    await admin.connect();
    const name = (await admin.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    ziel = `${name}_reihenfolge`;
    await admin.query(`DROP DATABASE IF EXISTS "${ziel}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${ziel}"`);
    const url = new URL(URL_PG!);
    url.pathname = `/${ziel}`;
    // 1. Roles — as on first initialization, before there are tables.
    const init = new pg.Client({ connectionString: url.toString() });
    await init.connect();
    await init.query(ROLLEN);
    await init.end();
    // 2. All migrations as owner (role and search path as at app_owner's login).
    url.searchParams.set('options', '-c role=app_owner -c search_path=app,public');
    execFileSync('pnpm', ['-s', 'db:migrate'], {
      cwd: APPS,
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...process.env, DATABASE_URL: url.toString() },
    });
    url.searchParams.delete('options');
    db = new pg.Client({ connectionString: url.toString() });
    await db.connect();
  }, 240_000);

  afterAll(async () => {
    await db?.end();
    if (ziel) await admin.query(`DROP DATABASE IF EXISTS "${ziel}" WITH (FORCE)`);
    await admin?.end();
  });

  it('keine Tabelle der Sperrliste ist für app_reader lesbar — ohne rollen.sql nach den Migrationen', async () => {
    const lesbar: string[] = [];
    let geprueft = 0;
    for (const t of sperrliste(ROLLEN)) {
      const r = await db.query<{ da: boolean; liest: boolean | null }>(
        `SELECT to_regclass($1) IS NOT NULL AS da,
                CASE WHEN to_regclass($1) IS NULL THEN NULL
                     ELSE has_table_privilege('app_reader', $1, 'SELECT') END AS liest`,
        [`app.${t}`]
      );
      if (!r.rows[0]?.da) continue;
      geprueft += 1;
      if (r.rows[0].liest) lesbar.push(t);
    }
    expect(geprueft).toBeGreaterThanOrEqual(8);
    expect(lesbar, `für app_reader lesbar: ${lesbar.join(', ')} — REVOKE in die Migration`).toEqual(
      []
    );
  });

  it('Gegenstück: eine gewöhnliche neue Tabelle liest app_reader (die Standardrechte greifen)', async () => {
    const r = await db.query<{ liest: boolean }>(
      `SELECT has_table_privilege('app_reader', 'app.workflow', 'SELECT') AS liest`
    );
    expect(r.rows[0]?.liest).toBe(true);
  });

  it('die Läufe selbst bleiben dem Leser ganz lesbar — nur ihr Element liegt in workflow_run_start (ADR 0445)', async () => {
    // Hence a table of its own instead of a column privilege: `SELECT *` on workflow_run (data sources,
    // console) would break with a revoked column privilege.
    const r = await db.query<{ liest: boolean; spalte: boolean }>(
      `SELECT has_table_privilege('app_reader', 'app.workflow_run', 'SELECT') AS liest,
              EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'app' AND table_name = 'workflow_run'
                         AND column_name = 'start_vars') AS spalte`
    );
    expect(r.rows[0]).toEqual({ liest: true, spalte: false });
  });
});
