import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { audit, auditWriteFailures, resetAuditWriteFailures } =
  await import('../services/audit-service.js');

// GUARD for the silent half of S-14.
//
// An audit write error must not topple the operation — that stays. But it ended up only on
// the console, where nobody sees it: an audit log that has recorded nothing for weeks
// looked like a quiet system. The counter turns this into a metric for the operations panel.

describe('Audit-Schreibfehler', () => {
  beforeEach(() => {
    queryMock.mockReset();
    resetAuditWriteFailures();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('kippt die Operation nicht, zählt den Fehler aber', async () => {
    queryMock.mockRejectedValue(new Error('DB weg'));
    await expect(
      audit({ username: 'admin', action: 'create', objectType: 'application' })
    ).resolves.toBeUndefined();
    expect(auditWriteFailures()).toBe(1);
  });

  it('zählt nur echte Fehler', async () => {
    queryMock.mockResolvedValue({ rows: [] });
    await audit({ username: 'admin', action: 'create', objectType: 'application' });
    expect(auditWriteFailures()).toBe(0);
  });
});
