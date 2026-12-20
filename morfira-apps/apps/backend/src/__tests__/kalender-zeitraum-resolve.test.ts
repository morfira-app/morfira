import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
const readOnlyMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: (...args: unknown[]) => readOnlyMock(...args),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

/**
 * ADR 0307 over the real reload path: `/resolve` takes the period that the calendar reports and
 * applies it to its SQL source — and **only** to its own. The list next to it reads the same table
 * unfiltered.
 */

// Admin: access to the app is not the question here; the source's path is the same for everyone.
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: true,
});

beforeEach(() => {
  queryMock.mockReset();
  readOnlyMock.mockReset();
  readOnlyMock.mockResolvedValue({ rows: [{ id: 'a' }] });
  queryMock.mockImplementation((sql: string) => {
    const s = String(sql);
    if (s.includes('SELECT e.id, e.element_type, e.data_source')) {
      return Promise.resolve({
        rows: [
          {
            id: 88,
            element_type: 'calendar',
            ref_name: 'plan',
            config: { dateColumn: 'datum', endColumn: 'ende', loadVisibleRange: true },
            data_source: { type: 'sql', query: 'SELECT * FROM auftraege' },
          },
          {
            id: 89,
            element_type: 'table',
            ref_name: 'liste',
            config: {},
            data_source: { type: 'sql', query: 'SELECT * FROM auftraege' },
          },
        ],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('POST …/resolve — Kalender mit loadVisibleRange', () => {
  it('filtert die Kalenderquelle nach dem gemeldeten Zeitraum, die Liste nicht', async () => {
    const res = await request(createApp())
      .post('/api/apps/5/pages/9/resolve')
      .set('Authorization', `Bearer ${token}`)
      .send({
        elementIds: [88, 89],
        elements: {
          plan: { value: null, _type: 'calendar', from: '2026-11-02', to: '2026-11-08' },
        },
        params: {},
        flow: {},
      });
    expect(res.status).toBe(200);
    const aufrufe = readOnlyMock.mock.calls.map((c) => [c[0], c[1]]);
    expect(aufrufe).toContainEqual([
      expect.stringMatching(
        /^SELECT \* FROM \(\nSELECT \* FROM auftraege\n\) AS kalender_zeitraum/
      ),
      ['2026-11-15', '2026-10-26'],
    ]);
    expect(aufrufe).toContainEqual(['SELECT * FROM auftraege', []]);
    expect(res.body.truncated).toEqual({});
  });
});
