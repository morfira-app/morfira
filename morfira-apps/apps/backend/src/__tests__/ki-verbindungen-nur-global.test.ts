import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0469: **Only the instance creates AI connections.** The
 * app path answers 400 with the place where it works, and writes nothing — the database holds the
 * same bolt (`llm_connection_nur_global`, mig. 275, checked in
 * `ki-verbindungen-nur-global-pg.test.ts`). The instance path continues to create.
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
const KOERPER = {
  name: 'Eigene',
  slug: 'eigene',
  provider: 'anthropic',
  config: { defaultModel: 'claude-haiku-5-5' },
};
const inserts = () =>
  poolQuery.mock.calls.filter((c) => /INSERT INTO app\.llm_connection/.test(String(c[0])));

beforeEach(() => {
  poolQuery.mockReset();
  poolQuery.mockImplementation((sql: string) =>
    /INSERT INTO app\.llm_connection/.test(sql)
      ? Promise.resolve({ rows: [{ id: 3, ...KOERPER, secret_ref: null, is_active: true }] })
      : Promise.resolve({ rows: [], rowCount: 0 })
  );
});

describe('KI-Verbindungen nur in der Instanz (ADR 0469)', () => {
  it('der App-Pfad lehnt ab, nennt den Ort und schreibt nichts', async () => {
    const res = await request(app)
      .post('/api/admin/apps/5/llm-connections')
      .set('Authorization', `Bearer ${token}`)
      .send(KOERPER);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('AI & Knowledge › AI models › Connections');
    expect(inserts()).toHaveLength(0);
  });

  it('der Instanz-Pfad legt an — ohne App', async () => {
    const res = await request(app)
      .post('/api/admin/global/llm-connections')
      .set('Authorization', `Bearer ${token}`)
      .send(KOERPER);
    expect(res.status).toBe(201);
    expect(inserts()).toHaveLength(1);
    expect((inserts()[0]![1] as unknown[])[0]).toBeNull();
  });
});
