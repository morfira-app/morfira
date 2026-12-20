import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Bestaetigungsanfrage } from '../services/ai/bestaetigung.js';

/**
 * Regenerate a page (D12) and `check_app` with a page filter (D21) against a **real**, fully
 * migrated Postgres. Replacing deletes the elements, layouts and UI rules of an existing page in
 * one transaction — which tables, which columns, whether the page stays, only the database sees.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 * If the schema is missing, all migrations run first. Own app, deleted at the end.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
  },
  queryReadOnly: vi.fn(),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const werkzeug = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;

describe.skipIf(!URL)('Seite ersetzen und check_app-Umfang gegen Postgres', () => {
  let appId = 0;
  let seite = 0;
  let andere = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.application_page') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const slug = `klein-${Date.now()}`;
    appId = (
      await halter.db.query(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Klein', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    await halter.db.query(
      'INSERT INTO app.application_record_schema (app_id, collection, fields) VALUES ($1, $2, $3)',
      [
        appId,
        'kunden',
        JSON.stringify([
          { name: 'name', type: 'text', required: true },
          { name: 'ort', type: 'text' },
        ]),
      ]
    );
    const neu = async (s: string, meta: Record<string, unknown>) =>
      (
        await halter.db!.query(
          'INSERT INTO app.application_page (app_id, slug, meta, sort_order) VALUES ($1, $2, $3, 4) RETURNING id',
          [appId, s, JSON.stringify(meta)]
        )
      ).rows[0].id as number;
    seite = await neu('kunden', {
      title: 'Kunden',
      pageType: 'standard',
      icon: 'boxicons:bx-user',
      help: 'Alle Kunden.',
    });
    andere = await neu('rechnungen', { title: 'Rechnungen', pageType: 'standard' });
    for (const p of [seite, andere]) {
      await halter.db.query(
        `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, sort_order)
         VALUES ($1, $2, 'text', 'kopf', '{"content":"# Titel"}', 0),
                ($1, $2, 'table', 'alt', '{}', 1)`,
        [appId, p]
      );
    }
    await halter.db.query(
      `INSERT INTO app.application_page_ui_rule (app_id, page_id, rule, sort_order)
       VALUES ($1, $2, '{"name":"alt","trigger":{"type":"page_load"},"actions":[]}', 0)`,
      [appId, seite]
    );
  }, 600_000);

  afterAll(async () => {
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  it('check_app prüft mit `pages` nur diese Seiten (D21)', async () => {
    const ctx = { appId, username: 'admin', lockedAppId: appId };
    const alle = JSON.parse(await werkzeug('check_app').handler({}, ctx));
    const seitenAlle = new Set(
      [...alle.structure, ...alle.pages].map(
        (x: { page?: string; slug?: string }) => x.page ?? x.slug
      )
    );
    expect(seitenAlle).toEqual(new Set(['kunden', 'rechnungen']));
    expect(alle.scopeNote).toMatch(/Fix only the problems on pages that belong/);

    const nur = JSON.parse(await werkzeug('check_app').handler({ pages: ['kunden'] }, ctx));
    const seitenNur = new Set(
      [...nur.structure, ...nur.pages].map(
        (x: { page?: string; slug?: string }) => x.page ?? x.slug
      )
    );
    expect(seitenNur).toEqual(new Set(['kunden']));
    expect(nur.scopeNote).toBeUndefined();
  });

  it('ersetzt den Inhalt erst nach Zustimmung, die Seite bleibt (D12)', async () => {
    const confirmations: Bestaetigungsanfrage[] = [];
    const eingabe = { collection: 'kunden', form: 'master-detail', replacePageId: seite };
    const ohne = JSON.parse(
      await werkzeug('generate_crud_page').handler(eingabe, {
        appId,
        username: 'admin',
        confirmations,
      })
    );
    expect(ohne).toMatchObject({ executed: false, confirmationRequired: true });
    expect(confirmations[0]!.beschreibung).toContain('ihre 2 Elemente werden');
    const vorher = await halter.db!.query(
      'SELECT count(*)::int AS n FROM app.application_page_element WHERE page_id = $1',
      [seite]
    );
    expect(vorher.rows[0].n).toBe(2);

    const mit = JSON.parse(
      await werkzeug('generate_crud_page').handler(eingabe, {
        appId,
        username: 'admin',
        humanMessage: `Ja, LÖSCHEN ${confirmations[0]!.code}`,
      })
    );
    expect(mit).toMatchObject({
      replaced: true,
      pageId: seite,
      slug: 'kunden',
      replacedElements: 2,
    });

    const els = await halter.db!.query(
      'SELECT element_type, ref_name FROM app.application_page_element WHERE page_id = $1 ORDER BY sort_order',
      [seite]
    );
    expect(els.rows).toEqual([
      { element_type: 'table', ref_name: 'liste' },
      { element_type: 'record-form', ref_name: 'details' },
    ]);
    const layouts = await halter.db!.query(
      'SELECT count(*)::int AS n FROM app.application_page_layout WHERE page_id = $1',
      [seite]
    );
    expect(layouts.rows[0].n).toBe(3);
    const regeln = await halter.db!.query(
      'SELECT count(*)::int AS n FROM app.application_page_ui_rule WHERE page_id = $1',
      [seite]
    );
    expect(regeln.rows[0].n).toBe(0);
    const meta = await halter.db!.query(
      'SELECT sort_order, meta FROM app.application_page WHERE id = $1',
      [seite]
    );
    expect(meta.rows[0].sort_order).toBe(4);
    expect(meta.rows[0].meta).toMatchObject({
      title: 'Kunden',
      icon: 'boxicons:bx-user',
      help: 'Alle Kunden.',
    });
    // The other page stays untouched.
    const fremd = await halter.db!.query(
      'SELECT count(*)::int AS n FROM app.application_page_element WHERE page_id = $1',
      [andere]
    );
    expect(fremd.rows[0].n).toBe(2);
  });
});
