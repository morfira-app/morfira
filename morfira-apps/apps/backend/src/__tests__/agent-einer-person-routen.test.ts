import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * A person's agent — self-service (ADR 0423, E17/E18). A person creates their access
 * themselves, but only if the operator allows it; the lifetime is capped; they see and
 * revoke only their own; on a shared device not at all. The switch belongs to the admin.
 */

let schalter: string | null = 'true';
const inserts: unknown[][] = [];
const revokes: unknown[][] = [];
const settings: unknown[][] = [];

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('FROM app.instance_setting')) {
    return { rows: schalter === null ? [] : [{ value: schalter }] };
  }
  if (s.includes('INSERT INTO app.instance_setting')) {
    settings.push(params ?? []);
    return { rows: [] };
  }
  if (s.includes('INSERT INTO app.mcp_client')) {
    inserts.push(params ?? []);
    return {
      rows: [
        {
          id: 31,
          name: params?.[0],
          scopes: [],
          app_ids: JSON.parse(String(params?.[2])),
          fachrolle: null,
          verantwortlich: params?.[4],
          besitzer: params?.[4],
          is_active: true,
          expires_at: new Date(Date.now() + Number(params?.[3]) * 86_400_000),
          last_used_at: null,
          created_at: new Date(),
          revoked_at: null,
        },
      ],
    };
  }
  if (s.includes('UPDATE app.mcp_client') && s.includes('besitzer = $2')) {
    revokes.push(params ?? []);
    // Only the own access 31 of the person “erika” can be revoked.
    return { rows: [], rowCount: params?.[0] === 31 && params?.[1] === 'erika' ? 1 : 0 };
  }
  if (s.includes('WHERE besitzer = $1')) return { rows: [] };
  return { rows: [], rowCount: 0 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const token = (extra: Record<string, unknown> = {}) =>
  `Bearer ${signToken({
    userId: 7,
    username: 'erika',
    displayName: 'Erika',
    domain: 'morfira',
    roles: ['user'],
    isAdmin: false,
    isSuperAdmin: false,
    ...extra,
  })}`;

beforeEach(() => {
  schalter = 'true';
  inserts.length = 0;
  revokes.length = 0;
  settings.length = 0;
  queryMock.mockClear();
});

describe('Selbstbedienung: Zugang für den eigenen Agenten', () => {
  it('legt einen Zugang an, der der Person gehört, und zeigt das Token einmal', async () => {
    const res = await request(createApp())
      .post('/api/auth/agent-access')
      .set('Authorization', token())
      .send({ name: 'Mein Copilot', tage: 30 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ besitzer: 'erika', verantwortlich: 'erika' });
    expect(typeof res.body.data.token).toBe('string');
    // Owner and responsible person are the signed-in person — never a value from the body.
    expect(inserts[0]?.[4]).toBe('erika');
    expect(inserts[0]?.[3]).toBe(30);
  });

  it('nimmt den Besitzer nie aus dem Körper', async () => {
    await request(createApp())
      .post('/api/auth/agent-access')
      .set('Authorization', token())
      .send({ name: 'x', tage: 5, besitzer: 'chef', verantwortlich: 'chef' });
    expect(inserts[0]?.[4]).toBe('erika');
  });

  it('weist mehr als 90 Tage und eine fehlende Laufzeit ab (E18)', async () => {
    const app = createApp();
    const lang = await request(app)
      .post('/api/auth/agent-access')
      .set('Authorization', token())
      .send({ name: 'x', tage: 91 });
    expect(lang.status).toBe(400);
    const ohne = await request(app)
      .post('/api/auth/agent-access')
      .set('Authorization', token())
      .send({ name: 'x' });
    expect(ohne.status).toBe(400);
    expect(inserts).toHaveLength(0);
  });

  it('legt nichts an, solange der Betreiber es nicht erlaubt (E17)', async () => {
    schalter = null;
    const res = await request(createApp())
      .post('/api/auth/agent-access')
      .set('Authorization', token())
      .send({ name: 'x', tage: 5 });
    expect(res.status).toBe(403);
    expect(inserts).toHaveLength(0);
    const liste = await request(createApp())
      .get('/api/auth/agent-access')
      .set('Authorization', token());
    expect(liste.body.data).toEqual({ erlaubt: false, bauen: false, zugaenge: [] });
  });

  it('nicht am geteilten Gerät (PIN-Sitzung)', async () => {
    const res = await request(createApp())
      .post('/api/auth/agent-access')
      .set('Authorization', token({ dev: { id: 3, login: 'tablet-halle' } }))
      .send({ name: 'x', tage: 5 });
    expect(res.status).toBe(403);
    expect(inserts).toHaveLength(0);
  });

  it('entzieht nur eigene Zugänge — ein fremder antwortet wie ein nicht vorhandener', async () => {
    const app = createApp();
    const eigen = await request(app)
      .delete('/api/auth/agent-access/31')
      .set('Authorization', token());
    expect(eigen.status).toBe(200);
    const fremd = await request(app)
      .delete('/api/auth/agent-access/31')
      .set('Authorization', token({ username: 'mallory' }));
    expect(fremd.status).toBe(404);
    expect(revokes.map((r) => r[1])).toEqual(['erika', 'mallory']);
  });

  it('ohne Anmeldung nichts', async () => {
    const res = await request(createApp()).get('/api/auth/agent-access');
    expect(res.status).toBe(401);
  });
});

describe('Der Schalter gehört dem Admin', () => {
  it('schaltet persönliche Zugänge ein und aus', async () => {
    const res = await request(createApp())
      .put('/api/admin/mcp-settings')
      .set('Authorization', token({ username: 'admin', isAdmin: true, domain: 'morfira' }))
      .send({ erlaubt: true });
    expect(res.status).toBe(200);
    expect(settings[0]).toEqual(['mcp.persoenliche_zugaenge', 'true', 'admin']);
  });

  it('eine Person ohne Admin-Recht darf ihn nicht umlegen', async () => {
    const res = await request(createApp())
      .put('/api/admin/mcp-settings')
      .set('Authorization', token())
      .send({ erlaubt: true });
    expect(res.status).toBe(403);
    expect(settings).toHaveLength(0);
  });
});
