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
const userToken = signToken({
  userId: 2,
  username: 'user',
  displayName: 'user',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: false,
  isSuperAdmin: false,
});

const clientCalls: Array<{ text: string; values?: unknown[] }> = [];
async function baseClientImpl(
  text: string,
  values?: unknown[]
): Promise<{ rows: Record<string, unknown>[]; rowCount: number }> {
  clientCalls.push({ text, ...(values ? { values } : {}) });
  if (text.startsWith('INSERT INTO app.element_type_manifest')) {
    return {
      rows: [
        {
          id: 7,
          type_key: values?.[0],
          base_type: values?.[1],
          label: values?.[2],
          category: values?.[3],
          description: values?.[4],
          default_config: JSON.parse(values?.[5] as string),
          is_active: true,
          created_at: new Date(),
        },
      ],
      rowCount: 1,
    };
  }
  return { rows: [], rowCount: 0 };
}
const clientQueryMock = vi.fn(baseClientImpl);

/** pool.query routing: core scopes + empty manifest list for the baseType validation. */
function primeCoreScopes(coreTypes: string[], manifestKeys: string[] = []) {
  queryMock.mockImplementation(async (text: string) => {
    if (text.includes('DISTINCT scope')) {
      return {
        rows: coreTypes.map((t) => ({ scope: `element.${t}` })),
        rowCount: coreTypes.length,
      };
    }
    if (text.includes('SELECT type_key FROM app.element_type_manifest')) {
      return { rows: manifestKeys.map((k) => ({ type_key: k })), rowCount: manifestKeys.length };
    }
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQueryMock.mockClear().mockImplementation(baseClientImpl);
  clientCalls.length = 0;
  connectMock.mockResolvedValue({ query: clientQueryMock, release: vi.fn() });
});

const VALID_BODY = {
  typeKey: 'status-badge',
  baseType: 'kpi',
  label: 'Status-Badge',
  category: 'visualization',
  defaultConfig: { label: 'Status', valueColumn: 'status' },
  fields: [{ fieldKey: 'label', definition: { label: 'Beschriftung', type: 'text' } }],
};

describe('runtime element types (G7)', () => {
  it('creates manifest + config_schema rows in one transaction (audit-logged)', async () => {
    primeCoreScopes(['kpi', 'text']);

    const res = await request(app)
      .post('/api/admin/element-types')
      .set('Authorization', `Bearer ${adminToken}`)
      .send(VALID_BODY);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ typeKey: 'status-badge', baseType: 'kpi' });

    const texts = clientCalls.map((c) => c.text);
    expect(texts.indexOf('BEGIN')).toBeLessThan(
      texts.findIndex((t) => t.includes('element_type_manifest'))
    );
    const schemaInsert = clientCalls.find((c) => c.text.includes('INSERT INTO app.config_schema'));
    expect(schemaInsert!.values![0]).toBe('element.status-badge');
    expect(texts).toContain('COMMIT');
  });

  it('rejects a baseType that is not a registered core type (no derivation chains)', async () => {
    // 'fancy' is itself manifest-derived → not a valid baseType
    primeCoreScopes(['kpi', 'fancy'], ['fancy']);

    const res = await request(app)
      .post('/api/admin/element-types')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...VALID_BODY, baseType: 'fancy' });

    expect(res.status).toBe(400);
    expect(clientCalls).toHaveLength(0); // never got as far as the transaction
  });

  it('rejects a typeKey that collides with a core type', async () => {
    primeCoreScopes(['kpi', 'text']);
    const res = await request(app)
      .post('/api/admin/element-types')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...VALID_BODY, typeKey: 'text' });
    expect(res.status).toBe(409);
  });

  it('validates the manifest shape (kebab-case typeKey, no code slot anywhere)', async () => {
    const res = await request(app)
      .post('/api/admin/element-types')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ...VALID_BODY, typeKey: 'Bad Key!' });
    expect(res.status).toBe(400);
  });

  it('delete removes the manifest and its config_schema rows transactionally', async () => {
    clientQueryMock.mockImplementation(async (text: string, values?: unknown[]) => {
      clientCalls.push({ text, ...(values ? { values } : {}) });
      if (text.startsWith('DELETE FROM app.element_type_manifest')) {
        return { rows: [{ type_key: 'status-badge' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .delete('/api/admin/element-types/7')
      .set('Authorization', `Bearer ${adminToken}`)
      .send();

    expect(res.status).toBe(200);
    const schemaDelete = clientCalls.find((c) => c.text.includes('DELETE FROM app.config_schema'));
    expect(schemaDelete!.values).toEqual(['element.status-badge']);
    expect(clientCalls.map((c) => c.text)).toContain('COMMIT');
  });

  it('serves active manifests to any authenticated user at /api/apps/element-types', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          type_key: 'status-badge',
          base_type: 'kpi',
          label: 'Status-Badge',
          category: 'visualization',
          description: null,
          default_config: { label: 'Status' },
        },
      ],
      rowCount: 1,
    });

    const res = await request(app)
      .get('/api/apps/element-types')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        typeKey: 'status-badge',
        baseType: 'kpi',
        label: 'Status-Badge',
        category: 'visualization',
        defaultConfig: { label: 'Status' },
      },
    ]);
  });

  it('admin CRUD is admin-only', async () => {
    const res = await request(app)
      .post('/api/admin/element-types')
      .set('Authorization', `Bearer ${userToken}`)
      .send(VALID_BODY);
    expect(res.status).toBe(403);
  });
});
