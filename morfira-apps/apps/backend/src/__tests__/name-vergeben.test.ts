import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn(), connect: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

/**
 * “Name already taken” is not a save conflict (existing-data finding B2, addendum from the review).
 *
 * Both answer 409 `CONFLICT`. After the first correction, the interface showed, in front of “An action
 * named … already exists”, the sentence “Der Stand wurde zwischenzeitlich von jemand anderem geändert.”
 * (“The state was changed by someone else in the meantime.”) The server now says which 409 it is: `reason: 'taken'` together with the name (`nameVergeben`),
 * `reason: 'stale'` for the save conflict (`assertNotStale`).
 */

const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: true,
});

describe('409 „Name vergeben“ trägt reason und Namen', () => {
  beforeEach(() => {
    queryMock.mockReset();
    queryMock.mockImplementation((sql: string) =>
      String(sql).includes('INSERT INTO app.')
        ? Promise.reject(Object.assign(new Error('duplicate key'), { code: '23505' }))
        : Promise.resolve({ rows: [], rowCount: 0 })
    );
  });

  it('neue Aktion mit vergebenem Namen', async () => {
    const res = await request(createApp())
      .post('/api/admin/apps/7/actions')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: 'ok_sub', config: { nodes: [], edges: [] } });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'CONFLICT',
      details: { reason: 'taken', name: 'ok_sub' },
    });
  });

  it('neuer Workflow mit vergebenem Namen', async () => {
    const res = await request(createApp())
      .post('/api/admin/workflows')
      .set('Authorization', `Bearer ${admin}`)
      .send({ name: 'Rechnung', triggerType: 'manual', config: { nodes: [], edges: [] } });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ details: { reason: 'taken', name: 'Rechnung' } });
  });
});
