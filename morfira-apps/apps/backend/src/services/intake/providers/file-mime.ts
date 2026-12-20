import { extname } from 'node:path';

/**
 * Extension → MIME for the formats taken in by the file providers (`filesystem`/`webdav`): the
 * intersection of “scan/document relevant” and the platform attachment allowlist (`resource-storage`
 * → `ATTACHMENT_MIME_EXT`). Other files in the source stay untouched. TIFF is **deliberately** missing —
 * neither the vision models nor the end-user upload allowlist cover it (later extension).
 * **XML belongs here** (ADR 0312): an e-invoice is a document, even if it has no scan.
 * Whoever has XML companion files of their scanner in a scan folder and does not want to take them over
 * narrows the channel via its type list.
 */
const EXTENSION_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
};

/** MIME of a file name, or `undefined` for formats not taken in (foreign files). */
export function mimeForFilename(filename: string): string | undefined {
  return EXTENSION_MIME[extname(filename).toLowerCase()];
}
