const EMPTY: ReadonlySet<number> = new Set();

/**
 * Which deferred elements (ADR 0097) still show their skeleton? An element waits
 * as long as (1) the reload attempt of this page response is not finished (`settled`)
 * and (2) `liveData` has no entry yet. After a **failed** attempt (network error)
 * `settled` is true and the element renders with empty rows — exactly the degradation that
 * the blocking path also showed on a source error. A skeleton that never gives way
 * would be worse than an honestly empty surface.
 *
 * Kept pure so that the wait condition is testable (`__tests__/deferred-loading.test.ts`).
 */
export function pendingDeferredIds(
  deferredElementIds: readonly number[] | undefined,
  liveData: Record<number, unknown[]>,
  settled: boolean
): ReadonlySet<number> {
  if (settled || !deferredElementIds || deferredElementIds.length === 0) return EMPTY;
  return new Set(deferredElementIds.filter((id) => liveData[id] === undefined));
}

/**
 * Which elements does a **parameter change** reload (ADR 0135), without loading twice?
 *
 * Every element whose source names a changed parameter is affected. If the page request itself changes
 * in the process (`pageQueryChanged` — the parameters are in the query key,
 * `usePageData`), a new page response comes right away, and its reload (ADR 0097) fetches every
 * deferrable source with the new parameters anyway. Loading these elements here too meant:
 * every `api` source **twice** per change — on the notes page of the Knowledge app seven fetches
 * twice, including the slowest source of the page.
 *
 * Local sources stay in: if the new page response comes from the cache, their
 * rows are up to 30 s old, and only this path refreshes them. Pure, so that the boundary is testable.
 */
export function paramReloadIds(
  elements: readonly { id: number; data_source: unknown }[],
  changedParams: ReadonlySet<string>,
  deferredElementIds: readonly number[] | undefined,
  pageQueryChanged: boolean,
  paramsOf: (dataSource: Record<string, unknown>) => string[]
): number[] {
  const deferred = new Set(pageQueryChanged ? (deferredElementIds ?? []) : []);
  return elements
    .filter(
      (el) =>
        !deferred.has(el.id) &&
        !!el.data_source &&
        paramsOf(el.data_source as Record<string, unknown>).some((n) => changedParams.has(n))
    )
    .map((el) => el.id);
}
