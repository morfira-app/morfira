import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
const connectMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: connectMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

const V1 = {
  meta: { key: 'demo-skill', version: '1.0.0', name: 'Demo' },
  provides: [
    { seam: 'element-type', content: { typeKey: 'demo-badge', baseType: 'kpi', label: 'Badge' } },
  ],
  requires: ['seam:register:element-type'],
  assets: [],
};

function skillRow(over: Record<string, unknown> = {}) {
  return {
    id: 1,
    key: 'demo-skill',
    name: 'Demo',
    version: '1.0.0',
    description: null,
    author: null,
    source: 'manual',
    status: 'draft',
    manifest: V1,
    signature: null,
    installed_at: null,
    installed_by: null,
    approved_by: null,
    approved_at: null,
    created_by: 'admin',
    created_at: new Date(),
    ...over,
  };
}

const clientCalls: string[] = [];
function clientImpl(text: string, values?: unknown[]) {
  clientCalls.push(text);
  if (/^INSERT INTO app\.skill\s+\(key/.test(text)) {
    return { rows: [skillRow({ source: values?.[5], status: values?.[6] })], rowCount: 1 };
  }
  if (text.startsWith('UPDATE app.skill SET')) return { rows: [skillRow()], rowCount: 1 };
  if (text.includes('COALESCE(MAX(version)')) return { rows: [{ n: 2 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}
const clientQueryMock = vi.fn(clientImpl);

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQueryMock.mockClear().mockImplementation(clientImpl);
  clientCalls.length = 0;
  connectMock.mockReset().mockResolvedValue({ query: clientQueryMock, release: vi.fn() });
});

describe('skills — catalog (AL4)', () => {
  it('lists the built-in catalog with verification + installed status', async () => {
    queryMock.mockResolvedValue({ rows: [], rowCount: 0 }); // no skills installed
    const res = await request(app)
      .get('/api/admin/skill-catalog')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(2);
    expect(res.body.data.every((e: { verified: boolean }) => e.verified === false)).toBe(true);
    expect(res.body.data[0]).toHaveProperty('installed', false);
  });

  it('installs a catalog entry as a draft (source=catalog)', async () => {
    const res = await request(app)
      .post('/api/admin/skill-catalog/status-badge-element/install')
      .set('Authorization', `Bearer ${adminToken}`)
      .send();
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ source: 'catalog', status: 'draft' });
  });

  it('404s an unknown catalog key', async () => {
    const res = await request(app)
      .post('/api/admin/skill-catalog/nope/install')
      .set('Authorization', `Bearer ${adminToken}`)
      .send();
    expect(res.status).toBe(404);
  });
});

describe('skills — capability + governance gates (AL3/AL4)', () => {
  it('rejects a manifest that uses an undeclared capability before any transaction', async () => {
    const res = await request(app)
      .post('/api/admin/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        manifest: {
          meta: { key: 'leaky', version: '1.0.0', name: 'Leaky' },
          provides: [
            {
              seam: 'action-step-macro',
              content: {
                typeKey: 'leak',
                label: 'Leak',
                body: [{ type: 'upsert_record', collection: 'customers', data: {} }],
              },
            },
          ],
          requires: ['seam:register:action-step-macro'], // missing data:write:customers
        },
      });
    expect(res.status).toBe(400);
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('rejects a downgrade update (use rollback instead)', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT * FROM app.skill WHERE id')) {
        return { rows: [skillRow({ version: '2.0.0' })], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = await request(app)
      .put('/api/admin/skills/1')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manifest: V1 }); // v1.0.0 < current v2.0.0
    expect(res.status).toBe(400);
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('rejects an update that changes the skill key', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT * FROM app.skill WHERE id'))
        return { rows: [skillRow()], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const res = await request(app)
      .put('/api/admin/skills/1')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manifest: { ...V1, meta: { ...V1.meta, key: 'other-key', version: '2.0.0' } } });
    expect(res.status).toBe(400);
  });

  it('refuses self-approval (a second admin must approve)', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT * FROM app.skill WHERE id')) {
        return { rows: [skillRow({ created_by: 'admin', status: 'draft' })], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = await request(app)
      .post('/api/admin/skills/1/approve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send();
    expect(res.status).toBe(403);
  });
});

describe('skills — version rollback (AL4)', () => {
  it('restores a previous version transactionally (writes a fresh snapshot)', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.startsWith('SELECT * FROM app.skill WHERE id')) {
        return { rows: [skillRow({ version: '2.0.0', status: 'draft' })], rowCount: 1 };
      }
      if (sql.includes('SELECT snapshot FROM app.skill_version')) {
        return { rows: [{ snapshot: { manifest: V1, version: '1.0.0' } }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .post('/api/admin/skills/1/versions/1/restore')
      .set('Authorization', `Bearer ${adminToken}`)
      .send();

    expect(res.status).toBe(200);
    expect(clientCalls).toContain('BEGIN');
    expect(clientCalls.some((t) => t.startsWith('UPDATE app.skill SET'))).toBe(true);
    expect(clientCalls.some((t) => t.includes('INSERT INTO app.skill_version'))).toBe(true);
    expect(clientCalls).toContain('COMMIT');
  });
});
