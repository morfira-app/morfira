import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { performHttpRequest, MAX_HTTP_BODY_BYTES } = await import('../services/http-fetch.js');
import { response } from './helpers/http-response.js';

/**
 * The shape of the response — and its limit.
 *
 * Before, the fetch **always** read `res.text()`: a PDF or image behind a link arrived as a
 * garbled string, and there was no second way to download. Reading was also unbounded — a remote
 * party that accidentally delivers a dump would have taken the process down with it.
 */
const URL_OK = 'https://93.184.216.34/x';

describe('performHttpRequest — Gestalt der Antwort', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('bleibt ohne Angabe beim bisherigen Verhalten: JSON bei json, sonst Text', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response({ status: 200, body: '{"a":1}', contentType: 'application/json' })
        )
    );
    expect(
      (await performHttpRequest({ url: URL_OK, method: 'GET', resolveDns: false })).body
    ).toEqual({ a: 1 });

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(response({ status: 200, body: 'nur text', contentType: 'text/plain' }))
    );
    expect((await performHttpRequest({ url: URL_OK, method: 'GET', resolveDns: false })).body).toBe(
      'nur text'
    );
  });

  it('liefert bei `base64` eine Datei-Hülle wie load_resource — samt MIME-Typ und Namen', async () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        response({
          status: 200,
          body: pdf,
          contentType: 'application/pdf; charset=binary',
          disposition: 'attachment; filename="rechnung 7.pdf"',
        })
      )
    );

    const result = await performHttpRequest({
      url: URL_OK,
      method: 'GET',
      resolveDns: false,
      responseAs: 'base64',
    });
    expect(result.body).toEqual({
      base64: Buffer.from(pdf).toString('base64'),
      mimeType: 'application/pdf',
      filename: 'rechnung 7.pdf',
    });
  });

  it('nimmt den Dateinamen aus der Adresse, wenn die Gegenstelle keinen nennt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ status: 200, body: 'x', contentType: 'text/csv' }))
    );
    const result = await performHttpRequest({
      url: 'https://93.184.216.34/export/bestand.csv',
      method: 'GET',
      resolveDns: false,
      responseAs: 'base64',
    });
    expect(result.body).toMatchObject({ filename: 'bestand.csv', mimeType: 'text/csv' });
  });

  it('erzwingt JSON auch ohne passenden Content-Type — und behält bei Unsinn den Rohtext', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(response({ status: 200, body: '{"a":1}', contentType: 'text/plain' }))
    );
    expect(
      (
        await performHttpRequest({
          url: URL_OK,
          method: 'GET',
          resolveDns: false,
          responseAs: 'json',
        })
      ).body
    ).toEqual({ a: 1 });

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response({ status: 500, body: 'Gateway kaputt', contentType: 'text/html' })
        )
    );
    expect(
      (
        await performHttpRequest({
          url: URL_OK,
          method: 'GET',
          resolveDns: false,
          responseAs: 'json',
        })
      ).body
    ).toBe('Gateway kaputt');
  });

  it('lehnt eine angekündigt zu große Antwort ab, ohne sie zu lesen', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        response({ status: 200, body: 'egal', contentLength: MAX_HTTP_BODY_BYTES + 1 })
      );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      performHttpRequest({ url: URL_OK, method: 'GET', resolveDns: false })
    ).rejects.toThrow(/too large/);
  });

  it('bricht ab, wenn die Antwort die Grenze beim Lesen überschreitet', async () => {
    // No `content-length` — the limit must apply even when nobody announces it.
    const tooMuch = new Uint8Array(MAX_HTTP_BODY_BYTES + 1);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ status: 200, body: tooMuch })));
    await expect(
      performHttpRequest({ url: URL_OK, method: 'GET', resolveDns: false })
    ).rejects.toThrow(/exceeded/);
  });
});
