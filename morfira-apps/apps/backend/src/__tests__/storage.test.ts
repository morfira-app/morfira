import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  registerStorageProvider,
  getActiveStorageProvider,
  activeStorageProviderType,
} from '../services/storage/registry.js';
import type { StorageProvider } from '../services/storage/types.js';
import { localStorageProvider } from '../services/storage/providers/local.js';
import { collectStartupIssues } from '../services/startup-checks.js';

const noopProvider: StorageProvider = {
  put: () => Promise.resolve(),
  get: () => Promise.resolve(Buffer.alloc(0)),
  delete: () => Promise.resolve(),
  deleteApp: () => Promise.resolve(),
};

describe('storage registry (Seam)', () => {
  afterEach(() => {
    delete process.env['STORAGE_PROVIDER'];
  });

  it('defaults to the local (disk) provider', () => {
    expect(activeStorageProviderType()).toBe('local');
    expect(getActiveStorageProvider()).toBe(localStorageProvider);
  });

  it('selects a registered provider by STORAGE_PROVIDER', () => {
    registerStorageProvider('fake-test', noopProvider);
    process.env['STORAGE_PROVIDER'] = 'fake-test';
    expect(getActiveStorageProvider()).toBe(noopProvider);
  });

  it('throws on an unknown provider', () => {
    process.env['STORAGE_PROVIDER'] = 'does-not-exist';
    expect(() => getActiveStorageProvider()).toThrow();
  });
});

describe('local storage provider (disk) round-trip', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'morfira-storage-'));
    process.env['RESOURCES_DIR'] = dir;
  });
  afterEach(async () => {
    delete process.env['RESOURCES_DIR'];
    await rm(dir, { recursive: true, force: true });
  });

  it('puts, gets, deletes and deletes-app the bytes', async () => {
    const bytes = Buffer.from('hello world');
    await localStorageProvider.put(7, 'a.txt', bytes);
    expect(await localStorageProvider.get(7, 'a.txt')).toEqual(bytes);

    await localStorageProvider.delete(7, 'a.txt');
    await expect(localStorageProvider.get(7, 'a.txt')).rejects.toThrow();

    await localStorageProvider.put(7, 'b.txt', bytes);
    await localStorageProvider.deleteApp(7);
    await expect(localStorageProvider.get(7, 'b.txt')).rejects.toThrow();
  });

  it('delete tolerates a missing object (idempotent)', async () => {
    await expect(localStorageProvider.delete(99, 'missing.txt')).resolves.toBeUndefined();
  });
});

describe('startup guard: s3 storage config', () => {
  const baseEnv = {
    NODE_ENV: 'production',
    JWT_SECRET: 'j'.repeat(40),
    COOKIE_SECRET: 'c'.repeat(40),
    CORS_ORIGIN: 'https://app.example.com',
  };

  it('flags missing S3 config when STORAGE_PROVIDER=s3', () => {
    const issues = collectStartupIssues({
      env: { ...baseEnv, STORAGE_PROVIDER: 's3' },
      authProviders: [{ type: 'oidc', configured: true }],
    });
    expect(issues.some((i) => i.includes('S3_ENDPOINT'))).toBe(true);
    expect(issues.some((i) => i.includes('S3_SECRET_KEY'))).toBe(true);
  });

  it('passes when STORAGE_PROVIDER=s3 is fully configured', () => {
    const issues = collectStartupIssues({
      env: {
        ...baseEnv,
        STORAGE_PROVIDER: 's3',
        S3_ENDPOINT: 'minio.example.com',
        S3_BUCKET: 'resources',
        S3_ACCESS_KEY: 'key',
        S3_SECRET_KEY: 'secret',
      },
      authProviders: [{ type: 'oidc', configured: true }],
    });
    expect(issues).toEqual([]);
  });
});
