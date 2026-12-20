import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { performHttpRequest } = await import('../services/http-fetch.js');
import { response } from './helpers/http-response.js';

// GUARD against SSRF via the redirect (audit S-10).
//
// The guard checked the start URL, after that `fetch` followed every 3xx on its own. An
// attacker-controlled server answers `302 Location: http://169.254.169.254/…` (cloud metadata) —
// and the redirect ran unchecked. The target URL of the step can be influenced via webhook `vars`,
// so the bypass was reachable.
//
// Both are checked: that the client no longer follows on its own (`redirect: 'manual'`) and that
// the **target** of the redirect goes through the guard again.

describe('performHttpRequest — Weiterleitungen', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('folgt nie selbst — der Client bekommt redirect: manual', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    await performHttpRequest({ url: 'https://93.184.216.34/x', method: 'GET', resolveDns: false });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual' });
  });

  it('führt das Weiterleitungsziel erneut durch den Guard', async () => {
    // The actual attack: public start URL, private target.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 302, location: 'http://169.254.169.254/latest' }))
      .mockResolvedValue(response({ status: 200, body: 'geheim' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      performHttpRequest({ url: 'https://93.184.216.34/x', method: 'GET', resolveDns: false })
    ).rejects.toThrow(/private range/);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the second call never happened
  });

  it('folgt einer erlaubten Weiterleitung und liefert deren Antwort', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 301, location: 'https://93.184.216.34/neu' }))
      .mockResolvedValueOnce(
        response({ status: 200, body: '{"a":1}', contentType: 'application/json' })
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await performHttpRequest({
      url: 'https://93.184.216.34/alt',
      method: 'POST',
      body: 'x',
      resolveDns: false,
    });
    // `toMatchObject`: since paging, the response also carries its headers; this is about the
    // redirect, not about the complete shape.
    expect(result).toMatchObject({ status: 200, ok: true, body: { a: 1 } });
    // 301 switches to GET and drops the body — like a browser (RFC 9110).
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'GET' });
    expect(fetchMock.mock.calls[1]?.[1]).not.toHaveProperty('body');
  });

  it('löst eine relative Location gegen die aktuelle URL auf', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response({ status: 302, location: '/woanders' }))
      .mockResolvedValueOnce(response({ status: 200, body: 'da' }));
    vi.stubGlobal('fetch', fetchMock);

    await performHttpRequest({
      url: 'https://93.184.216.34/start',
      method: 'GET',
      resolveDns: false,
    });
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://93.184.216.34/woanders');
  });

  it('bricht eine Weiterleitungskette ab, statt ihr endlos zu folgen', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(response({ status: 302, location: 'https://93.184.216.34/im-kreis' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      performHttpRequest({ url: 'https://93.184.216.34/start', method: 'GET', resolveDns: false })
    ).rejects.toThrow(/too many redirects/);
  });
});
