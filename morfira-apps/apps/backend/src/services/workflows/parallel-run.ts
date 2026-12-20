/**
 * Concurrency-limited runner for the `parallel` workflow step (R13). Runs `fn` over the
 * items with at most `limit` simultaneous executions and preserves input order in the
 * result array. Rejects on the first rejection (join semantics like `Promise.all`).
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workerCount = Math.max(1, Math.min(limit, items.length));

  async function worker(): Promise<void> {
    for (let i = next++; i < items.length; i = next++) {
      results[i] = await fn(items[i]!, i);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
