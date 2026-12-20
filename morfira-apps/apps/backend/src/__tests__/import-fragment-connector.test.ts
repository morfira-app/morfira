import { describe, it, expect, vi } from 'vitest';

const poolConnect = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), connect: () => poolConnect(), on: vi.fn() },
  // The import creates the structure as owner (ADR 0210/0212): the app's schema, collection tables.
  ddlPool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { importApp } = await import('../services/app-transfer.js');

/**
 * The **real** import path translates the connector names of a fragment (ADR 0062, addendum).
 *
 * The pure functions are checked by `transfer-fragment-connector.test.ts`. Here it is about the
 * wiring: the fragment must be created **after** the HTTP connectors and receive their fresh ID.
 * The same path runs on a bundle update (`versions/from-bundle` → restore).
 */
describe('importApp — Fragment-Connectoren', () => {
  it('schreibt die Kennung des im selben Import angelegten Connectors ins Fragment', async () => {
    const protokoll: { sql: string; values: unknown[] }[] = [];
    let naechsteId = 140;
    let connectorId: number | undefined;
    poolConnect.mockResolvedValue({
      release: vi.fn(),
      query: vi.fn((sql: string, values: unknown[] = []) => {
        protokoll.push({ sql, values });
        if (!sql.includes('RETURNING id')) return Promise.resolve({ rows: [], rowCount: 0 });
        naechsteId += 1;
        if (sql.includes('application_http_connector')) connectorId = naechsteId;
        return Promise.resolve({ rows: [{ id: naechsteId }], rowCount: 1 });
      }),
    });

    await importApp(
      {
        morfiraExport: 1,
        application: { slug: 'probe', name: 'Probe' },
        pages: [],
        httpConnectors: [{ name: 'core-admin', config: { baseUrl: 'http://core-backend:8000' } }],
        fragments: [
          {
            name: 'crud_resource',
            config: {
              elements: [
                {
                  element_type: 'table',
                  ref_name: 'list',
                  config: {},
                  data_source: {
                    type: 'api',
                    endpoint: '/api/v1/admin/${param.resource}',
                    _httpConnectorName: 'core-admin',
                  },
                },
              ],
            },
          },
        ],
      } as never,
      { username: 'admin' }
    );

    const connector = protokoll.findIndex((x) => x.sql.includes('application_http_connector'));
    const fragment = protokoll.findIndex((x) =>
      x.sql.includes('INSERT INTO app.application_fragment')
    );
    expect(connectorId).toBeDefined();
    expect(fragment).toBeGreaterThan(connector);

    // The ID that the connector insert returned — not that of the source instance.
    const config = JSON.parse(protokoll[fragment]!.values[2] as string) as {
      elements: { data_source: Record<string, unknown> }[];
    };
    expect(config.elements[0]!.data_source).toEqual({
      type: 'api',
      endpoint: '/api/v1/admin/${param.resource}',
      httpConnectorId: connectorId,
    });

    // ADR 0222: after writing the contents, the import creates the grants for the global
    // connectors that the bundle uses — the same SQL function as migration 176.
    const freigabe = protokoll.findIndex((x) =>
      x.sql.includes('app.globale_connectoren_freigeben')
    );
    expect(freigabe).toBeGreaterThan(fragment);
    expect(protokoll[freigabe]!.values[1]).toBe('Import/Rückgabe (admin)');

    // ADR 0223: likewise for models of global AI connections — the same SQL function as mig. 177,
    // after writing the contents (app variables included).
    const llmFreigabe = protokoll.findIndex((x) => x.sql.includes('app.globale_llm_freigeben'));
    expect(llmFreigabe).toBeGreaterThan(fragment);
    expect(protokoll[llmFreigabe]!.values[1]).toBe('Import/Rückgabe (admin)');
  });
});
