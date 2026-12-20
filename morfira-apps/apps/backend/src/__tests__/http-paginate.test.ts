import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/secrets/service.js', () => ({
  resolveSecretRefs: vi.fn(async (value: string) => value),
}));

const { runHttpStep } = await import('../services/http-step.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { response } = await import('./helpers/http-response.js');

/**
 * Paging through a paginated interface.
 *
 * Before, this could not be built: `for_each` iterates over a **finished** array, and there is no
 * `while` loop in the graph. Anyone who wanted to fetch 5,000 records at 100 per page would have
 * had to let the flow call itself.
 */
function ctx() {
  const context = buildSystemContextTree({ appId: 7, username: 'tester', isAdmin: true });
  context.vars = {};
  return { context, isAdmin: true, appId: 7 };
}

const json = (body: unknown, headers: { link?: string } = {}) =>
  response({
    status: 200,
    body: JSON.stringify(body),
    contentType: 'application/json',
    ...(headers.link ? { linkHeader: headers.link } : {}),
  });

describe('runHttpStep — Blättern', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('zählt Seiten hoch, bis eine leer ist, und führt alles zu einem Array zusammen', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: [{ id: 1 }, { id: 2 }] }))
      .mockResolvedValueOnce(json({ data: [{ id: 3 }] }))
      .mockResolvedValueOnce(json({ data: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const out = (await runHttpStep(
      {
        method: 'GET',
        url: 'https://93.184.216.34/kunden',
        paginate: { mode: 'page', pageParam: 'page', itemsPath: 'data', maxPages: 20 },
      },
      ctx()
    )) as { body: unknown[]; pages: number };

    expect(out.body).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(out.pages).toBe(3);
    // The first request goes out without a page parameter, from the second on the step counts.
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://93.184.216.34/kunden');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('page=2');
  });

  /** A paging run via `offset` with `limit` 3 against the given pages. */
  const blaettern = async (seiten: number[][], maxPages = 20, method: 'GET' | 'POST' = 'GET') => {
    const fetchMock = vi.fn();
    for (const s of seiten)
      fetchMock.mockResolvedValueOnce(json({ data: s.map((id) => ({ id })) }));
    vi.stubGlobal('fetch', fetchMock);
    const out = (await runHttpStep(
      {
        method,
        url: 'https://93.184.216.34/users/search',
        paginate: {
          mode: 'offset',
          offsetParam: 'startAt',
          limitParam: 'maxResults',
          limit: 3,
          itemsPath: 'data',
          maxPages,
        },
      },
      { ...ctx(), preview: true }
    )) as { body: Array<{ id: number }>; pages: number; truncated?: boolean };
    return { ...out, anfragen: fetchMock.mock.calls.length };
  };

  it('ADR 0443 (M3): eine kürzere Seite mitten in der Folge beendet nichts — weiter bis zur leeren', async () => {
    const r = await blaettern([[1, 2, 3], [4, 5], [6, 7, 8], []]);
    expect(r.body.map((x) => x.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(r.anfragen).toBe(4);
    expect(r.truncated).toBeUndefined();
  });

  it('ADR 0443 (M3): eine gedeckelte erste Seite (kürzer als limit) — weiter, nichts verloren', async () => {
    const r = await blaettern([[1, 2], [3, 4], [5], []]);
    expect(r.body).toHaveLength(5);
    expect(r.truncated).toBeUndefined();
  });

  it('an maxPages mit KURZER letzter Seite: ein Prüfabruf — leer ⇒ vollständig (zweite Runde, Prüfer N3)', async () => {
    const r = await blaettern([[1, 2, 3], [4], []], 2);
    expect(r.body).toHaveLength(4);
    expect(r.truncated).toBeUndefined();
    expect(r.anfragen).toBe(3);
  });

  it('Schlussrunde R5: per POST kein Prüfabruf — abgeschnitten wie bisher, keine dritte Anfrage', async () => {
    const r = await blaettern([[1, 2, 3], [4], []], 2, 'POST');
    expect(r.truncated).toBe(true);
    expect(r.anfragen).toBe(2);
  });

  it('an maxPages mit KURZER letzter Seite, aber die Gegenstelle filtert mitten in der Folge: abgeschnitten (Prüfer N3)', async () => {
    // offset, limit 3, maxPages 2: pages of 3, 2 — after that 3 would come again.
    const r = await blaettern(
      [
        [1, 2, 3],
        [4, 5],
        [6, 7, 8],
      ],
      2
    );
    expect(r.truncated).toBe(true);
    // The check call appends nothing — the limit stays the limit.
    expect(r.body.map((x) => x.id)).toEqual([1, 2, 3, 4, 5]);
    expect(r.anfragen).toBe(3);
  });

  it('ADR 0443 (M3): an maxPages mit VOLLER letzter Seite bleibt es abgeschnitten', async () => {
    const r = await blaettern(
      [
        [1, 2, 3],
        [4, 5, 6],
      ],
      2
    );
    expect(r.truncated).toBe(true);
    // Without a preview the run fails (ADR 0110).
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: [{ id: 1 }, { id: 2 }, { id: 3 }] }))
      .mockResolvedValueOnce(json({ data: [{ id: 4 }, { id: 5 }, { id: 6 }] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      runHttpStep(
        {
          method: 'GET',
          url: 'https://93.184.216.34/users/search',
          paginate: {
            mode: 'offset',
            offsetParam: 'startAt',
            limitParam: 'maxResults',
            limit: 3,
            itemsPath: 'data',
            maxPages: 2,
          },
        },
        ctx()
      )
    ).rejects.toThrow(/maxPages/);
  });

  it('folgt einem Fortsetzungswert aus der Antwort', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ items: [{ id: 1 }], meta: { next: 'abc' } }))
      .mockResolvedValueOnce(json({ items: [{ id: 2 }], meta: { next: null } }));
    vi.stubGlobal('fetch', fetchMock);

    const out = (await runHttpStep(
      {
        method: 'GET',
        url: 'https://93.184.216.34/x',
        paginate: {
          mode: 'cursor',
          itemsPath: 'items',
          nextPath: 'meta.next',
          cursorParam: 'after',
          maxPages: 20,
        },
      },
      ctx()
    )) as { body: unknown[] };

    expect(out.body).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetchMock.mock.calls[1]?.[0]).toContain('after=abc');
  });

  it('folgt dem Link-Header — die Form, die GitHub und GitLab verwenden', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json([{ id: 1 }], {
          // With `rel="last"` next to it: the parser must pick out the **right** entry.
          link: '<https://93.184.216.34/x?page=2>; rel="next", <https://93.184.216.34/x?page=9>; rel="last"',
        })
      )
      .mockResolvedValueOnce(json([{ id: 2 }]));
    vi.stubGlobal('fetch', fetchMock);

    const out = (await runHttpStep(
      { method: 'GET', url: 'https://93.184.216.34/x', paginate: { mode: 'link', maxPages: 20 } },
      ctx()
    )) as { body: unknown[] };

    expect(out.body).toEqual([{ id: 1 }, { id: 2 }]);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://93.184.216.34/x?page=2');
  });

  it('scheitert an der eigenen Grenze, statt stillschweigend einen Teil zu liefern', async () => {
    // `mockImplementation`, not `mockResolvedValue`: a response stream can be read exactly **once**
    // — returning the same instance several times would test the mock instead of the code.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(json({ data: [{ id: 1 }] })))
    );

    await expect(
      runHttpStep(
        {
          method: 'GET',
          url: 'https://93.184.216.34/x',
          paginate: { mode: 'page', pageParam: 'page', itemsPath: 'data', maxPages: 3 },
        },
        ctx()
      )
    ).rejects.toThrow(/maxPages=3 after 3 items/);
  });

  it('benennt eine Antwort, die an der erwarteten Stelle keine Liste trägt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() => Promise.resolve(json({ data: { nope: true } })))
    );

    await expect(
      runHttpStep(
        {
          method: 'GET',
          url: 'https://93.184.216.34/x',
          paginate: { mode: 'page', pageParam: 'page', itemsPath: 'data', maxPages: 5 },
        },
        ctx()
      )
    ).rejects.toThrow(/expected an array at 'data'/);
  });
});
