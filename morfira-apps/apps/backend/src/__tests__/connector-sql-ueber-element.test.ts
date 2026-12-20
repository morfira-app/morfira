import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const runDataSourceQuery = vi.fn();
vi.mock('../services/data-source.js', async () => ({
  ...(await vi.importActual<object>('../services/data-source.js')),
  runDataSourceQuery: (...a: unknown[]) => runDataSourceQuery(...a),
}));
const introspectSchema = vi.fn();
vi.mock('../services/schema-introspect.js', async () => ({
  ...(await vi.importActual<object>('../services/schema-introspect.js')),
  introspectSchema: (...a: unknown[]) => introspectSchema(...a),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

/**
 * ADR 0279: Free SQL on a connector — `POST /query` and `GET /schema` with a connector — exists
 * for non-admins only through the SQL element that has set exactly this connector. Before that,
 * `editor` was enough: every editor queried every SQL connector of the app freely, even without a
 * page with an SQL editor (spike V1).
 */

const tok = (isAdmin: boolean) =>
  signToken({
    userId: 1,
    username: isAdmin ? 'admin' : 'bob',
    displayName: 'x',
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: isAdmin,
  });

/** Answers the role question with `editor` and the element query with `element`. */
function datenbank(element: Record<string, unknown> | null) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes('application_user_role')) return { rows: [{ total: '1', role: 'editor' }] };
    if (sql.includes('application_page_element')) return { rows: element ? [element] : [] };
    return { rows: [] };
  });
}
const sqlEditor = (connectorId: number, type = 'sql-editor') => ({
  id: 7,
  element_type: type,
  data_source: null,
  config: { connectorId },
  ref_name: 'sql',
});

beforeEach(() => {
  queryMock.mockReset();
  runDataSourceQuery.mockReset().mockResolvedValue({ rows: [{ a: 1 }] });
  introspectSchema.mockReset().mockResolvedValue({ tables: [] });
});

describe('POST /apps/:appId/query mit Connector', () => {
  const abfrage = (body: Record<string, unknown>, admin = false) =>
    request(createApp())
      .post('/api/apps/1/query')
      .set('Authorization', `Bearer ${tok(admin)}`)
      .send({ query: 'SELECT * FROM kunden', connectionId: 5, ...body });

  it('verweigert einem Bearbeiter freies SQL ohne Element', async () => {
    datenbank(null);
    const res = await abfrage({});
    expect(res.status).toBe(403);
    expect(runDataSourceQuery).not.toHaveBeenCalled();
  });

  it('lässt es über das SQL-Element zu, das diesen Connector anbietet', async () => {
    datenbank(sqlEditor(5));
    const res = await abfrage({ pageId: 3, elementId: 7 });
    expect(res.status).toBe(200);
    expect(runDataSourceQuery).toHaveBeenCalledOnce();
  });

  it('verweigert es über ein Element mit anderem Connector', async () => {
    datenbank(sqlEditor(6));
    const res = await abfrage({ pageId: 3, elementId: 7 });
    expect(res.status).toBe(403);
    expect(runDataSourceQuery).not.toHaveBeenCalled();
  });

  it('verweigert es über ein Element, das kein SQL anbietet', async () => {
    datenbank(sqlEditor(5, 'table'));
    expect((await abfrage({ pageId: 3, elementId: 7 })).status).toBe(403);
  });

  it('meldet ein Element fremder Seite oder App wie ein nicht vorhandenes', async () => {
    datenbank(null);
    expect((await abfrage({ pageId: 3, elementId: 7 })).status).toBe(404);
  });

  it('lässt einen Administrator ohne Element durch', async () => {
    datenbank(null);
    expect((await abfrage({}, true)).status).toBe(200);
  });
});

describe('GET /apps/:appId/schema mit Connector', () => {
  const katalog = (q: string, admin = false) =>
    request(createApp())
      .get(`/api/apps/1/schema?connectorId=5${q}`)
      .set('Authorization', `Bearer ${tok(admin)}`);

  it('verweigert den Katalog ohne Element', async () => {
    datenbank(null);
    expect((await katalog('')).status).toBe(403);
    expect(introspectSchema).not.toHaveBeenCalled();
  });

  it('liefert ihn über den SQL-Builder, der den Connector anbietet', async () => {
    datenbank(sqlEditor(5, 'sql-builder'));
    expect((await katalog('&pageId=3&elementId=7')).status).toBe(200);
    expect(introspectSchema).toHaveBeenCalledWith(1, 5);
  });

  it('lässt einen Administrator ohne Element durch', async () => {
    datenbank(null);
    expect((await katalog('', true)).status).toBe(200);
  });
});
