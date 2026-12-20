import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { HttpConnectorConfig } from '@morfira/zod-schemas';

/**
 * Secrets stay in the connector (ADR 0164).
 *
 * Three properties that each looked harmless added up to a leak: an absolute address in the path
 * replaced the connector's base (the credentials traveled along), the path went through secret
 * resolution, and an `env:` reference read any environment variable. Each property is checked on its
 * own — and against what would actually be sent (`fetch`).
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { queryHttpConnector, requestHttpConnectorJson } = await import(
  '../services/http-connectors/service.js'
);
const { resolveSecret } = await import('../services/secrets/service.js');
const { runHttpStep } = await import('../services/http-step.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { response } = await import('./helpers/http-response.js');

const WERT = 'wert-der-nicht-reisen-darf';
const TOKEN = 'connector-token-123';
const BASIS = 'https://93.184.216.34';

const ENV_KEYS = ['APP_SECRET_PROBE', 'APP_SECRET_TOKEN', 'SECRET_ENV_ALLOW', 'ANDERE_VARIABLE'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env['APP_SECRET_PROBE'] = WERT;
  process.env['APP_SECRET_TOKEN'] = TOKEN;
  delete process.env['SECRET_ENV_ALLOW'];
  queryMock.mockReset();
  vi.restoreAllMocks();
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
});

/** A connector with a bearer token from the store — the descriptor may carry secrets. */
function connector() {
  const config: HttpConnectorConfig = {
    baseUrl: BASIS,
    auth: { kind: 'bearer', tokenRef: '${secret:env:APP_SECRET_TOKEN}' },
  };
  queryMock.mockResolvedValue({
    rows: [{ id: 1, app_id: 1, name: 'c', config, is_active: true }],
  });
}

function fetchStub() {
  const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: '[]' }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('MCP-Brücke: der Pfad kommt vom Aufrufer', () => {
  it('löst im Pfad keine Geheimnisse auf — nur im Deskriptor', async () => {
    connector();
    const fetchMock = fetchStub();
    await queryHttpConnector(1, 1, { path: '/suche?q=${secret:env:APP_SECRET_PROBE}' });

    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(String(url)).not.toContain(WERT);
    expect(init.headers['Authorization'], 'der Deskriptor wird weiter aufgelöst').toBe(
      `Bearer ${TOKEN}`
    );
  });

  it('schickt die Zugangsdaten nie an einen fremden Host', async () => {
    connector();
    const fetchMock = fetchStub();
    await expect(
      queryHttpConnector(1, 1, { path: 'https://andere-adresse.example/x' })
    ).rejects.toThrow(/own host/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('erlaubt eine absolute Adresse auf dem eigenen Host (Blättern mit next-Link)', async () => {
    connector();
    const fetchMock = fetchStub();
    await queryHttpConnector(1, 1, { path: `${BASIS}/items?page=2` });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${BASIS}/items?page=2`);
  });
});

describe('JSON-Aufruf: auch PUT und DELETE (Notizbuch, ADR 0380)', () => {
  it('PUT schickt den Körper mit, DELETE keinen — beide mit der Anmeldung des Deskriptors', async () => {
    connector();
    const fetchMock = vi.fn((_url: string, _init: unknown) =>
      Promise.resolve(response({ status: 200, body: '{}' }))
    );
    vi.stubGlobal('fetch', fetchMock);
    await requestHttpConnectorJson(1, 1, { method: 'PUT', path: '/notes/1', body: { body_md: 'x' } });
    await requestHttpConnectorJson(1, 1, { method: 'DELETE', path: '/notes/1' });

    type Init = { method: string; headers: Record<string, string>; body?: string };
    const [putUrl, put] = fetchMock.mock.calls[0] as [string, Init];
    const [, del] = fetchMock.mock.calls[1] as [string, Init];
    expect(String(putUrl)).toBe(`${BASIS}/notes/1`);
    expect(put.method).toBe('PUT');
    expect(JSON.parse(put.body ?? '')).toEqual({ body_md: 'x' });
    expect(put.headers['Content-Type']).toBe('application/json');
    expect(put.headers['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(del.method).toBe('DELETE');
    expect(del.body).toBeUndefined();
    expect(del.headers['Authorization']).toBe(`Bearer ${TOKEN}`);
  });
});

describe('HTTP-Schritt: kein zweiter Durchlauf über einen eingesetzten Wert', () => {
  it('löst ein Geheimnis nicht auf, das erst über eine Variable in den Pfad kam', async () => {
    connector();
    const fetchMock = vi.fn().mockResolvedValue(response({ status: 200, body: 'ok' }));
    vi.stubGlobal('fetch', fetchMock);

    const context = buildSystemContextTree({ appId: 1, username: 'tester', isAdmin: true });
    // The value comes from a webhook, a mail, a form — not from the configuration.
    context.vars = { betreff: '${secret:env:APP_SECRET_PROBE}' };
    await runHttpStep(
      { method: 'GET', url: '/suche?q=${vars.betreff}', httpConnectorId: 1 },
      { context, isAdmin: true, appId: 1, signal: undefined }
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(String(url)).not.toContain(WERT);
    expect(init.headers['Authorization']).toBe(`Bearer ${TOKEN}`);
  });
});

describe('env-Verweise: nur freigegebene Variablen', () => {
  it('liest APP_SECRET_* und die Verweise des Produkts', async () => {
    await expect(resolveSecret('env:APP_SECRET_PROBE')).resolves.toBe(WERT);
    process.env['ANDERE_VARIABLE'] = 'x';
    await expect(resolveSecret('env:ANDERE_VARIABLE')).rejects.toThrow(/not released/);
  });

  it('liest, was der Betreiber ausdrücklich freigibt', async () => {
    process.env['ANDERE_VARIABLE'] = 'freigegeben';
    process.env['SECRET_ENV_ALLOW'] = 'ETWAS, ANDERE_VARIABLE';
    await expect(resolveSecret('env:ANDERE_VARIABLE')).resolves.toBe('freigegeben');
  });

  it('liest die Kernschlüssel der Instanz nie — auch nicht nach Freigabe', async () => {
    process.env['SECRET_ENV_ALLOW'] =
      'JWT_SECRET,SECRETS_KEY,DATABASE_URL,READ_DATABASE_URL,BACKUP_DATABASE_URL';
    // Since ADR 0207, READ_/BACKUP_DATABASE_URL carry their own passwords (reader, backup).
    for (const key of [
      'JWT_SECRET',
      'SECRETS_KEY',
      'DATABASE_URL',
      'READ_DATABASE_URL',
      'BACKUP_DATABASE_URL',
      'COOKIE_SECRET',
    ]) {
      await expect(resolveSecret(`env:${key}`), key).rejects.toThrow(/not released/);
    }
    // The prefixless legacy reference (formerly `secret_env_key`) also goes through the same bolt.
    await expect(resolveSecret('JWT_SECRET')).rejects.toThrow(/not released/);
  });
});
