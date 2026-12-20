import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD for ADR 0235 — the flow of `renameCollection`: if a place of use blocks, nothing is
 * touched (409, place of use named); otherwise in one transaction table → constraint/index names →
 * triggers → platform tables → configuration → mapping. Against real Postgres with roles the
 * whole path including the version return is played through; here it is about order and abort.
 */

const clientQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes('SELECT db_schema FROM app.application'))
    return { rows: [{ db_schema: 'kino' }] };
  if (sql.includes('to_regclass($1) AS t, (SELECT relkind')) {
    const exists = String(params[0]) === '"kino"."filme"';
    return { rows: [exists ? { t: params[0], kind: 'r' } : { t: null }] };
  }
  if (sql.startsWith('SELECT fields, meta FROM app.application_record_schema')) {
    return { rows: params[1] === 'filme' ? [{ fields: [{ name: 'titel', type: 'text' }] }] : [] };
  }
  if (sql.startsWith('SELECT 1 FROM app.application_record_schema'))
    return { rows: [], rowCount: 0 };
  if (sql.startsWith('SELECT conname')) {
    return { rows: [{ conname: 'filme_pkey' }, { conname: 'fremd' }] };
  }
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(async () => ({ rows: [], rowCount: 1 })), on: vi.fn() },
  ddlPool: { connect: async () => ({ query: clientQuery, release: vi.fn() }) },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const scan = vi.fn();
vi.mock('../services/records/collection-usages.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/collection-usages.js')>()),
  scanCollectionUsages: scan,
}));

const { renameCollection } = await import('../services/records/ddl.js');

const actor = { username: 'anna', via: 'admin' as const };
const sqls = () => clientQuery.mock.calls.map(([sql]) => String(sql));
const pos = (re: RegExp) => sqls().findIndex((s) => re.test(s));
const element = (kind: 'rewritten' | 'blocked') => ({
  objectType: 'element' as const,
  objectId: 7,
  name: 'liste',
  appId: 2,
  findings: [{ path: 'data_source.query', kind, sql: true }],
});

beforeEach(() => {
  clientQuery.mockClear();
  scan.mockReset();
});

describe('Umbenennen', () => {
  it('blockierter Fundort: 409 mit Namen, kein ALTER TABLE', async () => {
    scan.mockResolvedValue({ usages: [element('blocked')], writes: [] });
    await expect(renameCollection(2, 'filme', 'kinofilme', { actor })).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('liste'),
    });
    expect(sqls().some((s) => s.startsWith('ALTER TABLE'))).toBe(false);
    expect(sqls()).toContain('ROLLBACK');
  });

  it('Vorschau: Plan, nichts geschrieben', async () => {
    scan.mockResolvedValue({ usages: [element('blocked')], writes: [] });
    const plan = await renameCollection(2, 'filme', 'kinofilme', { dryRun: true, actor });
    expect(plan.blocked).toHaveLength(1);
    expect(sqls().some((s) => s.startsWith('ALTER TABLE'))).toBe(false);
  });

  it('Reihenfolge: Tabelle, Namen, Trigger, Plattform, Konfiguration, Zuordnung', async () => {
    scan.mockResolvedValue({
      usages: [element('rewritten')],
      writes: [{ sql: 'UPDATE app.application_page_element SET config = $2', params: [7, '{}'] }],
    });
    await renameCollection(2, 'filme', 'kinofilme', { actor });
    const steps = [
      /^ALTER TABLE "kino"\."filme" RENAME TO "kinofilme"/,
      /RENAME CONSTRAINT "filme_pkey" TO "kinofilme_pkey"/,
      /collection_attach_triggers/,
      /UPDATE app\.application_record_schema SET collection/,
      /UPDATE "kino"\._suche/,
      /UPDATE app\.application_page_element/,
      /INSERT INTO app\.application_collection_rename/,
      /^COMMIT$/,
    ].map(pos);
    expect(steps.every((p) => p >= 0)).toBe(true);
    expect([...steps].sort((a, b) => a - b)).toEqual(steps);
    // Foreign constraint names stay untouched.
    expect(sqls().some((s) => s.includes('"fremd"'))).toBe(false);
  });

  it('vergebener oder ungültiger Name', async () => {
    await expect(renameCollection(2, 'filme', 'Filme!', { actor })).rejects.toThrow();
    await expect(renameCollection(2, 'filme', 'filme', { actor })).rejects.toThrow();
    await expect(renameCollection(2, 'fehlt', 'neu', { actor })).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});
