import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * ADR 0632: during the preview a NEW app asks before every assistant action — the default of
 * `app.application.assistant_always_confirm` is on (Mig. 332). Checked against a real migrated
 * database, because only there the column default decides; the creation paths (`app-create.ts`,
 * `app-transfer.ts`) never name the column and so inherit it.
 *
 * Runs only with `TEST_PG_URL` (via `pnpm test:pg`, which creates a migrated database per file).
 */

const URL = process.env['TEST_PG_URL'];

describe.skipIf(!URL)('Assistant asks by default (Postgres)', () => {
  let db: pg.Pool;

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL });
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL points to '${name}' — only test or throwaway databases.`);
    }
  });
  afterAll(async () => {
    await db?.end();
  });

  it('a new app without an explicit value asks before every action', async () => {
    const { rows } = await db.query<{ fragt: boolean }>(
      `INSERT INTO app.application (slug, name, meta, db_schema)
       VALUES ('fragt-ab-werk', 'Fragt ab Werk', '{}', 'app_fragt_ab_werk')
       RETURNING assistant_always_confirm AS fragt`
    );
    expect(rows[0]!.fragt).toBe(true);
  });

  it('the switch can still be turned off per app', async () => {
    const { rows } = await db.query<{ fragt: boolean }>(
      `UPDATE app.application SET assistant_always_confirm = false
       WHERE slug = 'fragt-ab-werk' RETURNING assistant_always_confirm AS fragt`
    );
    expect(rows[0]!.fragt).toBe(false);
  });
});
