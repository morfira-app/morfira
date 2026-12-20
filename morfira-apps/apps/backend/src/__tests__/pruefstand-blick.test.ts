import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * `POST /api/admin/pruefstand/blick` (ADR 0500, follow-up G4c): the test bench warms up the element view before the
 * first run — as the requesting admin, without a model, without an audit entry (read only).
 */

const blickMock = vi.fn();
vi.mock('../services/ai/tools-blick.js', async (orig) => ({
  ...((await orig()) as object),
  blickAufSeite: (...a: unknown[]) => blickMock(...a),
}));
const poolQuery = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => poolQuery(...a), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const sitzung = {
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  // The permission level comes from today's groups (ADR 0171), not from the flag in the token.
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
};
const admin = signToken(sitzung);
const kein = signToken({ ...sitzung, userId: 2, username: 'eva', roles: ['user'], isAdmin: false });

beforeEach(() => {
  blickMock.mockReset();
  poolQuery.mockClear();
});

describe('Prüfstand: Blick anwärmen', () => {
  it('sieht die Seite als der anfragende Admin an, nur am Desktop, und schreibt kein Audit', async () => {
    blickMock.mockResolvedValue({
      pfad: '/pruefstand-x/auftraege',
      teile: [{ ansicht: 'desktop', ergebnis: {}, befunde: [{ art: 'leerflaeche' }] }],
    });
    const res = await request(app)
      .post('/api/admin/pruefstand/blick')
      .set('Authorization', `Bearer ${admin}`)
      .send({ appId: 12, page: 'auftraege' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ available: true, findings: 1 });
    expect(typeof res.body.data.ms).toBe('number');
    expect(blickMock).toHaveBeenCalledWith(
      12,
      'auftraege',
      expect.objectContaining({ userId: 1, username: 'admin', isAdmin: true }),
      ['desktop']
    );
    expect(poolQuery.mock.calls.some((c) => /audit_log/.test(String(c[0])))).toBe(false);
  });

  it('ohne Dienst: available false', async () => {
    blickMock.mockResolvedValue(null);
    const res = await request(app)
      .post('/api/admin/pruefstand/blick')
      .set('Authorization', `Bearer ${admin}`)
      .send({ appId: 12, page: 'auftraege' });
    expect(res.body.data).toEqual({ available: false });
  });

  it('nur für Admins, nur mit gültigem Körper', async () => {
    const fremd = await request(app)
      .post('/api/admin/pruefstand/blick')
      .set('Authorization', `Bearer ${kein}`)
      .send({ appId: 12, page: 'auftraege' });
    expect(fremd.status).toBe(403);
    const falsch = await request(app)
      .post('/api/admin/pruefstand/blick')
      .set('Authorization', `Bearer ${admin}`)
      .send({ appId: 12, page: 'auftraege', foto: true });
    expect(falsch.status).toBe(400);
    expect(blickMock).not.toHaveBeenCalled();
  });
});
