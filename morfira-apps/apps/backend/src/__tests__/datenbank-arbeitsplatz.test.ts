import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * GUARD for the backend side of the “Datenbank” (database) workspace: the “Verlauf” (history) tab
 * filters the log by object, the “Zugriff” (access) tab asks the opposite direction of the
 * grants — who may access the schema of **this** app.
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

beforeEach(() => {
  poolQuery.mockReset().mockImplementation((sql: string) => {
    if (/SELECT db_schema FROM app\.application WHERE id = \$1/.test(sql)) {
      return Promise.resolve({ rows: [{ db_schema: 'stamm' }] });
    }
    if (/WHERE g\.ziel_schema = \$1/.test(sql)) {
      return Promise.resolve({
        rows: [
          {
            app_id: 7,
            app_name: 'Verkauf',
            recht: 'lesen',
            erteilt_von: 'anna',
            erteilt_am: new Date('2026-10-01T10:00:00Z'),
          },
        ],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

/** Parameters of the call whose SQL matches `pattern`. */
function paramsOf(pattern: RegExp): unknown[] | undefined {
  return poolQuery.mock.calls.find(([sql]) => pattern.test(String(sql)))?.[1] as
    | unknown[]
    | undefined;
}

describe('Verlauf: Protokoll nach Objekt filtern', () => {
  it('Arten und Objekt reisen als Parameter', async () => {
    const res = await request(app)
      .get(
        '/api/admin/apps/5/audit?objectType=application_record_schema,application_record&objectId=filme'
      )
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(paramsOf(/FROM app\.audit_log/)).toEqual([
      5,
      ['application_record_schema', 'application_record'],
      'filme',
    ]);
  });

  it('ohne Filter wie bisher: alle Einträge der App', async () => {
    const res = await request(app)
      .get('/api/admin/apps/5/audit')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(paramsOf(/FROM app\.audit_log/)).toEqual([5, [], null]);
  });
});

describe('Zugriff: wer darf auf dieses Schema zugreifen', () => {
  it('fragt nach dem Schema der App und nennt App, Recht und Erteiler', async () => {
    const res = await request(app)
      .get('/api/admin/apps/5/schema-grants/incoming')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(paramsOf(/WHERE g\.ziel_schema = \$1/)).toEqual(['stamm']);
    expect(res.body.data).toEqual([
      {
        appId: 7,
        appName: 'Verkauf',
        recht: 'lesen',
        erteiltVon: 'anna',
        erteiltAm: '2026-10-01T10:00:00.000Z',
      },
    ]);
  });
});
