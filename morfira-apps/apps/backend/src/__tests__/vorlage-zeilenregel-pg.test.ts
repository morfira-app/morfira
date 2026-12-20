import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The gallery template “Architekturbüro” with a row rule (ADR 0630), against a **real** Postgres with
 * the logins of operation: created from the template as it stands after all migrations (mig. 331),
 * the time bookings show each person their own and the office management all; the fee pages belong
 * to that role. Where a rule cannot hold (here: the backup login without `BYPASSRLS`), the app is
 * created all the same — without the rule, and the result says so.
 *
 * Runs only with `TEST_PG_URL` (`scripts/pg-tests.mjs`: a throwaway database built like operation,
 * roles with the password `wegwerf`).
 */

const URL_ADMIN = process.env['TEST_PG_URL'];
const PASSWORD = process.env['TEST_PG_ROLE_PASSWORD'] ?? 'wegwerf';

function urlAs(user: string): string {
  const u = new URL(URL_ADMIN!);
  u.username = user;
  u.password = PASSWORD;
  return u.toString();
}

if (URL_ADMIN) {
  process.env['DATABASE_URL'] = urlAs('app_rt');
  process.env['READ_DATABASE_URL'] = urlAs('app_reader');
  process.env['DDL_DATABASE_URL'] = urlAs('app_owner');
  process.env['BACKUP_DATABASE_URL'] = urlAs('morfira_backup');
  process.env['APP_DB_ROLE_SECRET'] = 'template-row-rule-test-secret-0123456789';
}

describe.skipIf(!URL_ADMIN)('Architekturbüro with a row rule (ADR 0630)', () => {
  let su: pg.Pool;
  let pools: typeof import('../db/pool.js');
  let transfer: typeof import('../services/app-transfer.js');
  let vorlage: typeof import('../services/vorlage-anlegen.js');
  let store: typeof import('../services/records/record-store.js');
  let sicht: typeof import('../services/zeilen-sicht.js');

  const anlegen = async (slug: string) => {
    const roh = await su.query<{ bundle: unknown }>(
      "SELECT bundle FROM app.app_template WHERE name = 'Architekturbüro' AND created_by = 'system'"
    );
    const bundle = await vorlage.vorlageAlsAppBuendel(roh.rows[0]!.bundle, () => 'de');
    // Without any row scope — as the reconciliation of the built-in parts at startup creates apps.
    return transfer.importApp(bundle, { slug, username: 'admin' });
  };
  const geschuetzt = async (schema: string) =>
    (
      await su.query<{ an: boolean }>(
        `SELECT c.relrowsecurity AS an FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = $1 AND c.relname = 'zeitbuchungen'`,
        [schema]
      )
    ).rows[0]?.an;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL_ADMIN ?? ''))
      throw new Error('TEST_PG_URL must point at a throwaway database');
    su = new pg.Pool({ connectionString: URL_ADMIN, max: 2 });
    pools = await import('../db/pool.js');
    transfer = await import('../services/app-transfer.js');
    vorlage = await import('../services/vorlage-anlegen.js');
    store = await import('../services/records/record-store.js');
    sicht = await import('../services/zeilen-sicht.js');
  });

  afterAll(async () => {
    await su?.end().catch(() => undefined);
    await pools?.pool.end().catch(() => undefined);
    if (pools && pools.readPool !== pools.pool) await pools.readPool.end().catch(() => undefined);
    if (pools && pools.ddlPool !== pools.pool) await pools.ddlPool.end().catch(() => undefined);
  });

  it('creates the app with the rule, the role, its pages and every sample booking', async () => {
    const app = await anlegen(`arch-zr-${Date.now()}`);
    expect(app.deactivated.filter((d) => d.kind === 'row_rule')).toEqual([]);
    const schema = (
      await su.query<{ db_schema: string }>('SELECT db_schema FROM app.application WHERE id = $1', [
        app.appId,
      ])
    ).rows[0]!.db_schema;
    expect(await geschuetzt(schema)).toBe(true);

    const rolle = await su.query(
      "SELECT level FROM app.app_role WHERE app_id = $1 AND name = 'bueroleitung'",
      [app.appId]
    );
    expect(rolle.rows).toEqual([{ level: 'editor' }]);
    const seiten = await su.query<{ slug: string; roles: unknown }>(
      `SELECT slug, meta->'roles' AS roles FROM app.application_page
        WHERE app_id = $1 AND slug IN ('honorar', 'team') ORDER BY slug`,
      [app.appId]
    );
    expect(seiten.rows).toEqual([
      { slug: 'honorar', roles: ['bueroleitung'] },
      { slug: 'team', roles: ['bueroleitung'] },
    ]);

    // Sample data: the template's, written in full despite the rule.
    const alle = (
      await su.query<{ n: string }>(`SELECT count(*) AS n FROM "${schema}".zeitbuchungen`)
    ).rows[0]!.n;
    expect(Number(alle)).toBeGreaterThan(10);
    // Without a scope nothing; a member of the office management everything; a person their own.
    expect(await store.queryRecords(app.appId, 'zeitbuchungen', {})).toEqual([]);
    const person = (
      await su.query<{ benutzer: string; record_key: string }>(
        `SELECT m.benutzer, m.record_key FROM "${schema}".mitarbeitende m
          WHERE m.benutzer IS NOT NULL AND m.benutzer <> ''
            AND EXISTS (SELECT 1 FROM "${schema}".zeitbuchungen b WHERE b.mitarbeiter = m.record_key)
          ORDER BY m.record_key LIMIT 1`
      )
    ).rows[0]!;
    await su.query(
      `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
       SELECT id, 'person', $2, 'test' FROM app.app_role WHERE app_id = $1 AND name = 'viewer'`,
      [app.appId, person.benutzer]
    );
    const eigene = (
      await su.query<{ n: string }>(
        `SELECT count(*) AS n FROM "${schema}".zeitbuchungen WHERE mitarbeiter = $1`,
        [person.record_key]
      )
    ).rows[0]!.n;
    await sicht.alsPerson(person.benutzer, { verwalterSiehtAlles: true }, async () => {
      const zeilen = await store.queryRecords(app.appId, 'zeitbuchungen', {});
      expect(zeilen.length).toBe(Number(eigene));
      expect(zeilen.every((z) => z['mitarbeiter'] === person.record_key)).toBe(true);
    });
  });

  it('creates the app without the rule where it cannot hold — and says so', async () => {
    await su.query('ALTER ROLE morfira_backup NOBYPASSRLS');
    try {
      const app = await anlegen(`arch-ohne-${Date.now()}`);
      expect(app.deactivated).toContainEqual({
        kind: 'row_rule',
        name: 'zeitbuchungen',
        reasons: ['no_role_separation'],
      });
      const schema = (
        await su.query<{ db_schema: string }>(
          'SELECT db_schema FROM app.application WHERE id = $1',
          [app.appId]
        )
      ).rows[0]!.db_schema;
      expect(await geschuetzt(schema)).toBe(false);
      const meta = await su.query(
        `SELECT meta ? 'rowAccess' AS regel FROM app.application_record_schema
          WHERE app_id = $1 AND collection = 'zeitbuchungen'`,
        [app.appId]
      );
      expect(meta.rows).toEqual([{ regel: false }]);
    } finally {
      await su.query('ALTER ROLE morfira_backup BYPASSRLS');
    }
  });
});
