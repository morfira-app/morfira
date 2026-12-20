import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { queryConnector } = await import('../services/connectors/index.js');
const { loadHttpConnector } = await import('../services/http-connectors/index.js');
const { grantUsedGlobalConnectors } = await import('../services/connector-grants.js');

/**
 * Global connectors only after a grant (ADR 0222). What is checked is the two loading sites through
 * which all use runs (`loadConnector`, `loadHttpConnector`): without a grant 403 with a reference to
 * "Datenzugriff" (data access), with a grant through, own connectors and calls without an app unchecked. "Entzogen" (revoked)
 * means: the grant row is missing at the next load — the check runs anew on every load.
 */

const GLOBAL_HTTP = {
  id: 3,
  app_id: null,
  name: 'Zentrale API',
  config: { baseUrl: 'https://api.test' },
  is_active: true,
};
const GLOBAL_DB = {
  id: 5,
  app_id: null,
  name: 'Lager-DB',
  type: 'postgres',
  config: { host: 'h', database: 'd' },
  secret_ref: null,
};

const found = (row: object) => ({ rows: [row], rowCount: 1 });
const granted = () => ({ rows: [{ '?column?': 1 }], rowCount: 1 });
const notGranted = () => ({ rows: [], rowCount: 0 });

beforeEach(() => queryMock.mockReset());

describe('HTTP-Connector: Freigabe', () => {
  it('refuses a global connector without grant — 403 pointing to „Datenzugriff"', async () => {
    queryMock.mockResolvedValueOnce(found(GLOBAL_HTTP)).mockResolvedValueOnce(notGranted());
    const err = await loadHttpConnector(7, 3).catch((e: unknown) => e);
    expect(err).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    expect((err as Error).message).toContain('"Zentrale API"');
    expect((err as Error).message).toContain('Data access');
    expect(err).toMatchObject({
      messageKey: 'serverErrors.servicesConnectorGrants.httpNamedNotGranted',
      messageParams: { name: 'Zentrale API' },
    });
    // The check queries exactly this app and exactly this connector — in the HTTP column.
    const [sql, params] = queryMock.mock.calls[1]!;
    expect(String(sql)).toContain('application_connector_grant');
    expect(String(sql)).toContain('http_connector_id = $2');
    expect(params).toEqual([7, 3]);
  });

  it('lets the app through once the grant exists', async () => {
    queryMock.mockResolvedValueOnce(found(GLOBAL_HTTP)).mockResolvedValueOnce(granted());
    const conn = await loadHttpConnector(7, 3);
    expect(conn.id).toBe(3);
  });

  it('refuses again after the grant was revoked (checked on every load)', async () => {
    queryMock
      .mockResolvedValueOnce(found(GLOBAL_HTTP))
      .mockResolvedValueOnce(granted())
      .mockResolvedValueOnce(found(GLOBAL_HTTP))
      .mockResolvedValueOnce(notGranted());
    await expect(loadHttpConnector(7, 3)).resolves.toMatchObject({ id: 3 });
    await expect(loadHttpConnector(7, 3)).rejects.toMatchObject({ statusCode: 403 });
  });

  it('never asks for a grant for the app’s own connector', async () => {
    queryMock.mockResolvedValueOnce(found({ ...GLOBAL_HTTP, app_id: 7 }));
    await expect(loadHttpConnector(7, 3)).resolves.toMatchObject({ id: 3 });
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('never asks for a grant without an app (instance-wide workflow step)', async () => {
    queryMock.mockResolvedValueOnce(found(GLOBAL_HTTP));
    await expect(loadHttpConnector(null, 3)).resolves.toMatchObject({ id: 3 });
    expect(queryMock).toHaveBeenCalledTimes(1);
  });
});

describe('Datenbank-Connector: Freigabe', () => {
  it('refuses a global connector without grant before any driver is touched', async () => {
    queryMock.mockResolvedValueOnce(found(GLOBAL_DB)).mockResolvedValueOnce(notGranted());
    await expect(queryConnector(7, 5, 'SELECT 1', [])).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
    const [sql, params] = queryMock.mock.calls[1]!;
    expect(String(sql)).toContain('db_connector_id = $2');
    expect(params).toEqual([7, 5]);
    // No third access (secret, driver): the rejection comes before the connection.
    expect(queryMock).toHaveBeenCalledTimes(2);
  });

  it('passes the grant check when granted (fails later only at the fake driver)', async () => {
    queryMock.mockResolvedValueOnce(found(GLOBAL_DB)).mockResolvedValueOnce(granted());
    const err = await queryConnector(7, 5, 'SELECT 1', []).catch((e: unknown) => e);
    expect(err).not.toMatchObject({ statusCode: 403 });
  });
});

describe('Import/Rückgabe legt Freigaben für die Nutzung an', () => {
  it('calls the same SQL function the migration uses', async () => {
    const db = { query: vi.fn().mockResolvedValue({ rows: [{ n: 2 }], rowCount: 1 }) };
    expect(await grantUsedGlobalConnectors(db, 9, 'Import (admin)')).toBe(2);
    expect(String(db.query.mock.calls[0]![0])).toContain('app.globale_connectoren_freigeben');
    expect(db.query.mock.calls[0]![1]).toEqual([9, 'Import (admin)']);
  });
});
