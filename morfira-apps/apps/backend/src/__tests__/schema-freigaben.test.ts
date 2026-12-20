import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * GUARD for ADR 0217 (grants as data) and the check of existing data from ADR 0216.
 * A grant becomes a row **and** `app_freigabe_anwenden` (migration 172) — revoking likewise with `null`.
 */

process.env['APP_DB_ROLE_SECRET'] = 'y'.repeat(40);

const poolQuery = vi.fn();
const ddlQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: ddlQuery, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { tableRefs, collectSql } = await import('../services/app-sql-audit.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});

beforeEach(() => {
  poolQuery.mockReset();
  ddlQuery.mockReset().mockResolvedValue({ rows: [] });
  poolQuery.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/SELECT db_schema FROM app\.application WHERE id = \$1/.test(sql)) {
      return Promise.resolve({ rows: [{ db_schema: 'wissen' }] });
    }
    if (/SELECT 1 FROM app\.application WHERE db_schema/.test(sql)) {
      return Promise.resolve({
        rows: params[0] === 'test' ? [{}] : [],
        rowCount: params[0] === 'test' ? 1 : 0,
      });
    }
    if (/INSERT INTO app\.application_schema_grant/.test(sql))
      return Promise.resolve({ rows: [{ id: 3 }] });
    if (/DELETE FROM app\.application_schema_grant/.test(sql)) {
      return Promise.resolve({ rows: [{ ziel_schema: 'test', recht: 'lesen' }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

const ddl = () => ddlQuery.mock.calls.map((c) => [String(c[0]), c[1]]);

describe('Freigaben (ADR 0217)', () => {
  it('erteilt: Zeile und GRANT über die Funktion', async () => {
    const res = await request(app)
      .post('/api/admin/apps/5/schema-grants')
      .set('Authorization', `Bearer ${token}`)
      .send({ zielSchema: 'test', recht: 'lesen' });
    expect(res.status).toBe(201);
    expect(ddl()).toEqual([
      ['SELECT app.app_freigabe_anwenden($1, $2, $3)', ['wissen', 'test', 'lesen']],
    ]);
  });

  it('entzieht: Zeile weg und REVOKE (Recht null)', async () => {
    const res = await request(app)
      .delete('/api/admin/apps/5/schema-grants/3')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(ddl()).toEqual([
      ['SELECT app.app_freigabe_anwenden($1, $2, $3)', ['wissen', 'test', null]],
    ]);
  });

  it('weist das eigene Schema und Nicht-App-Schemata ab', async () => {
    for (const zielSchema of ['wissen', 'kunden']) {
      const res = await request(app)
        .post('/api/admin/apps/5/schema-grants')
        .set('Authorization', `Bearer ${token}`)
        .send({ zielSchema, recht: 'lesen' });
      expect(res.status).toBe(400);
    }
    const core = await request(app)
      .post('/api/admin/apps/5/schema-grants')
      .set('Authorization', `Bearer ${token}`)
      .send({ zielSchema: 'core', recht: 'schreiben' });
    expect(core.status).toBe(400);
    expect(ddl()).toEqual([]);
  });
});

describe('Bestandsprüfung (ADR 0216)', () => {
  it('erkennt Tabellen — qualifiziert, unqualifiziert, nicht in Zeichenketten', () => {
    expect(
      tableRefs("SELECT * FROM filme f JOIN app.application a ON 1=1 WHERE x = 'from secret'")
    ).toEqual([
      { schema: null, table: 'filme' },
      { schema: 'app', table: 'application' },
    ]);
    expect(tableRefs('UPDATE "Test"."Filme" SET a = 1')).toEqual([
      { schema: 'Test', table: 'Filme' },
    ]);
  });

  it('sammelt verfasstes SQL, aber nicht das von Connectoren', () => {
    const out: { ort: string; sql: string }[] = [];
    collectSql(
      {
        dataSource: { type: 'sql', query: 'SELECT 1 FROM a' },
        steps: [
          { type: 'write', query: 'DELETE FROM b' },
          { type: 'query', query: 'SELECT 1 FROM c', connectorId: 2 },
        ],
      },
      'X',
      out
    );
    expect(out.map((o) => o.sql)).toEqual(['SELECT 1 FROM a', 'DELETE FROM b']);
  });
});
