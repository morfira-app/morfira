import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DataSource } from '@morfira/types';
import { api } from '../../../lib/api-client.js';
import { useEditorStore } from '../editor-store.js';
import { useHttpConnectors } from '../../admin/use-http-connectors.js';

/**
 * A field of the data source — the template for a column. For a `record` source it brings the
 * **finished column** along (filter type, format, option values), derived from the data model; the
 * server calculates it so that it is the same rule as in the CRUD generator (ADR 0080).
 */
export interface DataSourceField {
  name: string;
  label?: string;
  column?: Record<string, unknown>;
}

interface StoredSchema {
  collection: string;
  fields: { name?: string; label?: string }[];
  columns?: Array<Record<string, unknown> & { field?: string }>;
}

/** Without a schema the existing records say which fields exist — as many as needed. */
const SAMPLE_LIMIT = 25;

/** A field list, once determined, stays valid for a minute; it does not change by the second. */
const STALE_TIME = 60_000;

/**
 * The fields of the table of a `record` data source.
 *
 * Two inventories, in this order: the **data model** of the table (which also holds the
 * labels that make a column readable right away) and — as long as the table has none —
 * the **existing records**. The record store allows tables without a schema; they must not
 * stand empty in the column editor.
 */
async function recordFields(appId: number, collection: string): Promise<DataSourceField[]> {
  const schemas = await api.get<{ data: StoredSchema[] }>(
    `/api/admin/apps/${appId}/records/schemas`
  );
  const declared = (schemas.data.find((s) => s.collection === collection)?.fields ?? []).filter(
    (f): f is { name: string; label?: string } => typeof f.name === 'string' && f.name !== ''
  );
  if (declared.length > 0) {
    const derived = schemas.data.find((s) => s.collection === collection)?.columns ?? [];
    return declared.map((f) => {
      const column = derived.find((c) => c.field === f.name);
      return {
        name: f.name,
        ...(f.label ? { label: f.label } : {}),
        ...(column ? { column } : {}),
      };
    });
  }

  const sample = await api.get<{ data: Record<string, unknown>[] }>(
    `/api/admin/apps/${appId}/records/${encodeURIComponent(collection)}/sample?limit=${SAMPLE_LIMIT}`
  );
  const names = new Set<string>();
  for (const row of sample.data) {
    if (row && typeof row === 'object') for (const key of Object.keys(row)) names.add(key);
  }
  return [...names].map((name) => ({ name }));
}

/**
 * The columns of an SQL data source — the test run executes the query in a limited way. Via
 * `test-data-source`, not `test-query`: only the former knows the connection (`connectionId`); before, "Spalten lesen"
 * (read columns) read a query for an external database against the local one.
 */
async function sqlFields(
  appId: number,
  pageId: number,
  query: string,
  connectionId: number | undefined
): Promise<DataSourceField[]> {
  const result = await api.post<{ data: { columns: string[] } }>('/api/admin/test-data-source', {
    appId,
    pageId,
    dataSource: { type: 'sql', query, ...(connectionId ? { connectionId } : {}) },
    params: {},
    elements: {},
  });
  return result.data.columns.map((name) => ({ name }));
}

/**
 * The columns of a query, supplemented by the finished column of the data model of the **target table**
 * (ADR 0228) — for each column of the query that has a field of the same name there. This way "Spalten
 * aus Abfrage lesen" (read columns from query) brings edit along as with a table source (ADR 0200), but only for the
 * fields that can also be written: join and computed columns stay without edit.
 */
async function sqlFieldsWithTarget(
  appId: number,
  fields: DataSourceField[],
  target: string
): Promise<DataSourceField[]> {
  const schemas = await api.get<{ data: StoredSchema[] }>(
    `/api/admin/apps/${appId}/records/schemas`
  );
  const schema = schemas.data.find((s) => s.collection === target);
  if (!schema) return fields;
  return fields.map((f) => {
    const declared = schema.fields.find((d) => d.name === f.name);
    const column = schema.columns?.find((c) => c.field === f.name);
    if (!declared || !column) return f;
    return { ...f, ...(declared.label ? { label: declared.label } : {}), column };
  });
}

export interface DataSourceFieldsResult {
  fields: DataSourceField[];
  isLoading: boolean;
  /** `false` if the data source yields no field list at all — then it stays free text. */
  available: boolean;
  /** Loads the fields independently of `enabled` (for the "Spalten lesen" button). */
  load: () => Promise<DataSourceField[]>;
  /** `record`, `sql` or `operation` — determines the label of the read button. */
  kind: 'record' | 'sql' | 'operation' | null;
}

/**
 * The fields of an **operation** as a source (ADR 0443): the `fields` of the operation — the information
 * its author gives about a row. No fetch from the remote system: the list is in the descriptor.
 */
export function operationFields(
  op: { fields?: string[] | undefined } | undefined
): DataSourceField[] {
  return (op?.fields ?? []).map((name) => ({ name }));
}

/**
 * Fields of the data source of the chosen element — so that the column editor offers field names to **choose**
 * from instead of having them typed. A mistyped field name used to show up only in the running
 * page, as an empty column without an error message.
 *
 * A free `api` source yields nothing: which fields a foreign interface returns is known
 * only to the remote system — there the free-text field remains the honest answer. An **operation** as a
 * source names its fields (`fields`, ADR 0443).
 *
 * `enabled` controls **when** loading happens. For an SQL source this is no formality: every call
 * runs the query, and the data source editor sits in the same panel — if loading happened while typing,
 * a query would run per keystroke. That is why the column editor only loads once a column is
 * expanded (then the dropdown is needed), and the read button loads itself via `load()`.
 */
export function useDataSourceFields(enabled: boolean): DataSourceFieldsResult {
  const queryClient = useQueryClient();
  const { appId, pageId, selectedElementId, elements } = useEditorStore();
  const selected = elements.find((e) => e.id === selectedElementId);
  const ds = selected?.data_source as DataSource | null | undefined;

  const collection = ds?.type === 'record' ? (ds.collection ?? '').trim() : '';
  const query = ds?.type === 'sql' ? (ds.query ?? '').trim() : '';
  // An operation as a source (ADR 0443) names its fields itself — without a fetch.
  const operationKey = ds?.type === 'api' && ds.httpConnectorId ? (ds.operation ?? '') : '';
  const { data: httpConnectors } = useHttpConnectors(appId ?? undefined);
  const op =
    operationKey !== ''
      ? httpConnectors
          ?.find((c) => c.id === ds?.httpConnectorId)
          ?.operations.find((o) => o.key === operationKey)
      : undefined;
  const opFields = operationFields(op);
  const kind =
    collection !== '' ? 'record' : query !== '' ? 'sql' : opFields.length > 0 ? 'operation' : null;
  const available = appId !== null && pageId !== null && kind !== null;

  const connectionId = ds?.type === 'sql' ? ds.connectionId : undefined;
  // Write target of a local query (ADR 0228) — an external connection reads foreign rows.
  const target =
    kind === 'sql' && !connectionId
      ? (
          (
            selected?.config as
              | { options?: { editing?: { targetCollection?: string } } }
              | undefined
          )?.options?.editing?.targetCollection ?? ''
        ).trim()
      : '';
  const queryKey = ['ds-fields', appId, pageId, collection, query, connectionId ?? 0, target];
  const queryFn = async () => {
    if (collection !== '') return recordFields(appId as number, collection);
    const fields = await sqlFields(appId as number, pageId as number, query, connectionId);
    return target !== '' ? sqlFieldsWithTarget(appId as number, fields, target) : fields;
  };

  const result = useQuery({
    queryKey,
    queryFn,
    enabled: available && enabled && kind !== 'operation',
    staleTime: STALE_TIME,
    refetchOnWindowFocus: false,
    retry: false,
  });

  if (kind === 'operation') {
    return {
      fields: opFields,
      isLoading: false,
      available,
      kind,
      load: () => Promise.resolve(opFields),
    };
  }
  return {
    fields: result.data ?? [],
    isLoading: result.isFetching,
    available,
    kind,
    // fetchQuery instead of refetch: a query dormant via `enabled` cannot be refetched later in TanStack Query v5
    // — but the button is supposed to load without anything having been open before.
    load: () =>
      available
        ? queryClient.fetchQuery({ queryKey, queryFn, staleTime: STALE_TIME })
        : Promise.resolve([]),
  };
}
