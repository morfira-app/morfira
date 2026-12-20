import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const addElement = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
const updateElement = AGENT_TOOLS.find((t) => t.definition.name === 'update_element')!;
const ctx = { appId: 203, username: 'admin' };

/**
 * ADR 0126 — finding B14 from run 22. The agent built the data source **completely correct in
 * content** (`type: api`, `endpoint`, `queryParams`, `rootPath`, `httpConnectorId: 73`) — and put
 * it in `config` instead of next to it. The element came into being without a data source, and no
 * check raised an alarm: it looks at the `dataSource` parameter, which this call did not have.
 */
describe('Die Datenquelle steht neben der Config, nicht darin', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValue({ rows: [{ typ: 'detail-card' }] });
  });

  it('add_element erkennt die Verwechslung — der Fall aus Lauf 22', async () => {
    await expect(
      addElement.handler(
        {
          pageId: 1,
          elementType: 'detail-card',
          config: {
            fields: ['title'],
            dataSource: { type: 'api', httpConnectorId: 73, endpoint: '/search/movie' },
          },
        },
        ctx
      )
    ).rejects.toThrow(/dataSource belongs NEXT TO config/);
  });

  it('die Meldung zeigt die richtige Form', async () => {
    await expect(
      addElement.handler({ pageId: 1, elementType: 'detail-card', config: { dataSource: {} } }, ctx)
    ).rejects.toThrow(/\{ elementType, config: \{ … \}, dataSource: \{ … \} \}/);
  });

  it('legt nichts an, wenn die Datenquelle falsch sitzt', async () => {
    await expect(
      addElement.handler({ pageId: 1, elementType: 'detail-card', config: { dataSource: {} } }, ctx)
    ).rejects.toThrow();
    expect(query.mock.calls.filter(([sql]) => String(sql).includes('INSERT'))).toHaveLength(0);
  });

  it('update_element erkennt sie ebenfalls', async () => {
    query.mockReset();
    query.mockResolvedValue({
      rows: [
        { id: 8170, config: {}, data_source: null, ref_name: 'x', element_type: 'detail-card' },
      ],
      rowCount: 1,
    });
    await expect(
      updateElement.handler({ elementId: 8170, config: { dataSource: { type: 'api' } } }, ctx)
    ).rejects.toThrow(/NEXT TO config/);
  });
});
