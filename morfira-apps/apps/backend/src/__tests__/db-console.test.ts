import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

// Mock the DB layer: `pool.query` (sources list, introspect, instance_setting) and `queryReadOnly`
// (the READ-ONLY-transaction path the console's local-pool queries must take).
const queryMock = vi.fn();
const queryReadOnlyMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: queryReadOnlyMock,
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The connector path ends here: what is checked is which app reference the console calls it with — the
// driver itself is not the subject of these tests.
const queryConnectorMock = vi.fn();
vi.mock('../services/connectors/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/connectors/index.js')>()),
  queryConnector: queryConnectorMock,
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const base = { userId: 1, displayName: 'X', domain: 'morfira', isSuperAdmin: false } as const;
const adminToken = signToken({ ...base, username: 'admin', roles: ['admin'], isAdmin: true });
const userToken = signToken({ ...base, username: 'user', roles: [], isAdmin: false });

/** Make the `features.dbConsole` flag read as explicitly disabled; everything else stays default. */
function disableDbConsole() {
  queryMock.mockImplementation((sql: string, params?: unknown[]) => {
    if (
      sql.includes('SELECT value FROM app.instance_setting') &&
      params?.[0] === 'features.dbConsole'
    ) {
      return Promise.resolve({ rows: [{ value: 'false' }] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  queryReadOnlyMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  queryConnectorMock.mockReset().mockResolvedValue([]);
});

/** An active connector #7 of app 2 and a global #9 (without an app); everything else as before. */
function withConnectors() {
  queryMock.mockImplementation((sql: string, params?: unknown[]) => {
    if (sql.includes('SELECT app_id FROM app.application_connector')) {
      const id = params?.[0];
      if (id === 7) return Promise.resolve({ rows: [{ app_id: 2 }] });
      if (id === 9) return Promise.resolve({ rows: [{ app_id: null }] });
      return Promise.resolve({ rows: [] });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

describe('GET /api/admin/db-console/sources', () => {
  it('requires authentication', async () => {
    const res = await request(app).get('/api/admin/db-console/sources');
    expect(res.status).toBe(401);
  });

  it('rejects a non-admin', async () => {
    const res = await request(app)
      .get('/api/admin/db-console/sources')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });

  it('lists the local pool plus mapped connectors across apps — global ones included', async () => {
    let listSql = '';
    queryMock.mockImplementation((sql: string) => {
      if (sql.includes('FROM app.application_connector')) {
        listSql = sql;
        return Promise.resolve({
          rows: [
            { id: 9, name: 'ERP', type: 'mssql', app_id: null, app_name: null },
            { id: 7, name: 'CRM', type: 'postgres', app_id: 2, app_name: 'Sales' },
          ],
        });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    const res = await request(app)
      .get('/api/admin/db-console/sources')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.localPoolAvailable).toBe(true);
    expect(res.body.data.connectors).toEqual([
      { connectorId: 9, name: 'ERP', type: 'mssql', appId: null, appName: null },
      { connectorId: 7, name: 'CRM', type: 'postgres', appId: 2, appName: 'Sales' },
    ]);
    // Counter-check for the cause: an inner join on `application` would silently drop the global one.
    expect(listSql).toMatch(/LEFT JOIN app\.application/);
  });

  it('with appId only what that app may use: own connectors and granted global ones', async () => {
    let call: { sql: string; params: unknown[] } | null = null;
    queryMock.mockImplementation((sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM app.application_connector')) call = { sql, params };
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    await request(app)
      .get('/api/admin/db-console/sources?appId=3')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(call!.params).toEqual([3]);
    expect(call!.sql).toMatch(/application_connector_grant/);

    await request(app)
      .get('/api/admin/db-console/sources')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(call!.params).toEqual([null]);
  });

  it('returns 403 when the dbConsole feature is disabled', async () => {
    disableDbConsole();
    const res = await request(app)
      .get('/api/admin/db-console/sources')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FEATURE_DISABLED');
  });
});

describe('POST /api/admin/db-console/query', () => {
  it('rejects a non-admin', async () => {
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ query: 'SELECT 1' });
    expect(res.status).toBe(403);
  });

  it('runs a read-only SELECT against the local pool via the READ-ONLY path', async () => {
    queryReadOnlyMock.mockResolvedValue({ rows: [{ n: 1 }], rowCount: 1 });
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'SELECT 1 AS n' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ columns: ['n'], rowCount: 1, truncated: false });
    // Proves enforceReadOnly=true: the local query went through the READ-ONLY transaction helper.
    expect(queryReadOnlyMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces a SQL execution error as 400 QUERY_ERROR (not a generic 500)', async () => {
    // The exact reported case: unqualified `application` (the table lives in schema `app`) fails in
    // Postgres. The console must return the real DB message, not "Internal server error".
    queryReadOnlyMock.mockRejectedValue(new Error('relation "application" does not exist'));
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'SELECT * FROM application' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('QUERY_ERROR');
    expect(res.body.message).toContain('does not exist');
  });

  it('rejects a write/DDL statement with READ_ONLY (assertReadOnly)', async () => {
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'DELETE FROM users' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('READ_ONLY');
    expect(queryReadOnlyMock).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown or inactive connector', async () => {
    withConnectors();
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'SELECT 1', connectorId: 5 });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('CONNECTOR_NOT_FOUND');
    expect(queryConnectorMock).not.toHaveBeenCalled();
  });

  it('runs a global connector without an app — no grant to check (ADR 0222)', async () => {
    withConnectors();
    queryConnectorMock.mockResolvedValue([{ n: 1 }]);
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'SELECT 1 AS n', connectorId: 9 });
    expect(res.status).toBe(200);
    expect(res.body.data.rowCount).toBe(1);
    // `null`, not `0`: “app 0” would never have a grant and would get 403.
    expect(queryConnectorMock).toHaveBeenCalledWith(null, 9, 'SELECT 1 AS n', []);
  });

  it('from an app workplace a global connector runs as that app — its grant applies', async () => {
    withConnectors();
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'SELECT 1', connectorId: 9, appId: 3 });
    expect(res.status).toBe(200);
    // App 3, not `null`: `queryConnector` thereby checks the app's grant (ADR 0222).
    expect(queryConnectorMock).toHaveBeenCalledWith(3, 9, 'SELECT 1', []);
  });

  it("takes an app connector's app from the connector, not from the request", async () => {
    withConnectors();
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'SELECT 1', connectorId: 7, appId: 3 });
    expect(res.status).toBe(200);
    expect(queryConnectorMock).toHaveBeenCalledWith(2, 7, 'SELECT 1', []);
  });

  it('returns 403 when the dbConsole feature is disabled', async () => {
    disableDbConsole();
    const res = await request(app)
      .post('/api/admin/db-console/query')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ query: 'SELECT 1' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FEATURE_DISABLED');
  });
});

describe('GET /api/admin/db-console/schema', () => {
  it('introspects the local pool when no connector is given', async () => {
    const res = await request(app)
      .get('/api/admin/db-console/schema')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ tables: [], foreignKeys: [] });
  });

  it('answers 404 for an unknown connector', async () => {
    withConnectors();
    const res = await request(app)
      .get('/api/admin/db-console/schema?connectorId=5')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('CONNECTOR_NOT_FOUND');
  });

  it('introspects a global connector without an app', async () => {
    withConnectors();
    const res = await request(app)
      .get('/api/admin/db-console/schema?connectorId=9')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(queryConnectorMock).toHaveBeenCalled();
    for (const call of queryConnectorMock.mock.calls) expect(call[0]).toBeNull();
  });
});

describe('Fremdschlüssel sieht auch eine Leserolle (ADR 0230)', () => {
  // `information_schema.referential_constraints` shows constraints only to roles with more than SELECT —
  // as `app_reader`/`<schema>__lesen` no foreign key ever arrived there (browser acceptance 2026-10-06).
  it('lokal über pg_catalog, begrenzt auf lesbare Tabellen', async () => {
    const res = await request(app)
      .get('/api/admin/db-console/schema?appId=3')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const sqls = queryReadOnlyMock.mock.calls.map((c) => String(c[0]));
    const fk = sqls.find((q) => q.includes('pg_constraint'));
    expect(fk).toBeDefined();
    expect(fk).toMatch(/has_table_privilege\(c\.conrelid, 'SELECT'\)/);
    expect(fk).toMatch(/has_table_privilege\(c\.confrelid, 'SELECT'\)/);
    expect(sqls.some((q) => q.includes('referential_constraints'))).toBe(false);
  });

  it('eine Quelle ohne pg_catalog fällt auf den Standard-Katalog zurück', async () => {
    withConnectors();
    queryConnectorMock.mockImplementation((_app: unknown, _id: unknown, sql: string) =>
      sql.includes('pg_constraint')
        ? Promise.reject(new Error("Table 'pg_catalog.pg_constraint' doesn't exist"))
        : Promise.resolve([])
    );
    const res = await request(app)
      .get('/api/admin/db-console/schema?connectorId=9')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const sqls = queryConnectorMock.mock.calls.map((c) => String(c[2]));
    expect(sqls.some((q) => q.includes('referential_constraints'))).toBe(true);
  });
});
