import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * The import endpoint at the HTTP boundary — with a pool that can also `connect()` (the import
 * writes transactionally). A separate file instead of `app.test.ts`, so that its lean query mock
 * stays untouched.
 */
const clientQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: vi.fn(),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { pool } from '../db/pool.js';
import { createApp } from '../app.js';
import { signToken } from '../middleware/auth.js';

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

/** A schema with required field `nr` — exactly the situation from the incident report. */
const SCHEMA_ROW = {
  collection: 'filme',
  fields: [
    { name: 'nr', type: 'number', label: 'Nr', required: true },
    { name: 'titel', type: 'text', label: 'Titel' },
  ],
  key_field: null,
};

beforeEach(() => {
  clientQuery.mockReset();
  // Every query on the transaction client: the collection table including its schema (ADR 0211,
  // schema `kino`) when asked for, otherwise empty.
  clientQuery.mockImplementation((sql: string) =>
    typeof sql === 'string' && sql.includes('application_record_schema')
      ? Promise.resolve({ rows: [{ ...SCHEMA_ROW, db_schema: 'kino' }], rowCount: 1 })
      : Promise.resolve({ rows: [], rowCount: 0 })
  );
  vi.mocked(pool.connect).mockResolvedValue({
    query: clientQuery,
    release: vi.fn(),
  } as never);
  vi.mocked(pool.query).mockResolvedValue({ rows: [], rowCount: 0 } as never);
});

/**
 * Read errors and validation errors are two different things — confusing them costs the user the
 * solution.
 *
 * The reported case: a list with the header `Nr,Titel,…` against a schema with `nr`, `titel`, …
 * was read flawlessly (838 rows) and only failed on writing with “nr: required” — but what was
 * reported was “Die Datei konnte nicht gelesen werden. Trennzeichen prüfen.” (The file could not
 * be read. Check the delimiter.) The advice led nowhere because the diagnosis was wrong.
 */
describe('POST /records/import — Lesefehler vs. Prüfungsfehler', () => {
  it('ein Datensatz, der nicht zum Datenmodell passt, ist RECORD_INVALID mit Datensatz-Nummer', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ collection: 'filme', format: 'csv', content: 'Nr,Titel\n1,Ada\n2,Grace' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('RECORD_INVALID');
    expect(res.body.details.record).toMatchObject({ number: 1 });
    expect(res.body.details.record.issues[0]).toMatchObject({ field: 'nr', code: 'required' });
  });

  it('eine kaputte Datei bleibt IMPORT_FAILED — mit Fundstelle', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ collection: 'filme', format: 'csv', content: 'a,b\n1,2\n1,2,3' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IMPORT_FAILED');
    expect(res.body.details.parse).toMatchObject({ code: 'row_length', row: 3 });
  });

  it('mit Spaltenzuordnung geht derselbe Inhalt durch', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/records/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        collection: 'filme',
        format: 'csv',
        content: 'Nr,Titel\n1,Ada\n2,Grace',
        columnMapping: { Nr: 'nr', Titel: 'titel' },
      });

    expect(res.status).toBe(200);
    // `count` stays what it was; the tally comes alongside (ADR 0077). The target table is empty in
    // the mock, so both rows are new — and the mode is the default `upsert`.
    expect(res.body.data).toMatchObject({
      collection: 'filme',
      count: 2,
      mode: 'upsert',
      created: 2,
      updated: 0,
      skipped: 0,
      removed: 0,
    });
    // And the values land in the columns of the data model, not under the column titles — the rows
    // travel as a JSON list in the first binding parameter (jsonb_populate_recordset, ADR 0211).
    const insert = clientQuery.mock.calls.find(
      (call) => typeof call[0] === 'string' && call[0].includes('INSERT INTO "kino"."filme"')
    );
    expect(String(insert?.[0])).toContain('(record_key, "nr", "titel")');
    const written = JSON.parse(String((insert?.[1] as unknown[])[0])) as Array<
      Record<string, unknown>
    >;
    expect(written[0]).toMatchObject({ nr: 1, titel: 'Ada' });
  });

  it('die Zuordnung reist in den Audit-Eintrag — was geschrieben wurde, ist nachvollziehbar', async () => {
    await request(app)
      .post('/api/admin/apps/1/records/import')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        collection: 'filme',
        format: 'csv',
        content: 'Nr,Titel\n1,Ada',
        columnMapping: { Nr: 'nr', Titel: 'titel' },
      });

    const auditCall = vi
      .mocked(pool.query)
      .mock.calls.find((call) => String(call[0]).includes('audit_log'));
    expect(JSON.stringify(auditCall?.[1])).toContain('columnMapping');
  });
});
