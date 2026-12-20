/**
 * Pluggable storage provider for the **bytes** of server-side resources (R5). The metadata stays
 * in `application_resource` (DB); only the storage of the bytes is exchangeable — disk (default) or an
 * S3-compatible object store (MinIO/AWS S3) for on-prem installations. Plugin architecture analogous
 * to the connector/secrets/auth registry: a new storage is data (`registerStorageProvider`),
 * not a special case in `resource-storage.ts`.
 *
 * The key space is always app-scoped (`appId` + `storedName`); the provider maps that onto its
 * storage (disk: `<root>/<appId>/<storedName>`, S3: object key `<appId>/<storedName>`).
 */
export interface StorageProvider {
  /** Store bytes under (appId, storedName) (overwrites on collision — storedName is a UUID). */
  put(appId: number, storedName: string, bytes: Buffer): Promise<void>;
  /** Read bytes; throws if the object is missing. */
  get(appId: number, storedName: string): Promise<Buffer>;
  /** Delete an object; tolerates a missing object (idempotent). */
  delete(appId: number, storedName: string): Promise<void>;
  /** Remove all objects of an app (app hard delete); tolerates "nothing there". */
  deleteApp(appId: number): Promise<void>;
}
