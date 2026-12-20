import type { FileStat } from 'webdav';
import type { WebdavIntakeConfig } from '@morfira/zod-schemas';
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
 * WebDAV intake provider (ADR 0040). Pulls documents directly from a Nextcloud/ownCloud share
 * (without a mount) — the Apps counterpart to Core's `webdav_source`. Incremental via `sync_state.seen`
 * (file URL → `etag`, alternatively lastmod+size). Optionally the source file is deleted/moved
 * (`processedAction`) — but only in `acknowledge`, once the service stored it; a file that was not
 * taken over completely stays and is remembered in `seen`. The password comes write-only via the
 * secrets seam. `webdav` is loaded **lazily** (like `imapflow`/`minio`).
 */

const MAX_FILES_PER_POLL = 50;

/** POSIX path join for WebDAV (servers use `/`, never the OS separator). */
function davJoin(dir: string, name: string): string {
  return `${dir.replace(/\/+$/, '')}/${name}`;
}

function moveTarget(config: WebdavIntakeConfig): string {
  return config.movePath ?? davJoin(config.path ?? '/', '.processed');
}

async function davClient(config: WebdavIntakeConfig, password: string | undefined) {
  const { createClient } = await import('webdav');
  return createClient(config.baseUrl, { username: config.username, password: password ?? '' });
}

/** Normalizes the `getFileContents(..., { format: 'binary' })` response to a Buffer. */
function toBuffer(data: string | ArrayBuffer | Buffer): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (typeof data === 'string') return Buffer.from(data, 'binary');
  return Buffer.from(new Uint8Array(data));
}

const webdavProvider: IntakeProvider = {
  async fetchNew(input: IntakeFetchInput): Promise<IntakeFetchResult> {
    const config = input.config as WebdavIntakeConfig;
    const client = await davClient(config, input.password);

    const dir = config.path ?? '/';
    // With `deep`, the default target of “move” lies below the scanned folder: skip it, or every
    // moved file would be delivered again.
    const skipPrefix = `${moveTarget(config).replace(/\/+$/, '')}/`;
    const prevSeen = input.state.seen ?? {};
    const nextSeen: Record<string, string> = {};
    const messages: IntakeMessage[] = [];

    // Without `details: true` the client returns a FileStat[] (no envelope object with `.data`).
    const listed = await client.getDirectoryContents(dir, { deep: config.recursive === true });
    const items = (listed as FileStat[]).filter(
      (it) => it.type === 'file' && !it.filename.startsWith(skipPrefix)
    );
    // FIFO by lastmod: when the limit is reached the oldest come first, the rest on the next tick.
    items.sort((a, b) => new Date(a.lastmod).getTime() - new Date(b.lastmod).getTime());

    for (const it of items) {
      const mime = mimeForFilename(it.basename);
      if (!mime) continue;
      const sig = it.etag ?? `${it.lastmod}:${it.size}`;
      if (prevSeen[it.filename] === sig) {
        nextSeen[it.filename] = sig;
        continue;
      }
      if (messages.length >= MAX_FILES_PER_POLL) continue;

      const data = await client.getFileContents(it.filename, { format: 'binary' });
      messages.push({
        messageId: it.filename,
        from: '',
        subject: it.basename,
        date: new Date(it.lastmod).toISOString(),
        text: '',
        attachments: [
          { filename: it.basename, mimeType: mime, bytes: toBuffer(data as ArrayBuffer | Buffer) },
        ],
      });
      nextSeen[it.filename] = sig; // deduplicate via sync_state; acknowledge drops it on failure
    }

    return { messages, nextState: { seen: nextSeen } };
  },

  async acknowledge(input, nextState, handled): Promise<IntakeAcknowledgeResult> {
    const config = input.config as WebdavIntakeConfig;
    const processedAction = config.processedAction ?? 'none';
    const seen = { ...(nextState.seen ?? {}) };
    const errors: string[] = [];
    const done = handled.filter((h) => {
      if (h.outcome === 'failed') delete seen[h.messageId]; // deliver again on the next poll
      return h.outcome === 'stored';
    });
    if (processedAction === 'none' || done.length === 0)
      return { nextState: { ...nextState, seen }, errors };

    const client = await davClient(config, input.password);
    const targetDir = moveTarget(config);
    if (processedAction === 'move') {
      await client.createDirectory(targetDir, { recursive: true }).catch(() => undefined);
    }
    for (const { messageId: file } of done) {
      try {
        if (processedAction === 'delete') await client.deleteFile(file);
        else await client.moveFile(file, davJoin(targetDir, file.split('/').pop() ?? file));
      } catch (err) {
        // The document is stored; the file stays and is remembered, so it does not come twice.
        errors.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { nextState: { ...nextState, seen }, errors };
  },

  async verify(input): Promise<void> {
    const config = input.config as WebdavIntakeConfig;
    const client = await davClient(config, input.password);
    await client.getDirectoryContents(config.path ?? '/');
  },
};

registerIntakeProvider('webdav', webdavProvider);
