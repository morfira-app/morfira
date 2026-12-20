import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
const clientQueryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: queryMock,
    on: vi.fn(),
    connect: vi.fn().mockResolvedValue({ query: clientQueryMock, release: vi.fn() }),
  },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

/**
 * The page save's response must carry the **complete** saved state.
 *
 * The editor cannot know its element IDs itself: the save deletes the elements and creates them
 * anew, so the database assigns the IDs. What the response does not report back, the editor keeps
 * with its virtual IDs from before the save — and the next time it sends references that point to
 * nothing. That is exactly what happened to the device layouts (tablet/mobile), which were missing from the response.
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

const layout = (elementIds: number[]) => ({
  version: 3,
  gridCols: 12,
  rowHeight: 60,
  gap: 8,
  items: elementIds.map((elementId, i) => ({ elementId, x: 0, y: i * 6, w: 6, h: 6 })),
});

describe('PUT /api/admin/pages/:pageId — Antwortform', () => {
  beforeEach(() => {
    queryMock.mockReset();
    clientQueryMock.mockReset();

    // The transaction in sequence: BEGIN, SELECT FOR UPDATE, UPDATE meta, DELETE, INSERT per
    // element, layout upserts, version number, snapshot, COMMIT.
    clientQueryMock.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT app_id, updated_at')) {
        return Promise.resolve({ rows: [{ app_id: 7, updated_at: new Date('2026-08-16T17:00:00Z') }] });
      }
      if (s.includes('UPDATE app.application_page SET meta')) {
        return Promise.resolve({ rows: [{ updated_at: new Date('2026-08-16T17:05:00Z') }] });
      }
      if (s.includes('INSERT INTO app.application_page_element')) {
        return Promise.resolve({ rows: [{ id: 8000 }] });
      }
      if (s.includes('COALESCE(MAX(version)')) return Promise.resolve({ rows: [{ next: 1 }] });
      return Promise.resolve({ rows: [], rowCount: 0 });
    });

    // The follow-up (saved elements) runs through the pool, not the transaction client.
    queryMock.mockResolvedValue({
      rows: [
        {
          id: 8000,
          app_id: 7,
          page_id: 42,
          element_type: 'table',
          ref_name: 'table_1',
          config: {},
          data_source: null,
          sort_order: 0,
          is_active: true,
        },
      ],
    });
  });

  it('meldet die Geräte-Layouts mit den echten Element-IDs zurück', async () => {
    const res = await request(createApp())
      .put('/api/admin/pages/42')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        meta: { title: 'Neu', pageType: 'standard' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'table_1',
            config: {},
            data_source: null,
            sort_order: 0,
          },
        ],
        // The client addresses the new element by its index (0) — it does not know the DB id.
        layout: layout([0]),
        breakpointLayouts: { tablet: layout([0]), mobile: layout([0]) },
        baseUpdatedAt: '2026-08-16T17:00:00.000Z',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.layout.items[0].elementId).toBe(8000);
    expect(
      res.body.data.breakpointLayouts?.tablet?.items[0]?.elementId,
      'ohne tablet in der Antwort behält der Editor die virtuelle ID'
    ).toBe(8000);
    expect(res.body.data.breakpointLayouts?.mobile?.items[0]?.elementId).toBe(8000);
    expect(res.body.data.updated_at).toBeTruthy();
  });

  it('lässt breakpointLayouts leer, wenn der Client keine geschickt hat', async () => {
    const res = await request(createApp())
      .put('/api/admin/pages/42')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        meta: { title: 'Neu', pageType: 'standard' },
        elements: [
          {
            element_type: 'table',
            ref_name: 'table_1',
            config: {},
            data_source: null,
            sort_order: 0,
          },
        ],
        layout: layout([0]),
      });

    expect(res.status).toBe(200);
    expect(res.body.data.breakpointLayouts).toEqual({});
  });
});
