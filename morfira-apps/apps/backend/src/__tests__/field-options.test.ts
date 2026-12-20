import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Option values of a form field from its own data source (A7).
 *
 * The most important promise is in the second test: **the source comes from the stored
 * configuration, never from the request.** A route that accepts an arbitrary data source from the client
 * would be an open SQL/HTTP access with the server's rights — the same class as
 * audit finding S-15. So not only the result is checked, but **what**
 * `runDataSourceQuery` was called with.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const runQuelle = vi.fn();
vi.mock('../services/data-source.js', () => ({
  runDataSourceQuery: runQuelle,
  runPagedDataSourceQuery: vi.fn(),
  runDistinctValuesQuery: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['admin'],
  isAdmin: true,
  isSuperAdmin: false,
});

const ECHTE_QUELLE = {
  type: 'api',
  _httpConnectorName: 'core-admin',
  endpoint: '/api/v1/admin/models',
  method: 'GET',
};

/** The element as it is in the database. */
function elementMitQuelle(feldQuelle: Record<string, unknown> | null) {
  return {
    id: 9,
    page_id: 2,
    element_type: 'record-form',
    config: {
      fields: [
        { name: 'name', type: 'text' },
        { name: 'model', type: 'select', ...(feldQuelle ? { optionsSource: feldQuelle } : {}) },
      ],
    },
    data_source: null,
  };
}

function dbMitElement(el: unknown) {
  queryMock.mockImplementation((sql: string) => {
    if (/application_page_element/i.test(sql)) return Promise.resolve({ rows: [el], rowCount: 1 });
    return Promise.resolve({ rows: [], rowCount: 0 });
  });
}

const holen = (body: Record<string, unknown>) =>
  request(app)
    .post('/api/apps/3/pages/2/elements/9/field-options')
    .set('Authorization', `Bearer ${token}`)
    .send(body);

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  runQuelle.mockReset().mockResolvedValue({ rows: [] });
});

describe('POST …/elements/:id/field-options', () => {
  it('verlangt eine Anmeldung', async () => {
    const res = await request(app)
      .post('/api/apps/3/pages/2/elements/9/field-options')
      .send({ field: 'model' });
    expect(res.status).toBe(401);
  });

  it('liefert die Optionen der hinterlegten Quelle', async () => {
    dbMitElement(
      elementMitQuelle({ source: ECHTE_QUELLE, valueField: 'name', labelField: 'label' })
    );
    runQuelle.mockResolvedValue({
      rows: [
        { name: 'gpt-4o', label: 'GPT-4o' },
        { name: 'claude-opus', label: 'Claude Opus' },
      ],
    });
    const res = await holen({ field: 'model' });
    expect(res.status).toBe(200);
    expect(res.body.data.options).toEqual([
      { value: 'gpt-4o', label: 'GPT-4o' },
      { value: 'claude-opus', label: 'Claude Opus' },
    ]);
  });

  it('ignoriert eine Quelle aus der Anfrage — sie kommt aus der Konfiguration', async () => {
    dbMitElement(elementMitQuelle({ source: ECHTE_QUELLE, valueField: 'name' }));
    const untergeschoben = { type: 'sql', query: 'SELECT * FROM app.instance_setting' };
    await holen({ field: 'model', optionsSource: { source: untergeschoben }, source: untergeschoben });

    expect(runQuelle).toHaveBeenCalledTimes(1);
    const [quelle] = runQuelle.mock.calls[0] as [Record<string, unknown>];
    expect(quelle, 'ausgeführt wird, was gespeichert ist').toEqual(ECHTE_QUELLE);
    expect(JSON.stringify(quelle)).not.toContain('instance_setting');
  });

  it('läuft read-only — der Vorgabewert wird nicht abgeschaltet', async () => {
    dbMitElement(elementMitQuelle({ source: ECHTE_QUELLE, valueField: 'name' }));
    await holen({ field: 'model' });
    // Signature: (dataSource, context, isAdmin, collectDebug?, enforceReadOnly?) — the call
    // must not set `enforceReadOnly` to `false` (rule 21a).
    const args = runQuelle.mock.calls[0] as unknown[];
    expect(args[4], 'enforceReadOnly bleibt bei der Vorgabe').toBeUndefined();
  });

  it('weist ein Feld ohne eigene Quelle ab, statt still nichts zu liefern', async () => {
    dbMitElement(elementMitQuelle({ ref: 'modelle', valueField: 'name' }));
    const res = await holen({ field: 'model' });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('optionsSource.source');
  });

  it('verlangt einen Feldnamen', async () => {
    dbMitElement(elementMitQuelle({ source: ECHTE_QUELLE, valueField: 'name' }));
    expect((await holen({})).status).toBe(400);
  });

  it('lässt doppelte Werte zusammenfallen und nimmt die Beschriftung des ersten', async () => {
    dbMitElement(elementMitQuelle({ source: ECHTE_QUELLE, valueField: 'name', labelField: 'label' }));
    runQuelle.mockResolvedValue({
      rows: [
        { name: 'a', label: 'Erste' },
        { name: 'a', label: 'Zweite' },
        { name: 'b', label: 'B' },
      ],
    });
    const res = await holen({ field: 'model' });
    expect(res.body.data.options).toEqual([
      { value: 'a', label: 'Erste' },
      { value: 'b', label: 'B' },
    ]);
  });

  it('überspringt Zeilen ohne Wert, statt leere Einträge anzubieten', async () => {
    dbMitElement(elementMitQuelle({ source: ECHTE_QUELLE, valueField: 'name' }));
    runQuelle.mockResolvedValue({ rows: [{ name: null }, { andere: 1 }, { name: 'da' }] });
    const res = await holen({ field: 'model' });
    expect(res.body.data.options).toEqual([{ value: 'da', label: 'da' }]);
  });

  it('kappt eine übergroße Liste und sagt es', async () => {
    dbMitElement(elementMitQuelle({ source: ECHTE_QUELLE, valueField: 'name' }));
    runQuelle.mockResolvedValue({
      rows: Array.from({ length: 900 }, (_, i) => ({ name: `m${i}` })),
    });
    const res = await holen({ field: 'model' });
    expect(res.body.data.options).toHaveLength(500);
    expect(res.body.data.truncated).toBe(true);
  });
});
