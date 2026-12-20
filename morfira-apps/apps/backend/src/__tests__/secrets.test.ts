import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const queryMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { encryptSecret, decryptSecret } = await import('../services/secrets/crypto.js');
const { parseSecretRef, resolveSecret } = await import('../services/secrets/service.js');
const { readEnvSecret } = await import('../services/secrets/providers/env.js');

describe('parseSecretRef', () => {
  it('parses scheme-prefixed refs', () => {
    expect(parseSecretRef('env:FOO')).toEqual({ provider: 'env', key: 'FOO' });
    expect(parseSecretRef('db:bar')).toEqual({ provider: 'db', key: 'bar' });
  });

  it('treats a bare string as a legacy env reference', () => {
    expect(parseSecretRef('LEGACY_ENV_KEY')).toEqual({ provider: 'env', key: 'LEGACY_ENV_KEY' });
  });

  it('falls back to env (full string) for an unknown scheme', () => {
    expect(parseSecretRef('vault:foo')).toEqual({ provider: 'env', key: 'vault:foo' });
  });
});

describe('crypto round-trip (AES-256-GCM)', () => {
  it('decrypts what it encrypted', () => {
    const ct = encryptSecret('s3cr3t-value', 'master-pass');
    expect(ct).not.toContain('s3cr3t-value');
    expect(decryptSecret(ct, 'master-pass')).toBe('s3cr3t-value');
  });

  it('fails to decrypt with the wrong master key', () => {
    const ct = encryptSecret('x', 'key-a');
    expect(() => decryptSecret(ct, 'key-b')).toThrow();
  });
});

describe('readEnvSecret (env provider)', () => {
  it('reads non-empty env values, undefined otherwise', () => {
    process.env['SEC_TEST_ENV'] = 'val';
    expect(readEnvSecret('SEC_TEST_ENV')).toBe('val');
    expect(readEnvSecret('SEC_DOES_NOT_EXIST')).toBeUndefined();
    delete process.env['SEC_TEST_ENV'];
  });
});

describe('resolveSecret', () => {
  beforeEach(() => queryMock.mockReset());
  afterEach(() => {
    delete process.env['SEC_RESOLVE_ENV'];
    delete process.env['SECRETS_KEY'];
  });

  it('returns undefined for an empty ref', async () => {
    expect(await resolveSecret(null)).toBeUndefined();
    expect(await resolveSecret('')).toBeUndefined();
  });

  it('resolves an env ref through the env provider', async () => {
    // Only released names (ADR 0164) — `APP_SECRET_*` is the default for own entries.
    process.env['APP_SECRET_SEC_RESOLVE_ENV'] = 'from-env';
    expect(await resolveSecret('env:APP_SECRET_SEC_RESOLVE_ENV')).toBe('from-env');
    expect(await resolveSecret('APP_SECRET_SEC_RESOLVE_ENV')).toBe('from-env'); // bare = env
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('resolves a db ref by decrypting the stored ciphertext', async () => {
    process.env['SECRETS_KEY'] = 'unit-master-key';
    const ciphertext = encryptSecret('db-secret', 'unit-master-key');
    queryMock.mockResolvedValueOnce({ rows: [{ ciphertext }] });

    const value = await resolveSecret('db:my_pw', { appId: 7 });

    expect(value).toBe('db-secret');
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain('application_secret');
    expect(params).toEqual([7, 'my_pw']);
  });

  it('falls back to the global secret store when no appId is given (Mig. 107)', async () => {
    // Without an app there is only the global stock — the cross-cutting connections use it.
    // Before migration 107 this case blanket-returned `undefined`, and a global data source could
    // never have resolved its password.
    process.env['SECRETS_KEY'] = 'unit-master-key';
    queryMock.mockResolvedValueOnce({
      rows: [{ ciphertext: encryptSecret('global-secret', 'unit-master-key') }],
      rowCount: 1,
    });
    expect(await resolveSecret('db:my_pw')).toBe('global-secret');
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(sql).toContain('app_id IS NULL');
    expect(params).toEqual([null, 'my_pw']);
  });
});
