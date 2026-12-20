import path from 'node:path';
import type { Client as MinioClient, ClientOptions } from 'minio';
import { AppError } from '../../../middleware/error-handler.js';
import { readEnvSecret } from '../../secrets/index.js';
import { registerStorageProvider } from '../registry.js';
import type { StorageProvider } from '../types.js';

/**
 * S3-compatible storage provider (MinIO/AWS S3) for on-prem object storage. Non-secret connection
 * parameters are env (`S3_ENDPOINT`/`S3_BUCKET`/`S3_PORT`/`S3_USE_SSL`/`S3_REGION`/`S3_PATH_STYLE`,
 * plus `S3_ACCESS_KEY`); the **secret** key comes via the secrets seam (`S3_SECRET_KEY`,
 * analogous to the OIDC client secret). The `minio` client is loaded **lazily** and built once —
 * `local` deployments never pull in the library at runtime.
 *
 * The bucket must exist beforehand (operator setup) — the provider does not create a bucket (no
 * makeBucket rights needed). The object key is app-scoped: `<appId>/<storedName>`.
 */
interface S3Config {
  endPoint: string;
  port?: number;
  useSSL: boolean;
  accessKey: string;
  secretKey: string;
  region?: string;
  pathStyle: boolean;
  bucket: string;
}

function readConfig(): S3Config | null {
  const endPoint = process.env['S3_ENDPOINT'];
  const bucket = process.env['S3_BUCKET'];
  const accessKey = process.env['S3_ACCESS_KEY'];
  const secretKey = readEnvSecret('S3_SECRET_KEY');
  if (!endPoint || !bucket || !accessKey || !secretKey) return null;

  const cfg: S3Config = {
    endPoint,
    useSSL: process.env['S3_USE_SSL'] !== 'false', // default true; explicitly 'false' for http (dev MinIO)
    accessKey,
    secretKey,
    pathStyle: process.env['S3_PATH_STYLE'] !== 'false', // default path style (MinIO); 'false' = virtual host (AWS)
    bucket,
  };
  const port = process.env['S3_PORT'];
  if (port) cfg.port = Number(port);
  const region = process.env['S3_REGION'];
  if (region) cfg.region = region;
  return cfg;
}

let cached: { client: MinioClient; bucket: string } | null = null;

async function connect(): Promise<{ client: MinioClient; bucket: string }> {
  if (cached) return cached;
  const cfg = readConfig();
  if (!cfg) {
    throw new AppError(
      500,
      'INTERNAL_ERROR',
      'S3 storage is not configured (S3_ENDPOINT/S3_BUCKET/S3_ACCESS_KEY/S3_SECRET_KEY)'
    );
  }
  const { Client } = await import('minio');
  const opts: ClientOptions = {
    endPoint: cfg.endPoint,
    useSSL: cfg.useSSL,
    accessKey: cfg.accessKey,
    secretKey: cfg.secretKey,
    pathStyle: cfg.pathStyle,
  };
  if (cfg.port !== undefined) opts.port = cfg.port;
  if (cfg.region !== undefined) opts.region = cfg.region;
  cached = { client: new Client(opts), bucket: cfg.bucket };
  return cached;
}

/** App-scoped object key; `basename` removes any traversal from `storedName`. */
function objectKey(appId: number, storedName: string): string {
  return `${appId}/${path.basename(storedName)}`;
}

export const s3StorageProvider: StorageProvider = {
  async put(appId, storedName, bytes) {
    const { client, bucket } = await connect();
    await client.putObject(bucket, objectKey(appId, storedName), bytes);
  },
  async get(appId, storedName) {
    const { client, bucket } = await connect();
    const stream = await client.getObject(bucket, objectKey(appId, storedName));
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  },
  async delete(appId, storedName) {
    const { client, bucket } = await connect();
    await client.removeObject(bucket, objectKey(appId, storedName)).catch(() => undefined);
  },
  async deleteApp(appId) {
    const { client, bucket } = await connect();
    const names: string[] = [];
    const stream = client.listObjectsV2(bucket, `${appId}/`, true);
    for await (const obj of stream) {
      const name = (obj as { name?: string }).name;
      if (name) names.push(name);
    }
    if (names.length) await client.removeObjects(bucket, names);
  },
};

registerStorageProvider('s3', s3StorageProvider);
