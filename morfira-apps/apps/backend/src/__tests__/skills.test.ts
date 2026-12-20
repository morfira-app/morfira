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

const MANIFEST = {
  meta: { key: 'demo-skill', version: '1.0.0', name: 'Demo Skill' },
  provides: [
    {
      seam: 'action-step-macro',
      content: {
        typeKey: 'demo_step',
        label: 'Demo Step',
        body: [{ type: 'set_variable', key: 'x', value: '1' }],
      },
    },
  ],
  requires: ['seam:register:action-step-macro'],
};

const isSkillInsert = (t: string) => /^INSERT INTO app\.skill\s+\(key/.test(t);

const clientCalls: Array<{ text: string; values?: unknown[] }> = [];
function baseClientImpl(text: string, values?: unknown[]) {
  clientCalls.push({ text, ...(values ? { values } : {}) });
  if (isSkillInsert(text)) {
    return {
      rows: [
        {
          id: 1,
          key: values?.[0],
          name: values?.[1],
          version: values?.[2],
          description: values?.[3],
          author: values?.[4],
          source: values?.[5],
          status: values?.[6],
          manifest: JSON.parse(values?.[7] as string),
          signature: values?.[8] ?? null,
          installed_at: values?.[9] ?? null,
          installed_by: values?.[10] ?? null,
          created_by: values?.[11],
          created_at: new Date(),
        },
      ],
      rowCount: 1,
    };
  }
  if (text.includes('COALESCE(MAX(version)')) return { rows: [{ n: 1 }], rowCount: 1 };
  return { rows: [], rowCount: 0 };
}
const clientQueryMock = vi.fn(baseClientImpl);

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQueryMock.mockClear().mockImplementation(baseClientImpl);
  clientCalls.length = 0;
  connectMock.mockReset().mockResolvedValue({ query: clientQueryMock, release: vi.fn() });
});

describe('skills (Agentic Low Code, Stufe A)', () => {
  it('creates a draft without applying any artifact', async () => {
    const res = await request(app)
      .post('/api/admin/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manifest: MANIFEST });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ key: 'demo-skill', status: 'draft' });
    const texts = clientCalls.map((c) => c.text);
    expect(texts.some(isSkillInsert)).toBe(true);
    // a draft must NOT touch the runtime manifest tables
    expect(texts.some((t) => t.includes('action_step_type_manifest'))).toBe(false);
  });

  it('die Herkunft setzt der Server: eine Anfrage mit source „agent“ oder „catalog“ wird „manual“ (ADR 0449, M3)', async () => {
    for (const source of ['agent', 'catalog']) {
      clientCalls.length = 0;
      const res = await request(app)
        .post('/api/admin/skills')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ manifest: MANIFEST, source });
      expect(res.status).toBe(201);
      const insert = clientCalls.find((c) => isSkillInsert(c.text));
      expect(insert?.values?.[5]).toBe('manual');
    }
  });

  it('install with activate:true applies the macro transactionally + writes a version snapshot', async () => {
    const res = await request(app)
      .post('/api/admin/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manifest: MANIFEST, activate: true });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('active');
    const texts = clientCalls.map((c) => c.text);
    expect(texts).toContain('BEGIN');
    expect(texts.some((t) => t.includes('INSERT INTO app.action_step_type_manifest'))).toBe(true);
    expect(texts.some((t) => t.includes('INSERT INTO app.skill_version'))).toBe(true);
    expect(texts).toContain('COMMIT');
  });

  it('uninstall removes exactly the created artifact then deletes the skill', async () => {
    queryMock.mockImplementation(async (text: string) => {
      if (text.startsWith('SELECT * FROM app.skill WHERE id')) {
        return {
          rows: [
            {
              id: 1,
              key: 'demo-skill',
              name: 'Demo Skill',
              version: '1.0.0',
              description: null,
              author: null,
              source: 'manual',
              status: 'active',
              manifest: MANIFEST,
              signature: null,
              installed_at: new Date(),
              installed_by: 'admin',
              created_by: 'admin',
              created_at: new Date(),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await request(app)
      .delete('/api/admin/skills/1')
      .set('Authorization', `Bearer ${adminToken}`)
      .send();

    expect(res.status).toBe(200);
    const texts = clientCalls.map((c) => c.text);
    expect(texts.some((t) => t.includes('DELETE FROM app.action_step_type_manifest'))).toBe(true);
    expect(texts.some((t) => t.startsWith('DELETE FROM app.skill WHERE id'))).toBe(true);
    expect(texts).toContain('COMMIT');
  });

  it('rejects a structurally invalid manifest before any transaction', async () => {
    const res = await request(app)
      .post('/api/admin/skills')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ manifest: { ...MANIFEST, meta: { ...MANIFEST.meta, version: 'not-semver' } } });

    expect(res.status).toBe(400);
    expect(connectMock).not.toHaveBeenCalled();
  });

  it('skill admin API is admin-only', async () => {
    const res = await request(app)
      .post('/api/admin/skills')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ manifest: MANIFEST });
    expect(res.status).toBe(403);
  });
});
