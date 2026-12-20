import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

/**
 * Guard for ADR 0455 (N3): `GET /api/admin/operations/setup` passes the **asker** on to the
 * setup status. Only the request knows whether someone is admin — also via a group from
 * OIDC/LDAP, which the server stores nowhere. Without this handover, the one admin who gave
 * themselves a role on Knowledge counted as a person, and the hint “Wissen freigeben” (share Knowledge) disappeared.
 */

const getSetupStatus = vi.fn();
vi.mock('../services/setup-status.js', async (original) => ({
  ...(await original<typeof import('../services/setup-status.js')>()),
  getSetupStatus: (...a: unknown[]) => getSetupStatus(...a),
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

describe('Inbetriebnahme-Status kennt den Fragenden (ADR 0455)', () => {
  it('übergibt Name und Admin-Eigenschaft aus dem Token', async () => {
    getSetupStatus.mockResolvedValue({ steps: [], openCount: 0, complete: true });
    const token = signToken({
      userId: 7,
      username: 'chefin',
      displayName: 'Chefin',
      domain: 'morfira',
      roles: [],
      isAdmin: true,
      isSuperAdmin: false,
    });
    const res = await request(createApp())
      .get('/api/admin/operations/setup')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(getSetupStatus).toHaveBeenCalledWith({ username: 'chefin', isAdmin: true });
  });
});
