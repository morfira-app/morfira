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
const { kindMapper } = await import('../routes/admin/pages.js');

/**
 * ADR 0362 — an element that is newly created in the editor and immediately placed into a tab has
 * a negative identifier there (`nextTempId`). The children bridge from ADR 0133 only knew identifiers
 * from the database: `-3` did not find it, `remapElementChildren` dropped it, and the new field
 * ended up on the page after saving without a tab and without a layout entry — invisible.
 *
 * The editor sends the identifier along per element; the position in the body leads to the new one.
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

describe('neue Kinder überleben das Speichern', () => {
  let naechsteId: number;
  beforeEach(() => {
    queryMock.mockReset();
    clientQueryMock.mockReset();
    naechsteId = 9000;
    clientQueryMock.mockImplementation((sql: string) => {
      const s = String(sql);
      if (s.includes('SELECT app_id, updated_at')) {
        return Promise.resolve({
          rows: [{ app_id: 7, updated_at: new Date('2026-10-30T10:00:00Z') }],
        });
      }
      if (s.includes('SELECT id, ref_name FROM app.application_page_element')) {
        // The old state: tab 100, table 101 (with ref), text 102 without a ref name.
        return Promise.resolve({
          rows: [
            { id: 100, ref_name: 'tabs_6' },
            { id: 101, ref_name: 'liste' },
            { id: 102, ref_name: null },
          ],
        });
      }
      if (s.includes('UPDATE app.application_page SET meta')) {
        return Promise.resolve({ rows: [{ updated_at: new Date('2026-10-30T10:05:00Z') }] });
      }
      if (s.includes('INSERT INTO app.application_page_element')) {
        return Promise.resolve({ rows: [{ id: naechsteId++ }] });
      }
      if (s.includes('COALESCE(MAX(version)')) return Promise.resolve({ rows: [{ next: 1 }] });
      return Promise.resolve({ rows: [], rowCount: 0 });
    });
    queryMock.mockResolvedValue({ rows: [] });
  });

  it('trägt die neuen Kennungen in tabs[].children ein — auch für -3 und ein Kind ohne Ref', async () => {
    const res = await request(createApp())
      .put('/api/admin/pages/42')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        meta: { title: 'Bücher', pageType: 'standard' },
        elements: [
          {
            id: 100,
            element_type: 'tabs',
            ref_name: 'tabs_6',
            config: {
              tabs: [
                { label: 'Liste', children: [101] },
                { label: 'Neues Buch', children: [-3, 102] },
              ],
            },
            data_source: null,
            sort_order: 0,
          },
          {
            id: 101,
            element_type: 'table',
            ref_name: 'liste',
            config: {},
            data_source: null,
            sort_order: 1,
          },
          {
            id: 102,
            element_type: 'text',
            ref_name: null,
            config: {},
            data_source: null,
            sort_order: 2,
          },
          {
            id: -3,
            element_type: 'input',
            ref_name: 'input_3',
            config: {},
            data_source: null,
            sort_order: 3,
          },
        ],
        layout: {
          version: 3,
          gridCols: 12,
          rowHeight: 60,
          gap: 8,
          items: [{ elementId: 0, x: 0, y: 0, w: 12, h: 8 }],
        },
        baseUpdatedAt: '2026-10-30T10:00:00.000Z',
      });

    expect(res.status).toBe(200);
    const update = clientQueryMock.mock.calls.find(
      ([sql, params]) =>
        String(sql).startsWith('UPDATE app.application_page_element SET config') &&
        (params as unknown[])[1] === 9000
    );
    expect(update, 'der Reiter bekommt seine Kinder nachgezogen').toBeTruthy();
    const config = JSON.parse((update![1] as string[])[0]!) as {
      tabs: Array<{ children: number[] }>;
    };
    expect(config.tabs.map((t) => t.children)).toEqual([[9001], [9003, 9002]]);
  });

  it('ohne mitgeschickte Kennung bleibt der Ref-Name die Brücke (ADR 0133)', () => {
    const map = kindMapper(new Map([[8328, 'sammlung']]), new Map([['sammlung', 8338]]));
    expect(map(8328)).toBe(8338);
    expect(map(-3)).toBeUndefined();
  });

  it('die mitgeschickte Kennung geht dem Ref-Namen vor', () => {
    const map = kindMapper(
      new Map([[5, 'a']]),
      new Map([['a', 50]]),
      new Map([
        [5, 51],
        [-3, 52],
      ])
    );
    expect(map(5)).toBe(51);
    expect(map(-3)).toBe(52);
  });
});
