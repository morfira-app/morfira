import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const performHttpRequest = vi.fn();
vi.mock('../services/http-fetch.js', () => ({ performHttpRequest }));

const { runDataSourceQuery } = await import('../services/data-source.js');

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

/** ADR 0112 — the `api` source no longer outputs a rejected fetch as a data row. */
describe('api-Datenquelle: der Abruf sagt die Wahrheit', () => {
  beforeEach(() => performHttpRequest.mockReset());

  it('liefert Zeilen, wenn die Antwort in Ordnung ist', async () => {
    performHttpRequest.mockResolvedValue({
      status: 200,
      ok: true,
      body: { results: [{ title: 'Matrix' }] },
      headers: {},
    });
    const ds = { type: 'api', endpoint: 'https://example.com/search', rootPath: 'results' };
    expect(await runDataSourceQuery(ds, ctx(), true)).toEqual({ rows: [{ title: 'Matrix' }] });
  });

  it('ein abgelehnter Schlüssel wird zum Fehler, nicht zur Zeile', async () => {
    performHttpRequest.mockResolvedValue({
      status: 401,
      ok: false,
      body: { status_message: 'Invalid API key' },
      headers: {},
    });
    const ds = { type: 'api', endpoint: 'https://example.com/search' };
    await expect(runDataSourceQuery(ds, ctx(), true)).rejects.toThrow('HTTP 401: Invalid API key');
  });

  it('die stille 200er-Absage wird über `errorPath` erkannt', async () => {
    performHttpRequest.mockResolvedValue({
      status: 200,
      ok: true,
      body: { Response: 'False', Error: 'Movie not found!' },
      headers: {},
    });
    const ds = { type: 'api', endpoint: 'https://example.com/', errorPath: 'Error' };
    await expect(runDataSourceQuery(ds, ctx(), true)).rejects.toThrow('Movie not found!');
  });

  it('im Debug-Modus wird der Fehler gefangen statt geworfen (bestehender Kontrakt)', async () => {
    performHttpRequest.mockResolvedValue({ status: 429, ok: false, body: {}, headers: {} });
    const ds = { type: 'api', endpoint: 'https://example.com/x' };
    const res = await runDataSourceQuery(ds, ctx(), true, true);
    expect(res.rows).toBeNull();
    expect(res.debug?.error).toBe('HTTP 429');
  });

  it('der Abruf trägt eine Zeitgrenze — vorher konnte er unbegrenzt hängen', async () => {
    performHttpRequest.mockResolvedValue({ status: 200, ok: true, body: [], headers: {} });
    await runDataSourceQuery({ type: 'api', endpoint: 'https://example.com/x' }, ctx(), true);
    const opts = performHttpRequest.mock.calls[0]?.[0] as { signal?: AbortSignal };
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });

  it('läuft über den geteilten Versand — nicht über nacktes fetch', async () => {
    performHttpRequest.mockResolvedValue({ status: 200, ok: true, body: [], headers: {} });
    await runDataSourceQuery({ type: 'api', endpoint: 'https://example.com/x' }, ctx(), true);
    expect(performHttpRequest).toHaveBeenCalledOnce();
  });
});
