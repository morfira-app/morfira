import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ConnectorRecord } from '../services/connectors/types.js';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { remoteDriver, buildServiceUrl } = await import('../services/connectors/drivers/remote.js');
const { getDriver } = await import('../services/connectors/registry.js');

const { response } = await import('./helpers/http-response.js');
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

// The call reads the response as a stream with a limit (ADR 0170) — hence a real stream response.
function jsonResponse(body: unknown, status = 200) {
  return response({ status, body: JSON.stringify(body) });
}

/** A doc-range literal IP (TEST-NET-3) keeps assertPluginUrl offline (no DNS) and is not link-local. */
function makeConnector(
  over: Partial<ConnectorRecord['config']> = {},
  password?: string
): ConnectorRecord {
  const record: ConnectorRecord = {
    id: 7,
    appId: 1,
    type: 'remote',
    config: { host: '203.0.113.5', port: 8080, database: 'legacy', ...over },
  };
  if (password !== undefined) record.password = password;
  return record;
}

describe('remote connector driver', () => {
  beforeEach(() => fetchMock.mockReset());

  it('is registered out of the box', async () => {
    await import('../services/connectors/service.js'); // triggers side-effect registration
    expect(getDriver('remote')).toBeDefined();
  });

  it('builds the service URL from host/port/ssl and options.path', () => {
    expect(buildServiceUrl(makeConnector())).toBe('http://203.0.113.5:8080/query');
    expect(buildServiceUrl(makeConnector({ ssl: true }))).toBe('https://203.0.113.5:8080/query');
    expect(buildServiceUrl(makeConnector({ options: { path: '/run' } }))).toBe(
      'http://203.0.113.5:8080/run'
    );
    expect(buildServiceUrl(makeConnector({ port: undefined as never }))).toBe(
      'http://203.0.113.5/query'
    );
  });

  it('POSTs the sql + bound values and returns the rows array', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ rows: [{ n: 1 }, { n: 2 }] }));
    const rows = await remoteDriver.query(makeConnector(), 'SELECT n FROM t WHERE a = $1', [5]);

    expect(rows).toEqual([{ n: 1 }, { n: 2 }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://203.0.113.5:8080/query');
    expect((init as { method: string }).method).toBe('POST');
    const body = JSON.parse((init as { body: string }).body);
    expect(body).toEqual({ database: 'legacy', sql: 'SELECT n FROM t WHERE a = $1', values: [5] });
    const headers = (init as { headers: Record<string, string> }).headers;
    expect(headers['x-morfira-plugin-contract']).toBe('1');
  });

  it('sends a Bearer token when a password (secret) is resolved', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ rows: [] }));
    await remoteDriver.query(makeConnector({}, 'tok-123'), 'SELECT 1', []);
    const headers = (fetchMock.mock.calls[0]![1] as { headers: Record<string, string> }).headers;
    expect(headers['authorization']).toBe('Bearer tok-123');
  });

  it('surfaces an HTTP error from the plugin service', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 502));
    await expect(remoteDriver.query(makeConnector(), 'SELECT 1', [])).rejects.toThrow(/HTTP 502/);
  });

  it('surfaces a structured { error } from the plugin service', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'unknown table' }));
    await expect(remoteDriver.query(makeConnector(), 'SELECT 1', [])).rejects.toThrow(
      /unknown table/
    );
  });

  it('rejects a response without a rows array', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ output: 5 }));
    await expect(remoteDriver.query(makeConnector(), 'SELECT 1', [])).rejects.toThrow(/rows/);
  });

  it('blocks a link-local / metadata target via the SSRF guard', async () => {
    await expect(
      remoteDriver.query(makeConnector({ host: '169.254.169.254' }), 'SELECT 1', [])
    ).rejects.toThrow(/link-local|metadata/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
