import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

/**
 * DELETE /api/admin/pages/:pageId **really** deletes.
 *
 * Before, the route set `is_active = false` — a soft delete under an HTTP DELETE. The
 * interface promised “Löschen” (delete), the page stayed in the list with an “(inaktiv)” (inactive) marker,
 * and the query text said “deaktivieren?” (deactivate?): three statements for one button. Deactivating is a
 * separate operation and runs via PATCH …/meta { isActive: false }.
 *
 * The database does the cascade (migration 039) — the test records that the route triggers it,
 * instead of writing past the record, and that the deletion is logged.
 */

const adminToken = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: true,
});

/** All SQL texts the route issued — normalized to one line. */
function statements(): string[] {
  return queryMock.mock.calls.map((c) => String(c[0]).replace(/\s+/g, ' ').trim());
}

describe('DELETE /api/admin/pages/:pageId', () => {
  beforeEach(() => queryMock.mockReset());

  it('entfernt die Zeile, statt sie nur zu deaktivieren', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ app_id: 7, slug: 'kunden', meta: { title: 'Kunden' } }] }) // SELECT
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // audit
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }); // DELETE

    const res = await request(createApp())
      .delete('/api/admin/pages/42')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: 42 });

    const sql = statements();
    expect(sql.some((s) => s.startsWith('DELETE FROM app.application_page WHERE id ='))).toBe(true);
    expect(sql.some((s) => /UPDATE app\.application_page SET is_active/.test(s))).toBe(false);
  });

  it('protokolliert den Löschvorgang, solange die Seite noch existiert', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ app_id: 7, slug: 'kunden', meta: { title: 'Kunden' } }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    await request(createApp())
      .delete('/api/admin/pages/42')
      .set('Authorization', `Bearer ${adminToken}`);

    const auditCall = queryMock.mock.calls.find((c) => String(c[0]).includes('app.audit_log'));
    expect(auditCall, 'kein Audit-Eintrag geschrieben').toBeDefined();
    const values = auditCall![1] as unknown[];
    expect(values[0]).toBe(7); // app_id — the FK is still valid before the DELETE
    expect(values[2]).toBe('delete');
    expect(values[3]).toBe('application_page');
    expect(values[4]).toBe('kunden');

    // Order: log first, then delete.
    const sql = statements();
    expect(sql.findIndex((s) => s.includes('app.audit_log'))).toBeLessThan(
      sql.findIndex((s) => s.startsWith('DELETE FROM app.application_page'))
    );
  });

  it('meldet 404 für eine Seite, die es nicht gibt — ohne zu löschen', async () => {
    queryMock.mockResolvedValueOnce({ rows: [] });

    const res = await request(createApp())
      .delete('/api/admin/pages/999')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(404);
    expect(statements().some((s) => s.startsWith('DELETE FROM'))).toBe(false);
  });

  it('bleibt Administratoren vorbehalten', async () => {
    const userToken = signToken({
      userId: 2,
      username: 'bob',
      displayName: 'Bob',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    });

    const res = await request(createApp())
      .delete('/api/admin/pages/42')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(403);
    expect(queryMock).not.toHaveBeenCalled();
  });
});
