import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Page permission (ADR 0330) against a **real** Postgres: migrations 011, 199, 214, 215 and 216
 * verbatim, role service and page permission unchanged. What only a database shows: that the
 * queries fit the real columns (`meta->'roles'`, `start_page`, the view
 * `application_user_role`), that the order of the start pages in SQL is right and that the
 * takeover from a bundle passes the CHECK conditions of the basic roles.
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
const { sichtbareSeiten, startseiteFuer, oeffentlichSichtbareSeiten } =
  await import('../services/seitenrecht/sichtbar.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');
const CHEF = { username: 'chefin' };

describe.skipIf(!URL)('Seitenrecht gegen Postgres', () => {
  let dach = 0;
  let kopie = 0;
  const seite: Record<string, number> = {};

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const q = (sql: string, p?: unknown[]) => halter.db!.query(sql, p);
    await q('DROP SCHEMA IF EXISTS app CASCADE; CREATE SCHEMA app;');
    await q(`CREATE TABLE app.application (
               id SERIAL PRIMARY KEY, slug TEXT NOT NULL, name TEXT NOT NULL,
               meta JSONB NOT NULL DEFAULT '{}', is_active BOOLEAN NOT NULL DEFAULT true)`);
    await q(`CREATE TABLE app.application_page (
               id SERIAL PRIMARY KEY, app_id INTEGER NOT NULL REFERENCES app.application(id),
               slug TEXT NOT NULL, parent_id INTEGER REFERENCES app.application_page(id),
               meta JSONB NOT NULL DEFAULT '{}', is_active BOOLEAN NOT NULL DEFAULT true,
               sort_order INTEGER NOT NULL DEFAULT 0, UNIQUE (app_id, slug))`);
    await q(mig('011_rbac_audit.sql'));
    await q(mig('199_benutzerkonten.sql'));
    await q(mig('214_geraete_pin.sql'));
    // Since ADR 0616 the service also reads whether a second factor is in force (mig. 327).
    await q(mig('327_konto_zweiter_faktor.sql'));
    await q(mig('215_fachrollen.sql'));
    await q(mig('216_fachrolle_startseite.sql'));
    await q(mig('216_fachrolle_startseite.sql')); // idempotent

    dach = (
      await q(
        `INSERT INTO app.application (slug, name, meta) VALUES ('dach', 'Dach', '{"startPage":"wochenabschluss"}') RETURNING id`
      )
    ).rows[0].id;
    kopie = (
      await q("INSERT INTO app.application (slug, name) VALUES ('kopie', 'Kopie') RETURNING id")
    ).rows[0].id;
    const neu = async (slug: string, meta: object, parent?: string) => {
      seite[slug] = (
        await q(
          'INSERT INTO app.application_page (app_id, slug, meta, parent_id) VALUES ($1, $2, $3, $4) RETURNING id',
          [dach, slug, JSON.stringify(meta), parent ? seite[parent] : null]
        )
      ).rows[0].id;
    };
    await neu('wochenabschluss', { title: 'Wochenabschluss', roles: ['meister', 'buero'] });
    await neu('baustelle', { title: 'Baustelle' });
    await neu('rechnungen', { title: 'Rechnungen', roles: ['meister', 'buero'] });
    await neu('stammdaten', { title: 'Stammdaten', roles: ['meister', 'buero'] });
    await neu('material', { title: 'Material' }, 'stammdaten');

    await fachrollen.legeFachrolleAn(dach, { name: 'meister', level: 'admin' }, CHEF);
    await fachrollen.legeFachrolleAn(dach, { name: 'buero', level: 'editor' }, CHEF);
    await fachrollen.legeFachrolleAn(
      dach,
      { name: 'geselle', level: 'editor', label: 'Geselle', startPage: 'baustelle' },
      CHEF
    );
    await fachrollen.setzeRollenDerPerson(dach, 'meister', ['meister'], CHEF);
    await fachrollen.setzeRollenDerPerson(dach, 'buero', ['buero'], CHEF);
    await fachrollen.setzeRollenDerPerson(dach, 'geselle', ['geselle'], CHEF);
  });
  afterAll(async () => {
    await halter.db?.end();
  });

  const gesperrt = async (username: string) => {
    const sicht = await sichtbareSeiten(dach, { isAdmin: false, username });
    if (sicht === 'alle') return 'alle';
    const nachId = new Map(Object.entries(seite).map(([slug, id]) => [id, slug]));
    return [...sicht.gesperrt].map((id) => nachId.get(id)).sort();
  };

  it('der Geselle ist von Wochenabschluss, Rechnungen und Stammdaten samt Unterseite ausgesperrt', async () => {
    expect(await gesperrt('geselle')).toEqual([
      'material',
      'rechnungen',
      'stammdaten',
      'wochenabschluss',
    ]);
    expect(await gesperrt('buero')).toEqual([]);
  });

  it('der Meister ist App-Verwalter und sieht alles; eine entzogene Rolle wirkt sofort', async () => {
    expect(await gesperrt('meister')).toBe('alle');
    await fachrollen.setzeRollenDerPerson(dach, 'buero', [], CHEF);
    expect(await gesperrt('buero')).toEqual([
      'material',
      'rechnungen',
      'stammdaten',
      'wochenabschluss',
    ]);
    await fachrollen.setzeRollenDerPerson(dach, 'buero', ['buero'], CHEF);
  });

  it('eine Seite mit Seitenrecht ist nie öffentlich', async () => {
    const sicht = await oeffentlichSichtbareSeiten(dach);
    expect(sicht !== 'alle' && sicht.gesperrt.has(seite['rechnungen']!)).toBe(true);
    expect(sicht !== 'alle' && sicht.gesperrt.has(seite['baustelle']!)).toBe(false);
  });

  it('Startseite: die der Fachrolle, sonst die der App — nur, wenn sichtbar', async () => {
    const fuer = async (username: string) =>
      startseiteFuer(dach, { username }, await sichtbareSeiten(dach, { isAdmin: false, username }));
    expect(await fuer('geselle')).toBe('baustelle');
    expect(await fuer('buero')).toBe('wochenabschluss');
    // The highest level wins: the master has the journeyman role too, but his (admin) counts.
    const meister = (await fachrollen.listeFachrollen(dach)).find((r) => r.name === 'meister')!;
    await fachrollen.aendereFachrolle(dach, meister.id, { startPage: 'rechnungen' });
    await fachrollen.setzeRollenDerPerson(dach, 'meister', ['meister', 'geselle'], CHEF);
    expect(await fuer('meister')).toBe('rechnungen');
    // The journeyman does not see the app's start page — without one of his own it stays `null` (first menu page).
    const geselle = (await fachrollen.listeFachrollen(dach)).find((r) => r.name === 'geselle')!;
    await fachrollen.aendereFachrolle(dach, geselle.id, { startPage: null });
    expect(await fuer('geselle')).toBeNull();
    await fachrollen.aendereFachrolle(dach, geselle.id, { startPage: 'baustelle' });
  });

  it('eine Startseite, die es nicht gibt, lehnt der Dienst ab', async () => {
    await expect(
      fachrollen.legeFachrolleAn(
        dach,
        { name: 'azubi', level: 'viewer', startPage: 'gibtsnicht' },
        CHEF
      )
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('Fachrollen reisen ohne Mitglieder ins Bündel und kommen wieder an', async () => {
    const admin = (await fachrollen.listeFachrollen(dach)).find((r) => r.name === 'admin')!;
    await fachrollen.aendereFachrolle(dach, admin.id, { label: 'Inhaber' });
    const roles = await fachrollen.fachrollenFuerBuendel(dach);
    expect(roles).toEqual([
      { name: 'admin', label: 'Inhaber', level: 'admin' },
      { name: 'buero', level: 'editor' },
      { name: 'geselle', label: 'Geselle', level: 'editor', startPage: 'baustelle' },
      { name: 'meister', level: 'admin', startPage: 'rechnungen' },
    ]);
    expect(JSON.stringify(roles)).not.toContain('members');

    // Take over into another app — twice, and with a basic role that wants to change its level.
    const client = await halter.db!.connect();
    try {
      await fachrollen.uebernimmFachrollen(client, kopie, roles, CHEF);
      await fachrollen.uebernimmFachrollen(
        client,
        kopie,
        [...roles, { name: 'viewer', level: 'admin', label: 'Gast' }],
        CHEF
      );
    } finally {
      client.release();
    }
    const angekommen = await fachrollen.listeFachrollen(kopie);
    expect(angekommen.map((r) => [r.name, r.level, r.label, r.startPage, r.members])).toEqual([
      ['viewer', 'viewer', 'Gast', null, []],
      ['editor', 'editor', null, null, []],
      ['admin', 'admin', 'Inhaber', null, []],
      ['buero', 'editor', null, null, []],
      ['geselle', 'editor', 'Geselle', 'baustelle', []],
      ['meister', 'admin', null, 'rechnungen', []],
    ]);
  });

  it('eine Übernahme lässt die Mitglieder einer vorhandenen Rolle stehen', async () => {
    const client = await halter.db!.connect();
    try {
      await fachrollen.uebernimmFachrollen(
        client,
        dach,
        [{ name: 'geselle', level: 'viewer', label: 'Geselle (neu)' }],
        CHEF
      );
    } finally {
      client.release();
    }
    const geselle = (await fachrollen.listeFachrollen(dach)).find((r) => r.name === 'geselle')!;
    expect([geselle.level, geselle.label, geselle.members]).toEqual([
      'viewer',
      'Geselle (neu)',
      ['geselle', 'meister'],
    ]);
  });
});
