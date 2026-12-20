import type { ContextTree } from '@morfira/types';
import type { ReportConfig } from '@morfira/zod-schemas';
import {
  reportImageSources,
  type ReportImageFailure,
  type ReportImages,
} from '@morfira/report-renderer';

import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { guardedFetch, readBodyBytes } from './http-fetch.js';
import { MAX_RESOURCE_BYTES, readResource } from './resource-storage.js';

/**
 * Load the images of a report **before** rendering (ADR 0170).
 *
 * Before, `@react-pdf` got the token-resolved address of the image block directly: a path is read by
 * the library via `fs.readFile`, an address it fetches via `fetch` — without SSRF guard, without
 * time limit, without size limit. And the address is controllable: the render route takes
 * `body.params` into the context, so a `${params.logo}` in `src` gave every viewer of the app
 * the choice of the target. Now this file decides what is loaded, and the renderer gets only
 * checked bytes as a `data:` URI.
 *
 * Three origins are allowed:
 *  - `data:image/png|jpeg;base64,…` — already in the template, nothing to fetch;
 *  - an **own resource** of the app via its relative address (`/api/resources/<app>/…`, as
 *    `resourceUrl()` delivers it) — from the resource storage, never via HTTP and never from a
 *    foreign app;
 *  - a public `http(s)` address — via the one fetch path (guard per hop, time and
 *    size limit).
 *
 * Everything else — local paths, `file:`, other schemes — is dropped with a visible placeholder.
 * **Only PNG and JPEG**, recognized by content, not by name: `@react-pdf` can read SVG, but an
 * `<image src="…">` inside it makes the library load again itself at layout time — with `fs.readFile` and
 * `fetch`, that is, exactly the path that is closed here.
 */

const IMAGE_TIMEOUT_MS = 10_000;

/** `/api/resources/<appId>/by-name/<name>` or the old path `/api/resources/<appId>/<id>`. */
const RESOURCE_BY_NAME = /^\/api\/resources\/(\d+)\/by-name\/([^/?#\\]+)$/;
const RESOURCE_BY_ID = /^\/api\/resources\/(\d+)\/(\d+)$/;
const DATA_URI = /^data:image\/(?:png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i;

type Loaded = { src: string } | { failure: ReportImageFailure };

class ImageRefused extends Error {
  constructor(readonly failure: ReportImageFailure) {
    super(failure);
  }
}

/** Recognize PNG or JPEG by content — the rest is taboo for the renderer. */
function rasterFormat(bytes: Buffer): 'png' | 'jpeg' | null {
  if (
    bytes.length > 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'png';
  }
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  return null;
}

function asDataUri(bytes: Buffer): Loaded {
  const format = rasterFormat(bytes);
  if (!format) return { failure: 'format' };
  return { src: `data:image/${format};base64,${bytes.toString('base64')}` };
}

/** A badly encoded name is not a storage name — rejected instead of passed on as an exception. */
function safeDecode(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    throw new ImageRefused('blocked');
  }
}

async function loadOwnResource(appId: number, path: string): Promise<Buffer> {
  const byName = RESOURCE_BY_NAME.exec(path);
  const byId = byName ? null : RESOURCE_BY_ID.exec(path);
  const match = byName ?? byId;
  if (!match) throw new ImageRefused('blocked');
  // Only the own app: a report must not print a file of another app.
  if (Number(match[1]) !== appId) throw new ImageRefused('blocked');
  const found = await pool.query<{ stored_name: string }>(
    byName
      ? 'SELECT stored_name FROM app.application_resource WHERE stored_name = $1 AND app_id = $2'
      : 'SELECT stored_name FROM app.application_resource WHERE id = $1 AND app_id = $2',
    [byName ? safeDecode(match[2] ?? '') : Number(match[2]), appId]
  );
  const row = found.rows[0];
  if (!row) throw new ImageRefused('missing');
  try {
    return await readResource(appId, row.stored_name);
  } catch {
    throw new ImageRefused('missing');
  }
}

async function loadRemote(url: string): Promise<Buffer> {
  let response: Response;
  let finalUrl: string;
  try {
    ({ response, url: finalUrl } = await guardedFetch(
      url,
      {
        method: 'GET',
        headers: { Accept: 'image/png, image/jpeg' },
        signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      },
      // No allowlist: an image address is freely entered, not a connector (ADR 0039).
      { kind: 'public' }
    ));
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    throw new ImageRefused(
      /not allowed|only http|invalid URL/.test(message) ? 'blocked' : 'unreachable'
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new ImageRefused('unreachable');
  }
  try {
    return await readBodyBytes(response, finalUrl, MAX_RESOURCE_BYTES);
  } catch {
    throw new ImageRefused('unreachable');
  }
}

async function loadOne(src: string, appId: number): Promise<Loaded> {
  if (/^data:/i.test(src)) {
    const match = DATA_URI.exec(src);
    if (!match) return { failure: 'format' };
    return asDataUri(Buffer.from((match[1] ?? '').replace(/\s/g, ''), 'base64'));
  }
  if (/^https?:\/\//i.test(src)) return asDataUri(await loadRemote(src));
  // Relative, only the own resource is allowed — any other path would be a file path of the server.
  if (src.startsWith('/api/resources/')) return asDataUri(await loadOwnResource(appId, src));
  return { failure: 'blocked' };
}

export async function loadReportImages(
  config: Pick<ReportConfig, 'blocks'>,
  context: ContextTree,
  locale: string,
  appId: number
): Promise<ReportImages> {
  const images: ReportImages = {};
  await Promise.all(
    reportImageSources(config, context, locale).map(async ({ id, src }) => {
      try {
        images[id] = await loadOne(src, appId);
      } catch (err) {
        if (!(err instanceof ImageRefused)) throw err;
        images[id] = { failure: err.failure };
      }
      const result = images[id];
      if (result && 'failure' in result) {
        // The reason appears only in the log, not in the PDF: every viewer sees the PDF.
        logger.warn({ appId, blockId: id, failure: result.failure }, 'report image skipped');
      }
    })
  );
  return images;
}
