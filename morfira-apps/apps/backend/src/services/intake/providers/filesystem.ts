import { copyFile, mkdir, open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { FilesystemIntakeConfig } from '@morfira/zod-schemas';
import { registerIntakeProvider } from '../registry.js';
import type {
  IntakeAcknowledgeResult,
  IntakeProvider,
  IntakeFetchInput,
  IntakeFetchResult,
  IntakeMessage,
} from '../types.js';
import { mimeForFilename } from './file-mime.js';

/**
 * Filesystem intake provider (ADR 0040). Scans a directory **mounted** by the operator (e.g.
 * an SMB/NFS share) and delivers new documents as resources — the Apps counterpart to scan-to-folder
 * of the reference `document-processor`. Incremental via `sync_state.seen` (path → mtime+size signature);
 * against the SMB race it delivers a file only once it has been unchanged for ≥ `readyDelaySeconds` and
 * (for PDF) ends with `%%EOF`. Optionally the source file is deleted/moved (`processedAction`) —
 * but only in `acknowledge`, once the service stored it; a file that was not taken over completely
 * stays. Every delivered file is remembered in `seen`, so a file that stays is not delivered again
 * while it is unchanged. No secret.
 */

const MAX_FILES_PER_POLL = 50;
const DEFAULT_READY_DELAY_SECONDS = 15;

/**
 * Recursive (optional) list of all regular files below `dir`, as absolute paths. `skipDir` is the
 * target of “move”: below the scanned folder (the default `.processed`) it would otherwise deliver
 * every moved file again.
 */
async function listFiles(dir: string, recursive: boolean, skipDir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (recursive && resolve(full) !== skipDir) {
        files.push(...(await listFiles(full, recursive, skipDir)));
      }
    } else if (e.isFile()) {
      files.push(full);
    }
  }
  return files;
}

/** Best effort: is the PDF completely written (ends with `%%EOF` in the last 1 KB)? */
async function pdfComplete(file: string, size: number): Promise<boolean> {
  const len = Math.min(1024, size);
  if (len === 0) return false;
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, Math.max(0, size - len));
    return buf.includes('%%EOF');
  } finally {
    await fh.close();
  }
}

/** Moves a file into a target directory; across mount boundaries (EXDEV) via copy + delete. */
async function moveFile(from: string, toDir: string): Promise<void> {
  await mkdir(toDir, { recursive: true });
  const to = join(toDir, basename(from));
  try {
    await rename(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      await copyFile(from, to);
      await unlink(from);
    } else {
      throw err;
    }
  }
}

function moveTarget(config: FilesystemIntakeConfig): string {
  return config.movePath ?? join(config.path, '.processed');
}

const filesystemProvider: IntakeProvider = {
  async fetchNew(input: IntakeFetchInput): Promise<IntakeFetchResult> {
    const config = input.config as FilesystemIntakeConfig;
    const readyDelayMs = (config.readyDelaySeconds ?? DEFAULT_READY_DELAY_SECONDS) * 1000;
    const prevSeen = input.state.seen ?? {};
    const nextSeen: Record<string, string> = {};
    const messages: IntakeMessage[] = [];
    const now = Date.now();

    // Only document/scan-relevant files; foreign files stay untouched. Ascending by mtime
    // (FIFO): when the limit is reached the oldest come first, the rest on the next tick.
    const candidates: { file: string; mtimeMs: number; size: number; mime: string }[] = [];
    const skipDir = resolve(moveTarget(config));
    for (const file of await listFiles(config.path, config.recursive === true, skipDir)) {
      const mime = mimeForFilename(file);
      if (!mime) continue;
      const st = await stat(file);
      candidates.push({ file, mtimeMs: st.mtimeMs, size: st.size, mime });
    }
    candidates.sort((a, b) => a.mtimeMs - b.mtimeMs);

    for (const c of candidates) {
      const sig = `${Math.round(c.mtimeMs)}:${c.size}`;
      // Already delivered and unchanged (read-only, or left in place because it was not taken
      // over) → keep, do not deliver again.
      if (prevSeen[c.file] === sig) {
        nextSeen[c.file] = sig;
        continue;
      }
      // Not yet “quiet” (SMB race — scanner may still be writing) → next tick.
      // `mtimeMs` carries a fraction of a millisecond, `now` does not: without the `> 0` a file
      // written in the same millisecond counted as not yet quiet even with a delay of 0.
      if (readyDelayMs > 0 && now - c.mtimeMs < readyDelayMs) continue;
      if (c.mime === 'application/pdf' && !(await pdfComplete(c.file, c.size))) continue;
      // Limit reached → leave the file untouched (no seen entry) → next tick.
      if (messages.length >= MAX_FILES_PER_POLL) continue;

      const bytes = await readFile(c.file);
      messages.push({
        messageId: c.file,
        from: '',
        subject: basename(c.file),
        date: new Date(c.mtimeMs).toISOString(),
        text: '',
        attachments: [{ filename: basename(c.file), mimeType: c.mime, bytes }],
      });
      nextSeen[c.file] = sig; // deduplicate via sync_state; acknowledge drops it on failure
    }

    return { messages, nextState: { seen: nextSeen } };
  },

  async acknowledge(input, nextState, handled): Promise<IntakeAcknowledgeResult> {
    const config = input.config as FilesystemIntakeConfig;
    const processedAction = config.processedAction ?? 'none';
    const seen = { ...(nextState.seen ?? {}) };
    const errors: string[] = [];
    for (const { messageId: file, outcome } of handled) {
      if (outcome === 'failed') {
        delete seen[file]; // deliver again on the next poll
        continue;
      }
      if (outcome !== 'stored' || processedAction === 'none') continue;
      try {
        if (processedAction === 'delete') await unlink(file);
        else await moveFile(file, moveTarget(config));
      } catch (err) {
        // The document is stored; the file stays and is remembered, so it does not come twice.
        errors.push(`${basename(file)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { nextState: { ...nextState, seen }, errors };
  },

  async verify(input): Promise<void> {
    const config = input.config as FilesystemIntakeConfig;
    const st = await stat(config.path);
    if (!st.isDirectory()) {
      throw new Error(`Path '${config.path}' is not a directory`);
    }
    await readdir(config.path); // ensure readability (throws on missing permission)
  },
};

registerIntakeProvider('filesystem', filesystemProvider);
