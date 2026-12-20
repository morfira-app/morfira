import type { DataSourceHandler } from './types.js';

/**
 * Properties of a source type beyond the handler (ADR 0097). `deferInitialLoad` declares
 * a source as deferrable on page load: `loadPage` then skips it (only in the
 * interactive path), the viewer fetches it right after the first paint via `/resolve`.
 * Today only `api` carries this — the only source with structurally unpredictable latency
 * (external HTTP); local sources would only pay a second round trip for the deferral.
 */
export interface DataSourceTypeMeta {
  deferInitialLoad?: boolean;
}

/**
 * Data source type registry (ADR 0044) — the seam through which the facade `runDataSourceQuery`
 * dispatches (like `registerStep`/`registerDriver`). A new source type registers itself here
 * (own file under `sources/`), the core stays free of type special cases.
 */
const handlers = new Map<string, DataSourceHandler>();
const metas = new Map<string, DataSourceTypeMeta>();

export function registerDataSourceType(
  type: string,
  handler: DataSourceHandler,
  meta: DataSourceTypeMeta = {}
): void {
  handlers.set(type, handler);
  metas.set(type, meta);
}

/** Unknown/missing types return `undefined` — the facade then answers `{ rows: null }`. */
export function getDataSourceHandler(type: unknown): DataSourceHandler | undefined {
  return typeof type === 'string' ? handlers.get(type) : undefined;
}

/**
 * May this source be deferred on page load? Decided by the **type** (registry meta),
 * not an element configuration — unknown types are never deferrable (they return
 * `rows: null` anyway and cost nothing).
 */
export function isDeferrableDataSource(dataSource: Record<string, unknown> | null): boolean {
  if (!dataSource) return false;
  const type = dataSource['type'];
  return typeof type === 'string' && (metas.get(type)?.deferInitialLoad ?? false);
}

export function registeredDataSourceTypes(): string[] {
  return [...handlers.keys()];
}

/**
 * Describes a **set but unknown** source type — or `null` if there is nothing to
 * object to (ADR 0122, finding B7).
 *
 * The question belongs here and not in the facade: it is a question to the registry, and the
 * core is to stay free of type logic (guard `engine-dispatch.test.ts`). A missing type is
 * **not** an error — that is a valid, non-executable configuration; an invented one is.
 */
export function unknownTypeMessage(type: unknown): string | null {
  const name = typeof type === 'string' ? type.trim() : '';
  if (name.length === 0) return null;
  if (handlers.has(name)) return null;
  return `Unknown data source type "${name}". Known types: ${registeredDataSourceTypes()
    .sort()
    .join(', ')}.`;
}
