import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * `get_audit` against a **real** Postgres (finding D15). The mock in `ai-agent.test.ts` only checks
 * the parameters — that `object_id` is text and `$3::int` failed on every query is something only a
 * database sees. The table matches migration 011 including `run_id` from migration 135 (without the
 * foreign key).
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`
 * (throwaway): it recreates the schema `app`.
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
  queryReadOnly: vi.fn(),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const getAudit = AGENT_TOOLS.find((t) => t.definition.name === 'get_audit')!;
const ctx = { appId: 7, username: 'admin' };

describe.skipIf(!URL)('get_audit gegen Postgres', () => {
  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    await halter.db.query(`
      DROP SCHEMA IF EXISTS app CASCADE; CREATE SCHEMA app;
      CREATE TABLE app.audit_log (
        id SERIAL PRIMARY KEY, app_id INTEGER, username TEXT NOT NULL,
        action VARCHAR(40) NOT NULL, object_type VARCHAR(40) NOT NULL, object_id TEXT,
        before JSONB, after JSONB, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), run_id INTEGER);
      INSERT INTO app.audit_log (app_id, username, action, object_type, object_id, after, run_id) VALUES
        (7, 'admin', 'update', 'application_page_element', '3', '{"x":1}', NULL),
        (7, 'admin', 'create', 'collection', 'kunden', '{}', 905),
        (8, 'admin', 'update', 'application_page_element', '3', '{}', NULL);`);
  });
  afterAll(async () => {
    await halter.db?.end();
  });

  const lies = async (input: Record<string, unknown>) =>
    JSON.parse(await getAudit.handler(input, ctx)) as Array<{ object_id: string; by: string }>;

  it('liest ohne Filter — vorher scheiterte schon das', async () => {
    expect(await lies({})).toHaveLength(2);
  });

  it('filtert nach einer Id als Zahl und als Text', async () => {
    expect((await lies({ objectId: 3 })).map((r) => r.object_id)).toEqual(['3']);
    expect((await lies({ objectId: '3' })).map((r) => r.object_id)).toEqual(['3']);
  });

  it('filtert nach einem Namen', async () => {
    expect((await lies({ objectId: 'kunden' })).map((r) => r.object_id)).toEqual(['kunden']);
  });

  it('sagt, wer geschrieben hat — Person oder KI-Lauf (Demo-Befund L13)', async () => {
    const zeilen = await lies({});
    expect(zeilen.find((r) => r.object_id === '3')?.by).toBe('person');
    expect(zeilen.find((r) => r.object_id === 'kunden')?.by).toBe('assistant run #905');
  });
});
