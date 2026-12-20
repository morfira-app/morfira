import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { Request } from 'express';

import { AppError } from '../middleware/error-handler.js';

/**
 * Accepts a large request body as a **stream** into a temporary file — for packages that do not fit
 * through the global JSON limit and should not lie in memory (app with data, ADR 0241).
 * Via `maxBytes` the acceptance aborts (413). `cleanup` removes file and directory.
 */
export async function receiveToTempFile(
  req: Request,
  maxBytes: number
): Promise<{ file: string; size: number; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'morfira-upload-'));
  const file = path.join(dir, 'upload.bin');
  const cleanup = () => rm(dir, { recursive: true, force: true });
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      if (size > maxBytes) {
        done(
          new AppError(
            413,
            'TOO_LARGE',
            `The upload is larger than ${Math.round(maxBytes / 1024 ** 2)} MB`
          )
        );
        return;
      }
      done(null, chunk);
    },
  });
  try {
    await pipeline(req, limit, createWriteStream(file));
  } catch (err) {
    await cleanup();
    throw err;
  }
  if (size === 0) {
    await cleanup();
    throw new AppError(400, 'BAD_REQUEST', 'Empty upload body');
  }
  return { file, size, cleanup };
}
