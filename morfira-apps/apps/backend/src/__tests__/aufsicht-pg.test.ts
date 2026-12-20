import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Shared oversight against a **real** Postgres (ADR 0424): the queries on `ai_run` and the
 * history are the core of “In meinem Namen” (on my behalf) and of B6 — a mocked pool checks no columns.
 * Demonstrated: only runs that the person vouches for, in the period; changed records counted
 * (distinct, not entries); the tool of an MCP run; the right to undo; the history names
 * the responsible person, the executor and the kind of run.
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it creates `app` anew.
 */

const URL = process.env['TEST_PG_URL'];

const halter = vi.hoisted(() => ({ db: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => (halter.db as pg.Pool).query(...(a as [string])) },
}));

const { inMeinemNamen, ruecknahmeErlaubt } = await import('../services/aufsicht.js');
const { getRecordHistory } = await import('../services/records/record-history.js');

describe.skipIf(!URL)('Gemeinsame Aufsicht (Postgres)', () => {
  beforeAll(async () => {
    halter.db = new pg.Pool({ connectionString: URL });
    const db = halter.db;
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await db.query(`
      DROP SCHEMA IF EXISTS app CASCADE;
      CREATE SCHEMA app;
      CREATE TABLE app.application (id serial PRIMARY KEY, slug text, name text);
      CREATE TABLE app.ai_run (id serial PRIMARY KEY, app_id int, kind text, username text,
        verantwortlich text, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
        stop_reason text, tool_calls jsonb NOT NULL DEFAULT '[]'::jsonb, prompt text NOT NULL DEFAULT '',
        reply text, checkpoint_id int);
      CREATE TABLE app.application_version (id serial PRIMARY KEY, app_id int, version int);
      -- Checkpoint 1 gehört zu App 1 (Version 4); Checkpoint 2 zu einer anderen App.
      INSERT INTO app.application_version (app_id, version) VALUES (1, 4), (2, 9);
      CREATE TABLE app.application_record_history (id serial PRIMARY KEY, app_id int, collection text,
        record_key text, action text, data jsonb, changed_by text,
        changed_at timestamptz NOT NULL DEFAULT now(), run_id int, verantwortlich text, ausfuehrend text);
      INSERT INTO app.application (slug, name) VALUES ('elektro', 'Elektro');
      -- 1: ein MCP-Lauf in Erikas Namen, zwei Datensätze (einer zweimal geändert)
      INSERT INTO app.ai_run (app_id, kind, username, verantwortlich, tool_calls)
        VALUES (1, 'mcp', 'mcp:copilot#6', 'erika', '[{"name":"apps_run_action"}]');
      -- 2: Erikas eigener Assistent, nur gelesen — sein Verweis zeigt auf den Checkpoint einer
      --    anderen App, der nicht als seiner gelten darf
      INSERT INTO app.ai_run (app_id, kind, username, verantwortlich, checkpoint_id)
        VALUES (1, 'assistant', 'erika', 'erika', 2);
      -- 3: ein Bau von außen, für den jemand anderes einsteht — mit Checkpoint (ADR 0428)
      INSERT INTO app.ai_run (app_id, kind, username, verantwortlich, prompt, reply, checkpoint_id)
        VALUES (1, 'builder', 'chef', 'chef', 'Bau von außen über MCP (mcp:claude#8)',
                'Seiten: +1 (auftraege)', 1);
      -- 4: Erika, aber vor 40 Tagen
      INSERT INTO app.ai_run (app_id, kind, username, verantwortlich, started_at)
        VALUES (1, 'mcp', 'mcp:copilot#6', 'erika', now() - interval '40 days');
      -- 5: der Bau-Assistent des Chefs (kein Bau von außen) — sein Antworttext ist keine Zusammenfassung
      INSERT INTO app.ai_run (app_id, kind, username, verantwortlich, prompt, reply, checkpoint_id)
        VALUES (1, 'builder', 'chef', 'chef', 'Baue die Auftragsseite', 'Fertig, die Seite steht.', 1);
      INSERT INTO app.application_record_history
        (app_id, collection, record_key, action, changed_by, run_id, verantwortlich, ausfuehrend) VALUES
        (1, 'rechnungen', 'R1', 'update', 'mcp:copilot#6', 1, 'erika', 'mcp'),
        (1, 'rechnungen', 'R1', 'update', 'mcp:copilot#6', 1, 'erika', 'mcp'),
        (1, 'rechnungen', 'R2', 'update', 'mcp:copilot#6', 1, 'erika', 'mcp'),
        (1, 'rechnungen', 'R3', 'update', 'jan', NULL, 'jan', 'mensch');`);
  });

  afterAll(async () => {
    await halter.db?.query('DROP SCHEMA IF EXISTS app CASCADE;');
    await halter.db?.end();
  });

  const ERIKA = { username: 'erika', roles: [], isAdmin: false };
  const ADMIN = { username: 'admin', roles: [], isAdmin: true };

  it('„In meinem Namen“: nur Läufe, für die sie einsteht, im Zeitraum', async () => {
    const laeufe = await inMeinemNamen(ERIKA, { tage: 7 });
    expect(laeufe.map((l) => l.runId)).toEqual([2, 1]);
    const mcp = laeufe.find((l) => l.runId === 1)!;
    expect(mcp).toMatchObject({
      kind: 'mcp',
      ausfuehrend: 'mcp:copilot#6',
      verantwortlich: 'erika',
      werkzeug: 'apps_run_action',
      datensaetze: 2,
      appName: 'Elektro',
      appSlug: 'elektro',
    });
    expect(laeufe.find((l) => l.runId === 2)?.datensaetze).toBe(0);
    // 30 days do not reach the run from 40 days ago.
    expect((await inMeinemNamen(ERIKA, { tage: 30 })).map((l) => l.runId)).not.toContain(4);
  });

  it('ein Admin sieht mit „alle“ jeden Lauf, ohne nur seine eigenen', async () => {
    expect((await inMeinemNamen(ADMIN, { alle: true })).map((l) => l.runId)).toEqual([5, 3, 2, 1]);
    expect(await inMeinemNamen(ADMIN)).toEqual([]);
  });

  it('Bau-Läufe: Checkpoint-Version, von außen, Zusammenfassung; zurück nur für Admins', async () => {
    const bau = (await inMeinemNamen(ADMIN, { alle: true })).find((l) => l.runId === 3)!;
    expect(bau).toMatchObject({
      checkpointVersion: 4,
      vonAussen: true,
      zusammenfassung: 'Seiten: +1 (auftraege)',
      kannZurueckspringen: true,
    });
    const chef = { username: 'chef', roles: [], isAdmin: false };
    const eigen = (await inMeinemNamen(chef)).find((l) => l.runId === 3)!;
    expect(eigen).toMatchObject({ checkpointVersion: 4, kannZurueckspringen: false });
    // The build assistant has a checkpoint, but is not an outside build.
    const assistentBau = (await inMeinemNamen(ADMIN, { alle: true })).find((l) => l.runId === 5)!;
    expect(assistentBau).toMatchObject({
      checkpointVersion: 4,
      vonAussen: false,
      zusammenfassung: null,
    });
    // The own assistant without a checkpoint is not an outside build.
    const assistent = (await inMeinemNamen(ERIKA)).find((l) => l.runId === 2)!;
    expect(assistent).toMatchObject({
      checkpointVersion: null,
      vonAussen: false,
      zusammenfassung: null,
      kannZurueckspringen: false,
    });
  });

  it('zurücknehmen darf, wer einsteht — und ein Admin jeden', async () => {
    expect(await ruecknahmeErlaubt(1, ERIKA)).toBe(true);
    expect(await ruecknahmeErlaubt(3, ERIKA)).toBe(false);
    expect(await ruecknahmeErlaubt(3, ADMIN)).toBe(true);
    expect(await ruecknahmeErlaubt(999, ADMIN)).toBe(false);
  });

  it('B6: die Historie nennt Verantwortlichen, Ausführenden und die Art des Laufs', async () => {
    const r2 = await getRecordHistory(1, 'rechnungen', 'R2');
    expect(r2[0]).toMatchObject({
      changedBy: 'mcp:copilot#6',
      verantwortlich: 'erika',
      ausfuehrend: 'mcp',
      laufArt: 'mcp',
    });
    const r3 = await getRecordHistory(1, 'rechnungen', 'R3');
    expect(r3[0]).toMatchObject({ changedBy: 'jan', ausfuehrend: 'mensch', laufArt: null });
  });
});
