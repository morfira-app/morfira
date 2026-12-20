import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * GUARD for ADR 0222 on the administration page: granting/revoking global connectors (row +
 * audit) and the lists — an app sees only its own and granted global connectors, the
 * instance level names the apps with a grant per connector.
 */

const poolQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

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

const calls = () => poolQuery.mock.calls.map((c) => [String(c[0]), c[1] as unknown[]] as const);
const auditCalls = () => calls().filter(([sql]) => /INSERT INTO app\.audit_log/.test(sql));

beforeEach(() => {
  poolQuery.mockReset();
  poolQuery.mockImplementation((sql: string, params: unknown[] = []) => {
    if (/SELECT 1 FROM app\.application WHERE id = \$1/.test(sql))
      return Promise.resolve({ rows: [{}], rowCount: 1 });
    // Only #3 is a global HTTP connector; #4 belongs to an app (the filter `app_id IS NULL`).
    if (
      /SELECT name FROM app\.application_http_connector WHERE id = \$1 AND app_id IS NULL/.test(sql)
    )
      return Promise.resolve({ rows: params[0] === 3 ? [{ name: 'Zentrale API' }] : [] });
    if (/INSERT INTO app\.application_connector_grant/.test(sql))
      return Promise.resolve({ rows: [{ id: 11 }], rowCount: 1 });
    if (/DELETE FROM app\.application_connector_grant/.test(sql)) {
      return Promise.resolve({
        rows: params[0] === 11 ? [{ db_connector_id: null, http_connector_id: 3 }] : [],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('Connector-Freigaben (ADR 0222)', () => {
  it('erteilt: Zeile in der HTTP-Spalte und Audit-Eintrag', async () => {
    const res = await request(app)
      .post('/api/admin/apps/5/connector-grants')
      .set('Authorization', `Bearer ${token}`)
      .send({ art: 'http', connectorId: 3 });
    expect(res.status).toBe(201);
    const insert = calls().find(([sql]) =>
      /INSERT INTO app\.application_connector_grant/.test(sql)
    )!;
    expect(insert[0]).toContain('http_connector_id');
    expect(insert[1]).toEqual([5, 3, 'admin']);
    expect(auditCalls()).toHaveLength(1);
    expect(JSON.stringify(auditCalls()[0]![1])).toContain('connector_grant');
  });

  it('weist einen Connector ab, der nicht global ist', async () => {
    const res = await request(app)
      .post('/api/admin/apps/5/connector-grants')
      .set('Authorization', `Bearer ${token}`)
      .send({ art: 'http', connectorId: 4 });
    expect(res.status).toBe(400);
    expect(calls().some(([sql]) => /INSERT INTO app\.application_connector_grant/.test(sql))).toBe(
      false
    );
  });

  it('entzieht: Zeile weg und Audit-Eintrag; unbekannte Freigabe ist 404', async () => {
    const res = await request(app)
      .delete('/api/admin/apps/5/connector-grants/11')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const del = calls().find(([sql]) => /DELETE FROM app\.application_connector_grant/.test(sql))!;
    expect(del[1]).toEqual([11, 5]); // only the grant of THIS app
    expect(auditCalls()).toHaveLength(1);
    const weg = await request(app)
      .delete('/api/admin/apps/5/connector-grants/12')
      .set('Authorization', `Bearer ${token}`);
    expect(weg.status).toBe(404);
  });

  it('verweigert Nicht-Admins', async () => {
    const user = signToken({
      userId: 2,
      username: 'u',
      displayName: 'U',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    });
    const res = await request(app)
      .post('/api/admin/apps/5/connector-grants')
      .set('Authorization', `Bearer ${user}`)
      .send({ art: 'http', connectorId: 3 });
    expect(res.status).toBe(403);
    expect(calls().some(([sql]) => /INSERT INTO app\.application_connector_grant/.test(sql))).toBe(
      false
    );
  });
});

describe('Connector-Listen (ADR 0222)', () => {
  it('App-Ebene: eigene plus nur freigegebene globale Connectoren', async () => {
    for (const pfad of ['connectors', 'http-connectors']) {
      poolQuery.mockClear();
      const res = await request(app)
        .get(`/api/admin/apps/5/${pfad}`)
        .set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(200);
      const [sql, params] = calls()[0]!;
      expect(sql).toContain('app_id IS NULL AND EXISTS');
      expect(sql).toContain('application_connector_grant');
      expect(sql).toContain(pfad === 'connectors' ? 'g.db_connector_id' : 'g.http_connector_id');
      expect(sql).not.toContain('granted_apps');
      expect(params).toEqual([5]);
    }
  });

  it('Instanz-Ebene: globale Connectoren mit den Apps, für die sie freigegeben sind', async () => {
    const res = await request(app)
      .get('/api/admin/global/connectors')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const [sql] = calls()[0]!;
    expect(sql).toContain('granted_apps');
    expect(sql).toContain('WHERE app_id IS NULL');
  });
});
