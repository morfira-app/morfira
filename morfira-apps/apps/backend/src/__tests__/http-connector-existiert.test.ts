import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const werkzeug = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;
const ctx = { appId: 203, username: 'admin' };

const CONNECTOREN = [
  { id: 73, name: 'TMDb' },
  { id: 74, name: 'TMDb Bilder' },
];

/** The source from run 26 — correct in content except for the ID. */
const quelle = (httpConnectorId: number) => ({
  type: 'api',
  httpConnectorId,
  endpoint: '/search/movie',
  rootPath: 'results.0',
  queryParams: { query: '${page.elements.sammlung.value.titel}', language: 'de-DE' },
});

/**
 * ADR 0128 — finding B23 from run 26. The agent wrote `httpConnectorId: 1`; that ID does not
 * exist, TMDb is number 73 in this app. Its first call `get_app_overview({appId: 1})` failed,
 * after that it found the app via `list_apps` — but never asked for the overview again, and that
 * is exactly where the connector list is. It carried the 1 over from its guess.
 */
describe('Ein HTTP-Connector muss existieren', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockImplementation((sql: string) => {
      if (String(sql).includes('application_http_connector'))
        return Promise.resolve({ rows: CONNECTOREN, rowCount: CONNECTOREN.length });
      if (String(sql).includes('config_schema'))
        return Promise.resolve({ rows: [{ typ: 'detail-card' }], rowCount: 1 });
      return Promise.resolve({ rows: [{ typ: 'detail-card' }], rowCount: 1 });
    });
  });

  it('weist eine erfundene Kennung zurück und nennt die vorhandenen', async () => {
    await expect(
      werkzeug('add_element').handler(
        { pageId: 1591, elementType: 'detail-card', config: {}, dataSource: quelle(1) },
        ctx
      )
    ).rejects.toThrow(/httpConnectorId 1 does not exist.*TMDb \(73\), TMDb Bilder \(74\)/s);
  });

  it('legt nichts an, wenn die Kennung erfunden ist', async () => {
    await expect(
      werkzeug('add_element').handler(
        { pageId: 1591, elementType: 'detail-card', config: {}, dataSource: quelle(1) },
        ctx
      )
    ).rejects.toThrow();
    expect(query.mock.calls.filter(([sql]) => String(sql).includes('INSERT'))).toHaveLength(0);
  });

  it('lässt eine vorhandene Kennung durch', async () => {
    const out = await werkzeug('add_element').handler(
      { pageId: 1591, elementType: 'detail-card', config: {}, dataSource: quelle(73) },
      ctx
    );
    expect(JSON.parse(out).created).toBe(true);
  });

  it('greift auch beim Ändern eines Bestandselements', async () => {
    query.mockImplementation((sql: string) => {
      if (String(sql).includes('application_http_connector'))
        return Promise.resolve({ rows: CONNECTOREN, rowCount: 2 });
      return Promise.resolve({
        rows: [
          { id: 8174, config: {}, data_source: null, ref_name: 'tmdb', element_type: 'detail-card' },
        ],
        rowCount: 1,
      });
    });
    await expect(
      werkzeug('update_element').handler({ elementId: 8174, dataSource: quelle(1) }, ctx)
    ).rejects.toThrow(/does not exist in this app/);
  });

  it('sagt es deutlich, wenn die App gar keine Connectoren hat', async () => {
    query.mockImplementation((sql: string) => {
      if (String(sql).includes('application_http_connector'))
        return Promise.resolve({ rows: [], rowCount: 0 });
      return Promise.resolve({ rows: [{ typ: 'detail-card' }], rowCount: 1 });
    });
    await expect(
      werkzeug('add_element').handler(
        { pageId: 1591, elementType: 'detail-card', config: {}, dataSource: quelle(1) },
        ctx
      )
    ).rejects.toThrow(/none — create one with scaffold_http_connector/);
  });

  it('lässt Quellen ohne Connector-Kennung unberührt', async () => {
    // A record source has none; the check must not get in its way — and it must not query the
    // connector table at all.
    const out = await werkzeug('add_element').handler(
      {
        pageId: 1591,
        elementType: 'detail-card',
        config: {},
        dataSource: { type: 'record', collection: 'filme' },
      },
      ctx
    );
    expect(JSON.parse(out).created).toBe(true);
    expect(
      query.mock.calls.filter(([sql]) => String(sql).includes('application_http_connector'))
    ).toHaveLength(0);
  });

  it('list_apps verweist auf get_app_overview weiter', () => {
    // Finding the app is not enough: its connectors are in the overview, not in the list.
    expect(werkzeug('list_apps').definition.description).toMatch(/THEN call get_app_overview/);
  });
});
