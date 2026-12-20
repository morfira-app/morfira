import type { ImportStatus, NotebookImport } from './notebook-api.js';

/**
 * Pure rules of the import in the notebook (ADR 0503): name from the file, chunks, progress,
 * states — and the upload itself with an injected sender, so that it can be checked without a network.
 */

/** The name of an export from the file name: without `.zip`/`.jex`/`.enex`, without path (pure). */
export function vaultName(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  return base.replace(/\.(zip|jex|enex)$/i, '').trim() || 'Vault';
}

/** The suggested target folder — the same rule as on the server (`Import/<name>`). */
export function defaultImportFolder(name: string): string {
  return `Import/${name.replace(/[\\/]+/g, '_').trim() || 'Vault'}`;
}

/** The chunks of a file as `[start, end)` (pure). An empty file has none. */
export function partsOf(size: number, partSize: number): [number, number][] {
  const out: [number, number][] = [];
  for (let start = 0; start < size; start += partSize) {
    out.push([start, Math.min(size, start + partSize)]);
  }
  return out;
}

/** Progress in percent, integer, 0–100 (pure). */
export function percent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.floor((done / total) * 100)));
}

/** Is something running in the background that has to be polled? */
export function isActive(status: ImportStatus): boolean {
  return status === 'preparing' || status === 'running';
}

/** Can the run be undone? Every one in which notes may have arisen. */
export function canUndo(run: Pick<NotebookImport, 'status'>): boolean {
  return ['done', 'failed', 'cancelled', 'interrupted'].includes(run.status);
}

export interface UploadDeps {
  /** Send a chunk; throws on an error (with `status` if it was an HTTP response). */
  send: (index: number, part: Blob) => Promise<unknown>;
  /** Wait (immediate in the test). */
  sleep: (ms: number) => Promise<void>;
  /** Progress in bytes sent. */
  onProgress?: (sent: number, total: number) => void;
  /** `true` aborts after the current chunk. */
  aborted?: () => boolean;
}

/** How often a chunk is retried on throttling (429), and how long in between. */
export const RETRIES = 8;
export const RETRY_MS = 5_000;

function statusOf(err: unknown): number | null {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
}

/**
 * Upload a file in chunks, in order from 0.
 *
 * **Throttling is not an error.** `/api/apps` allows 120 requests per minute (ADR 0388); a large
 * vault on a fast network hits that. A 429 therefore means: wait and send the same chunk again —
 * do not discard the upload. Every other error aborts; the server then knows the state.
 */
export async function uploadInParts(
  file: Blob,
  partSize: number,
  deps: UploadDeps
): Promise<'done' | 'aborted'> {
  const parts = partsOf(file.size, partSize);
  for (const [index, [start, end]] of parts.entries()) {
    if (deps.aborted?.()) return 'aborted';
    for (let attempt = 0; ; attempt++) {
      try {
        await deps.send(index, file.slice(start, end));
        break;
      } catch (err) {
        if (statusOf(err) !== 429 || attempt >= RETRIES) throw err;
        await deps.sleep(RETRY_MS);
      }
    }
    deps.onProgress?.(end, file.size);
  }
  return 'done';
}
