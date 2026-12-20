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
 * The deferred reload after the first paint sends the element values empty (ADR 0097) — the
 * server fills missing ones with the defaults of the input elements (ADR 0161). Exactly through this
 * path an `api` source loads, like the chart of the Core console overview.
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

beforeEach(() => {
  queryMock.mockReset();
  readOnlyMock.mockReset();
  readOnlyMock.mockResolvedValue({ rows: [{ n: 1 }] });
  queryMock.mockImplementation((sql: string, values: unknown[] = []) => {
    const s = String(sql);
    if (s.includes('SELECT e.id, e.element_type, e.ref_name, e.config')) {
      // The defaults are read via **this** app (audit S-04) — since ADR 0336 all elements
      // of the page, narrowed down afterwards (a hidden element fills nothing in).
      expect(values[0]).toBe(9); // Seite
      expect(values[1]).toBe(5); // App
      expect(s).toContain('p.app_id = $2');
      return Promise.resolve({
        rows: [
          { id: 1, element_type: 'dropdown', ref_name: 'window', config: { defaultValue: '24h' } },
          { id: 2, element_type: 'input', ref_name: 'tr_id', config: {} },
        ],
      });
    }
    if (s.includes('SELECT e.id, e.element_type, e.data_source')) {
      return Promise.resolve({
        rows: [
          {
            id: 77,
            element_type: 'chart',
            ref_name: 'traffic',
            config: {},
            data_source: {
              type: 'sql',
              query: 'SELECT n FROM t WHERE w = ${page.elements.window.value}',
            },
          },
        ],
      });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
});

describe('POST /api/apps/:appId/pages/:pageId/resolve — Vorgaben beim Nachladen', () => {
  it('leere Element-Werte: die Quelle rechnet mit der Vorgabe', async () => {
    const res = await request(createApp())
      .post('/api/apps/5/pages/9/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ elementIds: [77], elements: {}, params: {}, flow: {} });
    expect(res.status).toBe(200);
    expect(readOnlyMock).toHaveBeenCalledWith(
      'SELECT n FROM t WHERE w = $1',
      ['24h'],
      undefined,
      expect.anything()
    );
  });

  it('ein vom Browser geschickter Wert gewinnt', async () => {
    const res = await request(createApp())
      .post('/api/apps/5/pages/9/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ elementIds: [77], elements: { window: { value: '7d', _type: 'select' } } });
    expect(res.status).toBe(200);
    expect(readOnlyMock).toHaveBeenCalledWith(
      'SELECT n FROM t WHERE w = $1',
      ['7d'],
      undefined,
      expect.anything()
    );
  });
});
