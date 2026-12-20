import { useQuery } from '@tanstack/react-query';
import type { SQLNamespace } from '@codemirror/lang-sql';
import { api } from '../../lib/api-client.js';
import { toCodeMirrorNamespace } from './sql-schema-scope.js';

export interface SchemaColumn {
  name: string;
  dataType: string;
}
export interface SchemaTable {
  schema: string;
  name: string;
  columns: SchemaColumn[];
  /** `view` for views — locally the app's saved queries (ADR 0219). Missing = table. */
  kind?: 'view';
}
/** A foreign-key column link (source → referenced), used to auto-fill JOIN conditions. */
export interface SchemaForeignKey {
  schema: string;
  table: string;
  column: string;
  refSchema: string;
  refTable: string;
  refColumn: string;
}
export interface SchemaIntrospection {
  tables: SchemaTable[];
  /** Optional — older/degraded sources (or a dialect without FK views) omit it. */
  foreignKeys?: SchemaForeignKey[];
}

/**
 * The SQL element through which a non-admin queries a connector (ADR 0279). The server allows
 * free SQL on a connector only if this element has set it up; admins (editor,
 * console) do not need it.
 */
export interface SqlElementRef {
  pageId: number;
  elementId: number;
}

function schemaQuery(connectorId: number | undefined, via: SqlElementRef | undefined): string {
  if (!connectorId) return '';
  const element = via ? `&pageId=${via.pageId}&elementId=${via.elementId}` : '';
  return `?connectorId=${connectorId}${element}`;
}

/**
 * Loads the target database's tables/columns (local pool or external connector) for the SQL
 * editor's autocomplete and the visual builder. RBAC `editor`-gated on the backend; on 403/error
 * it degrades to an empty schema (the editor stays usable, just without completion).
 */
export function useSchema(
  appId: number,
  connectorId?: number,
  enabled = true,
  via?: SqlElementRef
) {
  return useQuery({
    queryKey: ['sql-schema', appId, connectorId ?? 0, via?.pageId ?? 0, via?.elementId ?? 0],
    queryFn: () =>
      api.get<{ data: SchemaIntrospection }>(
        `/api/apps/${appId}/schema${schemaQuery(connectorId, via)}`
      ),
    select: (r) => r.data,
    enabled: enabled && appId > 0,
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Converts the introspection into the CodeMirror SQL namespace — **schema → table → columns** plus,
 * without a chosen schema, the bare table names (ADR 0215; the schema used to be dropped, B10).
 */
export function toCodeMirrorSchema(
  introspection: SchemaIntrospection | undefined,
  defaultSchema?: string,
  viewSection?: string
): SQLNamespace {
  return toCodeMirrorNamespace(introspection, defaultSchema, viewSection);
}
