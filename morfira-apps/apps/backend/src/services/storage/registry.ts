import { AppError } from '../../middleware/error-handler.js';
import type { StorageProvider } from './types.js';

/**
 * Storage provider registry (plugin architecture analogous to the connector/secrets/auth/LLM registry).
 * A new storage is data: `registerStorageProvider(type, provider)` + selection via the
 * `STORAGE_PROVIDER` env (default `local`) — no `if (provider === …)` in `resource-storage.ts`.
 */
const providers = new Map<string, StorageProvider>();

export function registerStorageProvider(type: string, provider: StorageProvider): void {
  providers.set(type, provider);
}

export function getStorageProvider(type: string): StorageProvider | undefined {
  return providers.get(type);
}

/** Active provider type — data/env, default `local` (disk storage). */
export function activeStorageProviderType(): string {
  return process.env['STORAGE_PROVIDER'] ?? 'local';
}

export function getActiveStorageProvider(): StorageProvider {
  const type = activeStorageProviderType();
  const provider = providers.get(type);
  if (!provider) {
    throw new AppError(500, 'INTERNAL_ERROR', `Unknown storage provider '${type}'`);
  }
  return provider;
}
