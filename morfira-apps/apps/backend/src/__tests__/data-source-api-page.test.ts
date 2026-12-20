import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { pickByPath, toRows, appendQuery, buildApiRequest } =
  await import('../services/data-sources/sources/api-request.js');
const { runPagedApiQuery } = await import('../services/data-source-api-page.js');
const { response } = await import('./helpers/http-response.js');

/** A JSON response as a stream — paging reads through the one fetch path (ADR 0170). */
const json = (body: unknown) =>
  response({ status: 200, body: JSON.stringify(body), contentType: 'application/json' });

function ctx(): ContextTree {
  return {
    sys: {},
    user: { IS_ADMIN: true },
    app: { APP_ID: 1, APP_NAME: 'x' },
    page: { PAGE_ID: 0, elements: {} },
    params: {},
    flow: {},
  } as unknown as ContextTree;
}

describe('pickByPath / toRows / appendQuery (B3 helpers)', () => {
  it('descends a dot-path and normalises rows', () => {
    expect(pickByPath({ data: { items: [1, 2] } }, 'data.items')).toEqual([1, 2]);
    expect(pickByPath({ a: 1 }, 'missing')).toBeUndefined();
    expect(pickByPath([1], undefined)).toEqual([1]);
    expect(toRows([{ id: 1 }])).toEqual([{ id: 1 }]);
    expect(toRows({ id: 1 })).toEqual([{ id: 1 }]);
    expect(toRows('x')).toEqual([]);
  });

  it('appends query params, respecting an existing ? and skipping empties', () => {
    expect(appendQuery('http://x/a', { limit: '25', offset: '0' })).toBe(
      'http://x/a?limit=25&offset=0'
    );
    expect(appendQuery('http://x/a?q=1', { limit: '25' })).toBe('http://x/a?q=1&limit=25');
    expect(appendQuery('http://x/a', { limit: '' })).toBe('http://x/a');
  });
});

describe('buildApiRequest', () => {
  it('holt nichts, wenn die Adresse noch einen unaufgelösten Token trägt', async () => {
    // The case from the Knowledge app: `/api/v1/notes/${params.note_id}` with no note selected. The
    // resolver deliberately leaves an unknown token in place (so typos stand out) — in an address,
    // however, that means “nothing to fetch yet”, not “query this identifier”.
    // Before, the page reported a validation error from the remote end at this point.
    const ds = { type: 'api', endpoint: 'http://93.184.216.34/notes/${params.note_id}' };
    expect(await buildApiRequest(ds, ctx(), true)).toBeNull();
  });

  it('baut die Request, sobald der Token einen Wert hat', async () => {
    const tree = ctx();
    (tree.params as Record<string, string>)['note_id'] = 'abc';
    const ds = { type: 'api', endpoint: 'http://93.184.216.34/notes/${params.note_id}' };
    expect((await buildApiRequest(ds, tree, true))?.url).toBe('http://93.184.216.34/notes/abc');
  });
});

describe('runPagedApiQuery (B3)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('appends limit/offset, extracts rows via rootPath and total via totalPath', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json({ items: [{ id: 1 }, { id: 2 }], total: 57 }));
    vi.stubGlobal('fetch', fetchMock);
    const ds = {
      type: 'api',
      endpoint: 'http://93.184.216.34/runs',
      rootPath: 'items',
      apiPaging: { totalPath: 'total' },
    };
    const result = await runPagedApiQuery(ds, ctx(), true, { limit: 25, offset: 50 });
    expect(result).toEqual({ rows: [{ id: 1 }, { id: 2 }], total: 57 });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://93.184.216.34/runs?limit=25&offset=50',
      expect.anything()
    );
  });

  it('reports total -1 when the API provides no total path', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json([{ id: 1 }])));
    const ds = { type: 'api', endpoint: 'http://93.184.216.34/x' };
    const result = await runPagedApiQuery(ds, ctx(), true, { limit: 10, offset: 0 });
    expect(result).toEqual({ rows: [{ id: 1 }], total: -1 });
  });

  it('honours custom param names', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ d: [], count: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    const ds = {
      type: 'api',
      endpoint: 'http://93.184.216.34/x',
      rootPath: 'd',
      apiPaging: { limitParam: 'take', offsetParam: 'skip', totalPath: 'count' },
    };
    await runPagedApiQuery(ds, ctx(), true, { limit: 20, offset: 40 });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://93.184.216.34/x?take=20&skip=40',
      expect.anything()
    );
  });

  it('returns null for a missing data source or empty endpoint', async () => {
    expect(await runPagedApiQuery(null, ctx(), true, { limit: 10, offset: 0 })).toBeNull();
    expect(
      await runPagedApiQuery({ type: 'api', endpoint: '' }, ctx(), true, { limit: 10, offset: 0 })
    ).toBeNull();
  });
});
