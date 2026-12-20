import { describe, it, expect, vi } from 'vitest';
import type { ContextTree } from '@morfira/types';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [] }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

// The connector descriptor otherwise comes from the DB; here it is fixed so that the test checks the
// **composition** and not the loading.
vi.mock('../services/http-connectors/service.js', () => ({
  loadHttpConnector: vi.fn().mockResolvedValue({
    id: 7,
    config: {
      baseUrl: 'https://api.themoviedb.org/3',
      auth: { kind: 'query', name: 'api_key', valueRef: '${secret:db:tmdb}' },
    },
  }),
}));
vi.mock('../services/secrets/service.js', () => ({
  resolveSecretRefs: vi.fn(async (v: string) => v.replace('${secret:db:tmdb}', 'GEHEIM')),
}));

const { buildApiRequest } = await import('../services/data-sources/sources/api-request.js');

function ctx(eingabe: string): ContextTree {
  return {
    sys: {},
    user: { IS_ADMIN: true },
    app: { APP_ID: 1, APP_NAME: 'x' },
    page: { PAGE_ID: 0, elements: { suchfeld: { value: eingabe } } },
    params: {},
    flow: {},
  } as unknown as ContextTree;
}

/** ADR 0113 — with a connector the same value must arrive as without one. */
describe('queryParams über einen HTTP-Connector', () => {
  const ds = {
    type: 'api',
    httpConnectorId: 7,
    endpoint: '/search/movie',
    queryParams: { query: '${page.elements.suchfeld.value}' },
  };

  it('überträgt den Wert kodiert an die Basis-Adresse des Connectors', async () => {
    const req = await buildApiRequest(ds, ctx('Fast & Furious'), true);
    const url = new URL(req!.url);
    expect(url.origin + url.pathname).toBe('https://api.themoviedb.org/3/search/movie');
    expect(url.searchParams.get('query')).toBe('Fast & Furious');
  });

  it('der Schlüssel der Auth bleibt unantastbar — auch aus einem Eingabefeld heraus', async () => {
    const gekapert = { ...ds, queryParams: { ...ds.queryParams, api_key: 'GEKAPERT' } };
    const req = await buildApiRequest(gekapert, ctx('Matrix'), true);
    expect(new URL(req!.url).searchParams.get('api_key')).toBe('GEHEIM');
  });
});
