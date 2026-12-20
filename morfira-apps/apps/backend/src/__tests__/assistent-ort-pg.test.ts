import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **Where the person is — against a real database** (ADR 0547, 0557). The unit test imitates the
 * queries; that `kontextDerPerson` read a column that does not exist (`application_page.title`) was
 * seen only by the database: every question from an opened page failed.
 *
 * Demonstrated: title from `meta`, locked and inactive page, record only with a page, table only if
 * the person may read it (not locked, not filtered by them).
 *
 * Runs only with `TEST_PG_URL` (throwaway DB, name with `test`/`wegwerf`).
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const { kontextDerPerson } = await import('../services/assistent-gespraech.js');

describe.skipIf(!URL)('Der Ort der Person (Postgres)', () => {
  const slug = `ort-${Date.now()}`;
  let appId = 0;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Dachdeckerei', '{}', $2) RETURNING id",
        [slug, slug.replace(/-/g, '_')]
      )
    ).rows[0].id as number;
    const rolle = (
      await sql(
        `INSERT INTO app.app_role (app_id, name, level, created_by)
         VALUES ($1, 'leser', 'viewer', 'admin') RETURNING id`,
        [appId]
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
       VALUES ($1, 'person', 'anna', 'admin')`,
      [rolle]
    );
    const seite = async (
      seitenSlug: string,
      meta: Record<string, unknown>,
      quelle: object,
      aktiv = true
    ) => {
      const id = (
        await sql(
          'INSERT INTO app.application_page (app_id, slug, meta, sort_order, is_active) VALUES ($1, $2, $3, 1, $4) RETURNING id',
          [appId, seitenSlug, JSON.stringify({ pageType: 'standard', ...meta }), aktiv]
        )
      ).rows[0].id as number;
      await sql(
        `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order)
         VALUES ($1, $2, 'table', 'liste', '{}', $3, 0)`,
        [appId, id, JSON.stringify(quelle)]
      );
    };
    await seite('auftraege', { title: 'Aufträge' }, { type: 'record', collection: 'auftraege' });
    await seite('ohne-titel', {}, { type: 'record', collection: 'kunden' });
    await seite(
      'kasse',
      { title: 'Kasse', roles: ['chef'] },
      { type: 'record', collection: 'rechnungen' }
    );
    await seite(
      'meine-zeiten',
      { title: 'Meine Zeiten' },
      { type: 'record', collection: 'zeiten', filter: { mitarbeiter: '${user.username}' } }
    );
    await seite('alt', { title: 'Alt' }, { type: 'record', collection: 'archiv' }, false);
  }, 600_000);

  afterAll(async () => {
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  it('liest den Titel der Seite aus `meta` — eine Seite ohne Titel heißt nach ihrem Kürzel', async () => {
    expect(await kontextDerPerson('anna', { app: slug, seite: 'auftraege' })).toEqual({
      app: { slug, name: 'Dachdeckerei' },
      seite: { slug: 'auftraege', titel: 'Aufträge' },
    });
    expect((await kontextDerPerson('anna', { app: slug, seite: 'ohne-titel' }))?.seite).toEqual({
      slug: 'ohne-titel',
      titel: 'ohne-titel',
    });
  });

  it('keine gesperrte, keine inaktive Seite — und ohne Seite kein Datensatz', async () => {
    const gesperrt = await kontextDerPerson('anna', { app: slug, seite: 'kasse', datensatz: 'R-1' });
    expect(gesperrt).toEqual({ app: { slug, name: 'Dachdeckerei' } });
    expect((await kontextDerPerson('anna', { app: slug, seite: 'alt' }))?.seite).toBeUndefined();
    expect(await kontextDerPerson('dora', { app: slug, seite: 'auftraege' })).toBeNull();
  });

  it('nennt die Tabelle des Datensatzes nur, wenn die Person sie lesen darf (ADR 0557)', async () => {
    const mit = (tabelle: string) =>
      kontextDerPerson('anna', { app: slug, seite: 'auftraege', datensatz: 'A-17', tabelle });
    expect(await mit('auftraege')).toMatchObject({ datensatz: 'A-17', tabelle: 'auftraege' });
    // locked page, filtered by the person, unknown, no abbreviation: only the key
    for (const t of ['rechnungen', 'zeiten', 'gibtsnicht', 'auftraege; DROP']) {
      const k = await mit(t);
      expect(k?.datensatz).toBe('A-17');
      expect(k?.tabelle).toBeUndefined();
    }
  });
});
