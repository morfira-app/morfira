import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { queryConnector } = await import('../services/connectors/index.js');
const { loadHttpConnector } = await import('../services/http-connectors/index.js');
const { resolveSecret } = await import('../services/secrets/index.js');
const { encryptSecret } = await import('../services/secrets/crypto.js');

/**
 * Cross-app (global) connections, migration 107: `app_id IS NULL` means "belongs to no app, applies
 * to all". What is tested is the seam where that is decided — not the administration but the runtime
 * **resolution**: Does an app see the central connection? Does it not see another app's? And in
 * which secret store does a global connection look for its password?
 */

/** Captures the SQL of the most recent access so that the scope filter can be checked. */
function lastCall(): { sql: string; params: unknown[] } {
  const call = queryMock.mock.calls.at(-1)!;
  return { sql: String(call[0]), params: (call[1] ?? []) as unknown[] };
}

beforeEach(() => {
  queryMock.mockReset();
  process.env['SECRETS_KEY'] = 'unit-master-key';
});

describe('SQL-Connector: Sichtbarkeit', () => {
  it('lets an app use its own AND the global connectors', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          app_id: null,
          type: 'postgres',
          config: { host: 'h', database: 'd' },
          secret_ref: null,
        },
      ],
      rowCount: 1,
    });
    queryMock.mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 }); // Freigabe (ADR 0222)
    // The driver is called after loading — here the failure is enough, the scope has been checked.
    await queryConnector(7, 5, 'SELECT 1', []).catch(() => undefined);
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(String(sql)).toContain('app_id = $2 OR app_id IS NULL');
    expect(params).toEqual([5, 7]);
  });

  it('does not reach a connector that belongs to another app', async () => {
    // The scope filter is part of the query: Another app's row does not even come back.
    queryMock.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    await expect(queryConnector(7, 99, 'SELECT 1', [])).rejects.toMatchObject({
      statusCode: 404,
      code: 'CONNECTOR_NOT_FOUND',
    });
  });
});

describe('HTTP-Connector: Sichtbarkeit', () => {
  it('resolves a global HTTP connector from within an app', async () => {
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 3,
          app_id: null,
          name: 'Zentrale API',
          config: { baseUrl: 'https://api.test' },
          is_active: true,
        },
      ],
      rowCount: 1,
    });
    queryMock.mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 }); // Freigabe (ADR 0222)
    const conn = await loadHttpConnector(7, 3);
    expect(conn.appId).toBeNull();
    expect(String(queryMock.mock.calls[0]![0])).toContain('app_id = $2 OR app_id IS NULL');
  });
});

describe('Geheimnisse: welcher Bestand gilt', () => {
  it('prefers the app secret over a global one of the same name', async () => {
    // An app may deliberately replace a central connection with its own — but must never end up
    // silently on someone else's. That is decided by the sort order in the query.
    queryMock.mockResolvedValueOnce({
      rows: [{ ciphertext: encryptSecret('app-value', 'unit-master-key') }],
      rowCount: 1,
    });
    expect(await resolveSecret('db:shared_key', { appId: 7 })).toBe('app-value');
    const { sql, params } = lastCall();
    expect(sql).toContain('ORDER BY (app_id IS NULL)');
    expect(params).toEqual([7, 'shared_key']);
  });

  it('resolves a global connector’s secret against the global store, not the calling app’s', async () => {
    // Otherwise the password of a central connection would depend on which app happens to use it —
    // the same connection would deliver a different result per caller.
    queryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 5,
          app_id: null,
          type: 'postgres',
          config: { host: 'h', database: 'd' },
          secret_ref: 'db:central_pw',
        },
      ],
      rowCount: 1,
    });
    queryMock.mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 }); // Freigabe (ADR 0222)
    queryMock.mockResolvedValueOnce({
      rows: [{ ciphertext: encryptSecret('central', 'unit-master-key') }],
      rowCount: 1,
    });
    await queryConnector(7, 5, 'SELECT 1', []).catch(() => undefined);
    const secretCall = queryMock.mock.calls[2]!;
    expect((secretCall[1] as unknown[])[0]).toBeNull(); // global store, not app 7
  });
});
