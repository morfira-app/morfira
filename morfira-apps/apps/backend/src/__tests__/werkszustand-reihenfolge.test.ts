import { describe, expect, it, vi } from 'vitest';

/**
 * Guard for ADR 0455 (N1): if the factory state resets a page whose elements carry no `sort_order`
 * in the bundle, the position in the array counts — as with the bundle import. With the old default
 * 0 all elements tied, and the order depended on the database.
 */


const poolQuery = vi.fn();
const clientQuery = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: poolQuery,
    connect: async () => ({ query: clientQuery, release: () => undefined }),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { resetPagesToFactory } = await import('../services/factory-state.js');

describe('Werkszustand: Element-Reihenfolge ohne sort_order (ADR 0455)', () => {
  it('nimmt die Stelle im Array, ein gesetztes sort_order bleibt', async () => {
    poolQuery.mockResolvedValue({
      rows: [
        {
          id: 1,
          version: 3,
          created_at: '2026-11-15T00:00:00Z',
          snapshot: {
            pages: [
              {
                slug: 'betrieb',
                meta: {},
                elements: [
                  { element_type: 'markdown', ref_name: 'a', config: {} },
                  { element_type: 'table', ref_name: 'b', config: {} },
                  { element_type: 'markdown', ref_name: 'c', config: {}, sort_order: 7 },
                  { element_type: 'button', ref_name: 'd', config: {} },
                ],
                layouts: {},
              },
            ],
          },
        },
      ],
    });
    let naechsteId = 100;
    clientQuery.mockImplementation(async (sql: string) => {
      if (/SELECT id FROM app\.application_page /.test(sql)) return { rows: [{ id: 10 }] };
      if (/RETURNING id/.test(sql)) return { rows: [{ id: naechsteId++ }] };
      return { rows: [] };
    });

    const ergebnis = await resetPagesToFactory(5, ['betrieb']);
    expect(ergebnis).toEqual({ reset: ['betrieb'], missing: [] });
    const reihenfolge = clientQuery.mock.calls
      .filter(([sql]) => String(sql).includes('INSERT INTO app.application_page_element'))
      .map(([, params]) => [(params as unknown[])[3], (params as unknown[])[6]]);
    expect(reihenfolge).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 7],
      ['d', 3],
    ]);
  });
});
