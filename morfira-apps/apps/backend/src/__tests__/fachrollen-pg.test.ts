import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import type { ContextTree } from '@morfira/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Business roles per app (ADR 0329) against a **real** Postgres: migrations 011, 199, 214 and 215
 * verbatim, service and role queries unchanged. The level computes the view
 * `app.application_user_role` (highest business role), a trigger creates the base roles, and the
 * takeover of the old assignments runs in the migration — only a database sees all of that.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`:
 * it recreates the schema `app`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));

const fachrollen = await import('../services/fachrollen.js');
const { getUserAppRole, grantOwnerRole } = await import('../middleware/rbac.js');
const { zugaenglicheAppIds } = await import('../services/app-access.js');
const { applyAppVariables } = await import('../services/app-variables.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');
const CHEF = { username: 'chefin' };

describe.skipIf(!URL)('Fachrollen gegen Postgres', () => {
  let dach = 0;
  let wiki = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const q = (sql: string) => halter.db!.query(sql);
    await q('DROP SCHEMA IF EXISTS app CASCADE; CREATE SCHEMA app;');
    await q(`CREATE TABLE app.application (
               id SERIAL PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL,
               is_active BOOLEAN NOT NULL DEFAULT true, meta JSONB NOT NULL DEFAULT '{}')`);
    await q('CREATE TABLE app.application_variable (app_id INTEGER, key TEXT, value TEXT)');
    // `applyAppVariables` also reads the instance's time zone (ADR 0393).
    await q('CREATE TABLE app.instance_setting (key TEXT PRIMARY KEY, value TEXT)');
    await q(mig('011_rbac_audit.sql'));
    await q(mig('199_benutzerkonten.sql'));
    await q(mig('214_geraete_pin.sql'));
    // Since ADR 0616 the service also reads whether a second factor is in force (mig. 327).
    await q(mig('327_konto_zweiter_faktor.sql'));
    // The state before mig. 215: two apps, one level per person and app.
    dach = (
      await q("INSERT INTO app.application (slug, name) VALUES ('dach', 'Dach') RETURNING id")
    ).rows[0].id;
    wiki = (
      await q("INSERT INTO app.application (slug, name) VALUES ('wiki', 'Wiki') RETURNING id")
    ).rows[0].id;
    await halter.db.query(
      `INSERT INTO app.application_user_role (app_id, username, role, granted_by) VALUES
         ($1, 'meister', 'admin', 'chefin'), ($1, 'buero', 'editor', 'chefin'),
         ($1, 'geselle', 'editor', 'chefin'), ($2, 'buero', 'viewer', 'chefin')`,
      [dach, wiki]
    );
    await q(mig('215_fachrollen.sql'));
    await q(mig('215_fachrollen.sql')); // idempotent — the second run finds the view
    // Start page per business role (ADR 0330): `listeFachrollen`/`legeFachrolleAn` read and write the column.
    await q(mig('216_fachrolle_startseite.sql'));
  });
  afterAll(async () => {
    await halter.db?.end();
  });

  const stufen = async (appId: number) =>
    Object.fromEntries(
      (
        await halter.db!.query(
          'SELECT username, role FROM app.application_user_role WHERE app_id = $1',
          [appId]
        )
      ).rows.map((r: { username: string; role: string }) => [r.username, r.role])
    );

  it('übernimmt jede alte Zuweisung als Grundrolle — die Stufe bleibt dieselbe', async () => {
    expect(await stufen(dach)).toEqual({ meister: 'admin', buero: 'editor', geselle: 'editor' });
    expect(await stufen(wiki)).toEqual({ buero: 'viewer' });
    const rollen = await fachrollen.listeFachrollen(dach);
    expect(rollen.map((r) => [r.name, r.builtin, r.members])).toEqual([
      ['viewer', true, []],
      ['editor', true, ['buero', 'geselle']],
      ['admin', true, ['meister']],
    ]);
  });

  it('jede neue App bekommt die drei Grundrollen, ihr Ersteller die Verwaltung', async () => {
    const neu = (
      await halter.db!.query(
        "INSERT INTO app.application (slug, name) VALUES ('neu', 'Neu') RETURNING id"
      )
    ).rows[0].id;
    await grantOwnerRole(neu, 'chefin');
    expect((await fachrollen.listeFachrollen(neu)).map((r) => r.name)).toEqual([
      'viewer',
      'editor',
      'admin',
    ]);
    expect(await getUserAppRole(neu, 'chefin')).toBe('admin');
  });

  it('mehrere Fachrollen: die Stufe ist die höchste', async () => {
    await fachrollen.legeFachrolleAn(
      dach,
      { name: 'geselle', label: 'Geselle', level: 'viewer' },
      CHEF
    );
    await fachrollen.legeFachrolleAn(dach, { name: 'baustelle', level: 'editor' }, CHEF);
    const { vorher, nachher } = await fachrollen.setzeRollenDerPerson(
      dach,
      'geselle',
      ['geselle'],
      CHEF
    );
    expect(vorher).toEqual(['editor']);
    expect(nachher).toEqual(['geselle']);
    expect(await getUserAppRole(dach, 'geselle')).toBe('viewer');

    await fachrollen.setzeRollenDerPerson(dach, 'geselle', ['geselle', 'baustelle'], CHEF);
    expect(await getUserAppRole(dach, 'geselle')).toBe('editor');
    const p = (await fachrollen.personenMitRollen(dach)).find((x) => x.username === 'geselle');
    expect(p).toEqual({ username: 'geselle', roles: ['baustelle', 'geselle'], level: 'editor' });
  });

  it('eine leere Liste nimmt die Person aus der App — auch aus der Liste ihrer Apps', async () => {
    await fachrollen.setzeRollenDerPerson(wiki, 'buero', [], CHEF);
    expect(await getUserAppRole(wiki, 'buero')).toBeNull();
    const apps = await zugaenglicheAppIds({ isAdmin: false, username: 'buero' });
    expect([...(apps ?? [])]).toEqual([dach]);
  });

  it('Zugriffsanfrage und Ersteller geben die Grundrolle dazu, ohne Fachrollen zu nehmen', async () => {
    await fachrollen.gibGrundrolle(dach, 'geselle', 'viewer', CHEF);
    expect(await fachrollen.rollenDerPerson(dach, 'geselle')).toEqual([
      'baustelle',
      'geselle',
      'viewer',
    ]);
    expect(await getUserAppRole(dach, 'geselle')).toBe('editor');
  });

  it('Grundrollen: nicht löschbar, Stufe fest, Beschriftung änderbar', async () => {
    const admin = (await fachrollen.listeFachrollen(dach)).find((r) => r.name === 'admin')!;
    await expect(fachrollen.loescheFachrolle(dach, admin.id)).rejects.toMatchObject({
      code: 'BUILTIN_ROLE',
    });
    await expect(
      fachrollen.aendereFachrolle(dach, admin.id, { level: 'viewer' })
    ).rejects.toMatchObject({ code: 'BUILTIN_ROLE' });
    const { nachher } = await fachrollen.aendereFachrolle(dach, admin.id, { label: 'Meisterbüro' });
    expect(nachher).toMatchObject({ name: 'admin', label: 'Meisterbüro', level: 'admin' });
    // Even bypassing the database: a base role is named like its level.
    await expect(
      halter.db!.query("UPDATE app.app_role SET level = 'viewer' WHERE id = $1", [admin.id])
    ).rejects.toThrow(/app_role_grundrolle/);
    await expect(
      halter.db!.query(
        "INSERT INTO app.app_role (app_id, name, level) VALUES ($1, 'editor', 'viewer')",
        [dach]
      )
    ).rejects.toThrow(/app_role_grundrolle|app_role_name_eindeutig/);
  });

  it('eigene Fachrolle: Stufe änderbar, Name doppelt abgewiesen, Löschen nimmt sie den Personen', async () => {
    const baustelle = (await fachrollen.listeFachrollen(dach)).find((r) => r.name === 'baustelle')!;
    await fachrollen.aendereFachrolle(dach, baustelle.id, { level: 'admin' });
    expect(await getUserAppRole(dach, 'geselle')).toBe('admin');
    await expect(
      fachrollen.legeFachrolleAn(dach, { name: 'baustelle', level: 'viewer' }, CHEF)
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await fachrollen.loescheFachrolle(dach, baustelle.id);
    expect(await fachrollen.rollenDerPerson(dach, 'geselle')).toEqual(['geselle', 'viewer']);
    expect(await getUserAppRole(dach, 'geselle')).toBe('viewer');
  });

  it('unbekannte Fachrolle und Gerät werden abgewiesen, Fachrollen fremder Apps nicht vergeben', async () => {
    await expect(
      fachrollen.setzeRollenDerPerson(dach, 'buero', ['gibtsnicht'], CHEF)
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await fachrollen.legeFachrolleAn(wiki, { name: 'redaktion', level: 'editor' }, CHEF);
    await expect(
      fachrollen.setzeRollenDerPerson(dach, 'buero', ['redaktion'], CHEF)
    ).rejects.toThrow(/Unknown role: redaktion/);
    await halter.db!.query(
      "INSERT INTO app.user_account (login, password_hash, kind) VALUES ('Tablet', 'x', 'geraet')"
    );
    await expect(fachrollen.setzeRollenDerPerson(dach, 'tablet', ['viewer'], CHEF)).rejects.toThrow(
      /is a device and gets no role/
    );
  });

  it('der Kontext trägt die Fachrollen der Person in dieser App (`${user.APP_ROLES}`)', async () => {
    const kontext = {
      user: { USERNAME: 'geselle' },
      app: { APP_ID: dach, APP_NAME: '' },
    } as unknown as ContextTree;
    await applyAppVariables(kontext, dach);
    expect(kontext.user.APP_ROLES).toEqual(['geselle', 'viewer']);
    expect(kontext.app.APP_SLUG).toBe('dach');

    const fremd = { user: { USERNAME: 'geselle' }, app: {} } as unknown as ContextTree;
    await applyAppVariables(fremd, wiki);
    expect(fremd.user.APP_ROLES).toEqual([]);
  });

  it('eine gelöschte App nimmt Fachrollen und Mitgliedschaften mit', async () => {
    await halter.db!.query('DELETE FROM app.application WHERE id = $1', [wiki]);
    const r = await halter.db!.query(
      'SELECT count(*)::int AS n FROM app.app_role WHERE app_id = $1',
      [wiki]
    );
    expect(r.rows[0].n).toBe(0);
  });
});
