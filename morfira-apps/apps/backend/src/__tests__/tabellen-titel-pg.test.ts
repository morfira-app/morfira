import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Tables are named in the log and in “Meine Aufgaben” (My tasks) after the title of their page (demo finding
 * electrical app: “Zu auftraege · A-2026-0004”). Against a **real**, fully migrated Postgres, because the
 * rule is in SQL: same abbreviation before data source, ambiguous or without a title → no entry.
 * Plus the log of a real run with a reference and a changed record.
 *
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { tabellenTitel, tabellenSchluessel } =
  await import('../services/workflows/tabellen-titel.js');
const { laufProtokoll } = await import('../services/workflows/meine-aufgaben.js');

describe.skipIf(!URL)('Tabellen heißen nach ihrer Seite — gegen Postgres', () => {
  let appId = 0;
  let workflowId = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.workflow_run') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const slug = `titel-${Date.now()}`;
    appId = (
      await halter.db.query(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Titel', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    const seite = async (s: string, meta: Record<string, unknown>, quelle?: string) => {
      const id = (
        await halter.db!.query(
          'INSERT INTO app.application_page (app_id, slug, meta, sort_order) VALUES ($1, $2, $3, 0) RETURNING id',
          [appId, s, JSON.stringify(meta)]
        )
      ).rows[0].id as number;
      if (quelle) {
        await halter.db!.query(
          `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order)
           VALUES ($1, $2, 'table', 'liste', '{}', $3, 0)`,
          [appId, id, JSON.stringify({ type: 'record', collection: quelle })]
        );
      }
    };
    // The same abbreviation beats another page with the same source.
    await seite('auftraege', { title: 'Aufträge' });
    await seite('start', { title: 'Start' }, 'auftraege');
    // Only via the data source, exactly one page.
    await seite('stoerungsdienst', { title: 'Störungsdienst' }, 'stoerungen');
    // Ambiguous: two pages show `kunden`, none is named so.
    await seite('kundenliste', { title: 'Kundenliste' }, 'kunden');
    await seite('kundenkarte', { title: 'Kundenkarte' }, 'kunden');
    // Page without a title.
    await seite('notizen', {});
  }, 600_000);

  afterAll(async () => {
    if (workflowId) await halter.db?.query('DELETE FROM app.workflow WHERE id = $1', [workflowId]);
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  it('gleiches Kürzel vor Datenquelle, eindeutige Datenquelle, sonst nichts', async () => {
    const titel = await tabellenTitel(
      ['auftraege', 'stoerungen', 'kunden', 'notizen', 'gibts_nicht', 'auftraege'].map((c) => ({
        appId,
        collection: c,
      }))
    );
    expect(titel.get(tabellenSchluessel(appId, 'auftraege'))).toBe('Aufträge');
    expect(titel.get(tabellenSchluessel(appId, 'stoerungen'))).toBe('Störungsdienst');
    expect(titel.has(tabellenSchluessel(appId, 'kunden'))).toBe(false);
    expect(titel.has(tabellenSchluessel(appId, 'notizen'))).toBe(false);
    expect(titel.has(tabellenSchluessel(appId, 'gibts_nicht'))).toBe(false);
    // Another app with the same table does not get the title.
    expect((await tabellenTitel([{ appId: appId + 100000, collection: 'auftraege' }])).size).toBe(
      0
    );
  });

  it('Protokoll: Bezug und geänderte Datensätze tragen den Titel', async () => {
    workflowId = (
      await halter.db!.query(
        `INSERT INTO app.workflow (name, trigger_type, config, created_by)
         VALUES ($1, 'manual', '{"nodes":[],"edges":[]}', 'test') RETURNING id`,
        [`titel-${Date.now()}`]
      )
    ).rows[0].id;
    const runId = (
      await halter.db!.query(
        `INSERT INTO app.workflow_run (workflow_id, status, started_by, subject_app_id, subject_collection, subject_key)
         VALUES ($1, 'success', 'buero', $2, 'auftraege', 'A-2026-0004') RETURNING id`,
        [workflowId, appId]
      )
    ).rows[0].id as number;
    await halter.db!.query(
      `INSERT INTO app.application_record_history (app_id, collection, record_key, action, workflow_run_id)
       VALUES ($1, 'stoerungen', 'S-1', 'update', $2), ($1, 'kunden', 'K-1', 'update', $2)`,
      [appId, runId]
    );
    const p = await laufProtokoll(runId);
    expect(p!.subject).toEqual({
      collection: 'auftraege',
      collectionLabel: 'Aufträge',
      recordKey: 'A-2026-0004',
    });
    expect(p!.changedRecords.map((r) => [r.collection, r.collectionLabel])).toEqual([
      ['stoerungen', 'Störungsdienst'],
      ['kunden', null],
    ]);
  });
});
