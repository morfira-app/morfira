import type { BulkResult, TagSweep, TidyFailure } from './notebook-api.js';

/**
 * Pure rules of tidying up (ADR 0504): selection, batches, loops until nothing is left.
 * The loops get their call passed in — checkable without a network.
 */

/** Maximum count per bulk action — the same limit as on the server. */
export const BULK_MAX = 50;
/** Emergency brake: at most this many batches, in case the server never reports “done”. */
export const MAX_ROUNDS = 400;

/** Select or deselect a page in the selection (pure, new set). */
export function toggle(selection: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selection);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Split into batches of at most `size` (pure). */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** A bulk action over any number of pages, in batches one after another. */
export async function bulkInChunks(
  ids: readonly string[],
  send: (part: string[]) => Promise<BulkResult>,
  onProgress?: (done: number, total: number) => void
): Promise<BulkResult> {
  const done: string[] = [];
  const failed: TidyFailure[] = [];
  let processed = 0;
  for (const part of chunk(ids, BULK_MAX)) {
    const r = await send(part);
    done.push(...r.done);
    failed.push(...r.failed);
    processed += part.length;
    onProgress?.(processed, ids.length);
  }
  return { done, failed };
}

/**
 * Rename or remove across the whole area: the server works in batches and reports
 * `remaining`. It is asked until nothing is left. A note that fails is reported by it every
 * time again — it is named only once.
 */
export async function sweepAll(
  step: () => Promise<TagSweep>,
  onProgress?: (changed: number) => void
): Promise<{ changed: number; failed: TidyFailure[] }> {
  let changed = 0;
  const failed = new Map<string, TidyFailure>();
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const r = await step();
    changed += r.changed;
    for (const f of r.failed) failed.set(f.id, f);
    onProgress?.(changed);
    if (r.remaining <= 0 || r.changed === 0) break;
  }
  return { changed, failed: [...failed.values()] };
}
