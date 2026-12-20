import { mkdir, readFile, writeFile, unlink, rm } from 'node:fs/promises';
import path from 'node:path';
import { registerStorageProvider } from '../registry.js';
import type { StorageProvider } from '../types.js';

/**
 * Disk storage provider (default). Stores the bytes under `RESOURCES_DIR` in an app-scoped
 * subfolder — the previous behavior of `resource-storage.ts` (R5), now as an exchangeable
 * provider. An NFS/SAN store needs no provider of its own: just point `RESOURCES_DIR` at the
 * mounted path.
 */
/** Root of the on-disk resources — also used by the backup service (ADR 0046) as a backup source. */
export function resourcesRoot(): string {
  return process.env['RESOURCES_DIR'] ?? path.resolve(process.cwd(), 'data', 'resources');
}

/** Absolute path of a stored object, secured against path traversal in `storedName`. */
export function resourcePath(appId: number, storedName: string): string {
  const base = path.join(resourcesRoot(), String(appId));
  return path.join(base, path.basename(storedName)); // basename strips any traversal
}

export const localStorageProvider: StorageProvider = {
  async put(appId, storedName, bytes) {
    await mkdir(path.join(resourcesRoot(), String(appId)), { recursive: true });
    await writeFile(resourcePath(appId, storedName), bytes);
  },
  get(appId, storedName) {
    return readFile(resourcePath(appId, storedName));
  },
  async delete(appId, storedName) {
    await unlink(resourcePath(appId, storedName)).catch(() => undefined); // tolerate a missing file
  },
  async deleteApp(appId) {
    const dir = path.join(resourcesRoot(), String(appId));
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  },
};

registerStorageProvider('local', localStorageProvider);
