import { createHash, randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { getActiveStorageProvider } from './storage/registry.js';
import './storage/providers/local.js'; // registers the disk provider (default)
import './storage/providers/s3.js'; // registers the S3/MinIO provider

/**
 * Server-side resource (image/file) storage (R5). Metadata lives in `application_resource`; the
 * **bytes** go through the pluggable storage provider (`services/storage/`, `STORAGE_PROVIDER`-Env —
 * `local` disk by default, `s3` for an S3-compatible object store). This module keeps the pure
 * upload helpers (MIME allowlists, traversal-safe names — unit-tested) and a thin IO facade that
 * delegates to the active provider, so all callers stay unchanged regardless of the backend.
 */

/** Allowed upload MIME types → canonical extension. Images only in v1 (logos, element images). */
const MIME_EXT: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/webp': '.webp',
};

export const MAX_RESOURCE_BYTES = 10 * 1024 * 1024; // 10 MB

export function isAllowedMime(mime: string): boolean {
  return Object.prototype.hasOwnProperty.call(MIME_EXT, mime);
}

export function extForMime(mime: string): string {
  return MIME_EXT[mime] ?? '';
}

/** A collision-free, traversal-safe on-disk name: `<uuid><ext>`. The original name is metadata only. */
/**
 * The deliverable address of a resource — via the **unguessable** storage name, not via the
 * sequential `id` (audit S-03). One place, so that all three upload paths deliver the same shape
 * and a future change does not have to search three places.
 */
export function resourceUrl(appId: number, storedName: string): string {
  return `/api/resources/${appId}/by-name/${storedName}`;
}

export function safeStoredName(mime: string): string {
  return `${randomUUID()}${extForMime(mime)}`;
}

/**
 * MIME → extension for **system-generated** export artifacts (`save_resource` step). Kept separate
 * from the user-upload whitelist (`MIME_EXT`/`isAllowedMime`): these types are produced internally by
 * export steps, so they never widen what a user may upload (uploads stay images-only).
 */
const ARTIFACT_MIME_EXT: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/csv': '.csv',
  'application/json': '.json',
  'text/plain': '.txt',
};

/**
 * XML — the carrier of the e-invoice (XRechnung, the XML half of ZUGFeRD). Mail clients send it
 * as `application/xml` or `text/xml`; both mean the same. Since 1 Jan 2025 every company must be able to
 * **receive** e-invoices, and until ADR 0312 exactly this type silently fell through at intake.
 */
const XML_MIME_EXT: Record<string, string> = {
  'application/xml': '.xml',
  'text/xml': '.xml',
};

/** Canonical extension for a stored artifact MIME (images included), or '' if unknown. */
export function extForArtifactMime(mime: string): string {
  return MIME_EXT[mime] ?? ARTIFACT_MIME_EXT[mime] ?? ATTACHMENT_MIME_EXT[mime] ?? '';
}

/** Traversal-safe on-disk name for a generated artifact: `<uuid><ext>`. */
export function safeArtifactName(mime: string): string {
  return `${randomUUID()}${extForArtifactMime(mime)}`;
}

/**
 * Whitelist for **end-user uploads** via the `file-upload` element (A2): images + common
 * document types. Deliberately broader than the image whitelist of the admin logo upload (`MIME_EXT`), but
 * narrowly outlined — no freely chosen type. `application/json` is missing on purpose: the global
 * `express.json` parser would intercept such bodies before the raw parser takes effect (CSV/TXT cover
 * textual data). Executable/HTML types stay out.
 */
const ATTACHMENT_MIME_EXT: Record<string, string> = {
  ...MIME_EXT,
  'application/pdf': '.pdf',
  'text/csv': '.csv',
  'text/plain': '.txt',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/msword': '.doc',
  'application/vnd.ms-excel': '.xls',
  ...XML_MIME_EXT,
};

export function isAllowedAttachmentMime(mime: string): boolean {
  return Object.prototype.hasOwnProperty.call(ATTACHMENT_MIME_EXT, mime);
}

/** Extension → type of the allowed attachments (the first type per extension wins: `.xml` → `application/xml`). */
const EXT_ATTACHMENT_MIME: Record<string, string> = { '.jpeg': 'image/jpeg' };
for (const [mime, ext] of Object.entries(ATTACHMENT_MIME_EXT)) {
  if (!(ext in EXT_ATTACHMENT_MIME)) EXT_ATTACHMENT_MIME[ext] = mime;
}

/** The types under which mail clients and browsers send a file whose kind they do not know. */
const GENERIC_MIMES = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/**
 * The type under which an incoming attachment is stored — or `undefined` if it is not allowed.
 * An allowed type stays as it is (only without parameters, lowercase). If the file arrives
 * as `application/octet-stream`, the **extension** decides: many mail clients label an
 * `.xml` that way, and the browser sends a file without a known type the same way. Until ADR 0312 such
 * attachments fell through at intake, although their name was unambiguous.
 *
 * The extension counts **only** for the generic type: an explicitly named foreign type
 * (`text/html` with the name `rechnung.pdf`) is not reinterpreted.
 */
export function attachmentMimeFor(mime: string, filename: string): string | undefined {
  const typ = (mime.split(';')[0] ?? '').trim().toLowerCase();
  if (isAllowedAttachmentMime(typ)) return typ;
  if (!GENERIC_MIMES.has(typ)) return undefined;
  return EXT_ATTACHMENT_MIME[extname(filename).toLowerCase()];
}

/**
 * May a **generated or passed-on** file be stored as a resource (`save_resource`)?
 * Yes for everything that an upload or an export step may also deliver. In the workflow the
 * bytes come from a variable — so possibly from a foreign response (`http_request` with
 * `responseAs: base64`). A `text/html` from there does not belong under an address of this application.
 */
export function isStorableMime(mime: string): boolean {
  return extForArtifactMime(mime) !== '';
}

/**
 * What the browser may show under a resource address **in the window**: images, PDF, text.
 * Everything else goes out as a download. Mainly XML is meant: a browser *interprets* it
 * (XHTML namespace, `<?xml-stylesheet?>`), and an e-invoice at intake comes from a foreign
 * sender. Images stay inline, because `<img src>` lives on exactly that (`Content-Disposition` applies
 * only when opening in the window anyway).
 */
const INLINE_MIMES = new Set([
  ...Object.keys(MIME_EXT),
  'application/pdf',
  'text/plain',
  'text/csv',
]);

export function servesInline(mime: string): boolean {
  return INLINE_MIMES.has(mime);
}

/** Traversal-safe on-disk name for an end-user attachment upload: `<uuid><ext>`. */
export function safeAttachmentName(mime: string): string {
  return `${randomUUID()}${ATTACHMENT_MIME_EXT[mime] ?? ''}`;
}

export function writeResource(appId: number, storedName: string, bytes: Buffer): Promise<void> {
  return getActiveStorageProvider().put(appId, storedName, bytes);
}

export function readResource(appId: number, storedName: string): Promise<Buffer> {
  return getActiveStorageProvider().get(appId, storedName);
}

export interface ResourceBytes {
  bytes: Buffer;
  mimeType: string;
  filename: string;
  /** Checksum on storing (migration 210) — `null` for older files, missing for files from variables. */
  sha256?: string | null;
}

/**
 * SHA-256 of the bytes as they are stored (ADR 0319). Every path that creates a resource computes
 * it here — so it stays provable that an original (e.g. an incoming e-invoice) is unchanged.
 */
export function resourceSha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Load an app-scoped resource's bytes + metadata by its `application_resource` id. Looks the row up
 * (app-scoped so one app can never read another's files) and reads the bytes from disk. Used by the
 * document steps (`load_resource`/`ocr_extract`/`ai_vision_extract`); accepts a pool or a run
 * transaction client.
 */
export async function loadResourceBytes(
  db: Pool | PoolClient,
  appId: number,
  resourceId: number
): Promise<ResourceBytes> {
  const res = await db.query<{
    stored_name: string;
    mime_type: string;
    filename: string;
    sha256: string | null;
  }>(
    `SELECT stored_name, mime_type, filename, sha256 FROM app.application_resource WHERE id = $1 AND app_id = $2`,
    [resourceId, appId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new Error(`loadResourceBytes: resource ${resourceId} not found in app ${appId}`);
  }
  const bytes = await readResource(appId, row.stored_name);
  return { bytes, mimeType: row.mime_type, filename: row.filename, sha256: row.sha256 ?? null };
}

export interface StoredResource {
  id: number;
  url: string;
  filename: string;
  /** Retain until and including (ADR 0320), `YYYY-MM-DD` — only with `retainYears`. */
  retainUntil?: string;
}

/**
 * Stores generated bytes as a resource of an app — the one path for `save_resource` in action **and**
 * workflow. The bytes land in storage first, then the row. If the row fails, the
 * bytes are removed again; in an action, however, the row is written on the run transaction, and a
 * later rollback leaves a file without a row — tolerated, it is reachable through no address.
 */
export async function storeGeneratedResource(
  db: Pool | PoolClient,
  input: {
    appId: number;
    filename: string;
    mimeType: string;
    bytes: Buffer;
    createdBy: string;
    /**
     * Retain until the end of the calendar year “today + years” (ADR 0320) — until then the database allows
     * the file to be neither deleted nor replaced, and without login it does not exist.
     */
    retainYears?: number | undefined;
  }
): Promise<StoredResource> {
  const { appId, filename, mimeType, bytes, createdBy } = input;
  if (!isStorableMime(mimeType)) {
    throw new Error(`save_resource: type '${mimeType}' cannot be stored as a resource`);
  }
  if (bytes.length === 0) throw new Error('save_resource: the file is empty');
  if (bytes.length > MAX_RESOURCE_BYTES) {
    throw new Error(
      `save_resource: ${bytes.length} bytes exceed the limit of ${MAX_RESOURCE_BYTES} bytes`
    );
  }
  const storedName = safeArtifactName(mimeType);
  await writeResource(appId, storedName, bytes);
  try {
    const res = await db.query<{ id: number; retain_until: string | null }>(
      `INSERT INTO app.application_resource
         (app_id, filename, stored_name, mime_type, size_bytes, created_by, sha256, retain_until)
       VALUES ($1, $2, $3, $4, $5, $6, $7,
               CASE WHEN $8::int IS NULL THEN NULL
                    ELSE make_date(extract(year FROM app.collection_schutz_heute())::int + $8::int, 12, 31) END)
       RETURNING id, retain_until::text`,
      [
        appId,
        filename,
        storedName,
        mimeType,
        bytes.length,
        createdBy,
        resourceSha256(bytes),
        input.retainYears ?? null,
      ]
    );
    const row = res.rows[0]!;
    return {
      id: row.id,
      url: resourceUrl(appId, storedName),
      filename,
      ...(row.retain_until ? { retainUntil: row.retain_until } : {}),
    };
  } catch (err) {
    await deleteResource(appId, storedName).catch(() => undefined);
    throw err;
  }
}

export function deleteResource(appId: number, storedName: string): Promise<void> {
  return getActiveStorageProvider().delete(appId, storedName);
}

/**
 * Remove an app's entire stored resources. Used when an app is hard-deleted: the DB rows cascade
 * away, but the bytes would otherwise be orphaned. The provider tolerates "nothing there".
 */
export function deleteAppResources(appId: number): Promise<void> {
  return getActiveStorageProvider().deleteApp(appId);
}
